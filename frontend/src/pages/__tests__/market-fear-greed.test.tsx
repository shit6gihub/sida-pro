// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * 分指数恐贪页（2026-12-04）契约钉子：
 *  ① 读数缺失（value=null）必须显示 `--` + 原因，**不得**显示 0；
 *  ② 基准日与来源来自接口（不是浏览器时间），滞后要有提示；
 *  ③ 5 维拆解按接口给的权重与定义渲染，页面不自己算。
 */

const api = vi.hoisted(() => ({ fetchAPI: vi.fn() }))

vi.mock('@sida/api', () => ({ fetchAPI: api.fetchAPI }))

const latest = {
  caliber: '口径：各指数自身日K衍生5维…',
  weights: [
    { key: 'momentum', label: '动量', weight: 0.3 },
    { key: 'volatility', label: '波动率(反)', weight: 0.2 },
    { key: 'trend', label: '趋势', weight: 0.2 },
    { key: 'energy', label: '量能', weight: 0.15 },
    { key: 'bias', label: '乖离', weight: 0.15 },
  ],
  window: 250,
  min_samples: 120,
  as_of: '2026-12-04',
  divergence: { max: 43.4, min: 25.8, spread: 17.6 },
  stale: false,
  items: [
    {
      symbol: '000001', name: '上证指数', short: '上证', as_of: '2026-12-04', lag_days: 0, stale: false,
      close: 3618.69, chg_pct: -1.24, value: 32, regime: '恐惧', components: {}, bars: 420, reason: null,
    },
    {
      symbol: '000688', name: '科创50', short: '科创50', as_of: null, lag_days: null, stale: false,
      close: null, chg_pct: null, value: null, regime: null, components: {}, bars: 0,
      reason: 'index_daily 无该指数日K（未回填或采集未覆盖）',
    },
  ],
}

beforeEach(() => {
  api.fetchAPI.mockImplementation(async (url: string) => {
    if (url.startsWith('/market/fear-greed/latest')) return latest
    if (url.startsWith('/market/fear-greed/series')) {
      const symbol = new URL(`http://x${url}`).searchParams.get('symbol') || ''
      return {
        symbol,
        name: symbol,
        count: 2,
        items: [
          { trade_date: '2026-12-03', value: 30.8, regime: '恐惧', close: 3664 },
          { trade_date: '2026-12-04', value: 32, regime: '恐惧', close: 3618.69 },
        ],
      }
    }
    if (url.startsWith('/market/fear-greed/components')) {
      return {
        symbol: '000001',
        name: '上证指数',
        available: true,
        reason: null,
        latest: { trade_date: '2026-12-04', value: 32, regime: '恐惧' },
        prev: { trade_date: '2026-12-03', value: 30.8, regime: '恐惧' },
        dims: [
          { key: 'momentum', label: '动量', weight: 0.3, definition: '收盘价 60 日涨跌幅', latest: 6, prev: 10.4 },
          { key: 'volatility', label: '波动率(反)', weight: 0.2, definition: '近 20 日日收益标准差', latest: 84, prev: 82.8 },
        ],
      }
    }
    return {}
  })
})

afterEach(() => {
  cleanup()
  api.fetchAPI.mockReset()
})

async function mount() {
  const mod = await import('@/pages/MarketFearGreed')
  const Page = mod.default
  render(<Page />)
  await waitFor(() => expect(api.fetchAPI).toHaveBeenCalled())
}

describe('MarketFearGreed 分指数恐贪页', () => {
  it('无数据指数显示 -- 与原因，不显示 0', async () => {
    await mount()
    const nodes = await screen.findAllByText('科创50')
    const block = nodes.map((n) => n.closest('button')).find(Boolean) as HTMLElement
    expect(block).toBeTruthy()
    expect(block.textContent).toContain('--')
    expect(block.textContent).toContain('无数据')
    expect(block.textContent).not.toContain('0.0')
  })

  it('基准日取接口 as_of，不是浏览器时间', async () => {
    await mount()
    await waitFor(() => expect(screen.getByText(/基准日·2026\/12\/04/)).toBeTruthy())
  })

  it('渲染接口给的维度名与权重，不自己算', async () => {
    await mount()
    await waitFor(() => expect(screen.getByText('波动率(反)')).toBeTruthy())
    expect(screen.getByText('动量')).toBeTruthy()
    expect(screen.getAllByText('30%').length).toBeGreaterThan(0)
  })

  it('口径说明来自接口', async () => {
    await mount()
    await waitFor(() => expect(screen.getByText(latest.caliber)).toBeTruthy())
  })
})
