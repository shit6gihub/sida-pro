// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, describe, expect, it } from 'vitest'
import type { DashboardWorkbenchClock } from '@sida/api'
import MarketSessionWorkbench from '@/components/dashboard/MarketSessionWorkbench'
import WorkbenchDestination from '@/components/dashboard/WorkbenchDestination'

const perms = new Set(['view_heatmap', 'view_quotes', 'view_opportunities'])
const morning: DashboardWorkbenchClock = {
  phase: 'premarket', phase_text: '盘前准备',
  observed_at: '2026-11-27T09:00:00+08:00',
  trade_date: '2026-11-27', latest_completed_date: '2026-11-26',
}
const intraday: DashboardWorkbenchClock = {
  ...morning, phase: 'intraday', phase_text: '连续交易', observed_at: '2026-11-27T09:30:00+08:00',
}

afterEach(cleanup)

describe('分时段工作台', () => {
  it('follows the clock unless the user pins a stage', () => {
    const board = (clock: DashboardWorkbenchClock) => <MemoryRouter>
      <MarketSessionWorkbench myPerms={perms} clock={clock} />
    </MemoryRouter>
    const { rerender } = render(board(morning))
    expect(screen.getByRole('tab', { name: '盘前' }).getAttribute('aria-selected')).toBe('true')
    fireEvent.keyDown(screen.getByRole('tab', { name: '盘前' }), { key: 'ArrowRight' })
    expect(screen.getByRole('tab', { name: '竞价' }).getAttribute('aria-selected')).toBe('true')
    rerender(board(intraday))
    expect(screen.getByText('连续交易')).toBeTruthy()
    expect(screen.getByRole('tab', { name: '竞价' }).getAttribute('aria-selected')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: '跟随当前时段' }))
    expect(screen.getByRole('tab', { name: '盘中' }).getAttribute('aria-selected')).toBe('true')
    expect(screen.getByRole('link', { name: /板块 3D 地形/ }).getAttribute('href'))
      .toBe('/heatmap?view=terrain&workbenchStage=intraday&workbenchDate=2026-11-27')
  })

  it('opens the completed archive and returns to the chosen workbench stage', () => {
    render(<MemoryRouter initialEntries={['/?stage=after_hours']}>
      <Routes>
        <Route path="/" element={<MarketSessionWorkbench myPerms={perms} clock={intraday} />} />
        <Route path="/heatmap" element={<WorkbenchDestination>历史盘面</WorkbenchDestination>} />
      </Routes>
    </MemoryRouter>)
    const archive = screen.getByRole('link', { name: /板块历史盘面/ })
    expect(archive.getAttribute('href'))
      .toBe('/heatmap?view=archive&date=2026-11-26&workbenchStage=after_hours&workbenchDate=2026-11-26')
    fireEvent.click(archive)
    expect(screen.getByText(/研究交易日 2026-11-26/)).toBeTruthy()
    fireEvent.click(screen.getByRole('link', { name: '返回盘后工作台' }))
    expect(screen.getByRole('tab', { name: '盘后' }).getAttribute('aria-selected')).toBe('true')
  })

  it('exposes only authorized destinations and labels the stale server clock', () => {
    render(<MemoryRouter>
      <MarketSessionWorkbench myPerms={new Set(['view_heatmap'])} clock={intraday} stale />
    </MemoryRouter>)
    expect(screen.getByText('上次确认 · 连续交易')).toBeTruthy()
    expect(screen.getByRole('link', { name: /板块 3D 地形/ })).toBeTruthy()
    expect(screen.queryByRole('link', { name: /大盘观察|数智参谋/ })).toBeNull()
  })
})
