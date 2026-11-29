import { useEffect, useMemo, useState } from 'react'
import { marketReplayApi, type ReplaySeriesItem, type ReplayTreeResp } from '@sida/api'
import { Button } from '@sida/base-ui/components/ui/button'
import { safeFixed, safeInt, safeNum } from '@/lib/format'
import SpatialChart from '@/components/spatial/SpatialChart'
import type { SpatialBlock, SpatialConnection } from '@/components/spatial/model'

export function ladderModel(current: ReplayTreeResp, previous?: ReplayTreeResp) {
  const days = previous ? [current, previous] : [current]
  const items = days.flatMap((day, index) =>
    day.levels.filter(level => Number.isFinite(level.board) && level.board > 0).flatMap(level => {
      const stride = Math.min(2.4, 18 / Math.max(1, level.members.length))
      return level.members.map((member, offset) => {
        const name = member.name ?? member.symbol ?? '名称未记录'
        const block: SpatialBlock = {
          id: `${day.trade_date}:${level.board}:${offset}`,
          label: `${day.trade_date_iso} · ${level.board}板 · ${name}`,
          caption: `${name} · ${level.board}板`,
          center: [(offset - (level.members.length - 1) / 2) * stride, level.board * 1.05, index ? -3.5 : previous ? 3.5 : 0],
          size: [stride * .60, .48, .8],
          tone: index === 0 ? 'primary' : 'muted',
        }
        return { day, level, member, block }
      })
    }),
  )
  const connections: SpatialConnection[] = []
  const bySymbol = new Map(items.filter(item => item.day === previous && item.member.symbol)
    .map(item => [item.member.symbol, item]))
  for (const item of items) {
    if (item.day !== current || !item.member.symbol) continue
    const earlier = bySymbol.get(item.member.symbol)
    if (earlier) connections.push({ from: earlier.block.id, to: item.block.id, tone: 'primary' })
  }
  return { items, model: { blocks: items.map(item => item.block), connections } }
}

export default function ReplayTreeSpatial({ tree, series, selectDate, openStock }: {
  tree: ReplayTreeResp
  series: readonly ReplaySeriesItem[]
  selectDate: (date: string) => void
  openStock: (symbol: string) => void
}) {
  const raw = tree.prev_comparison.prev_date ?? tree.promotion.prev_date
  const earlierDate = typeof raw === 'string' ? raw.replace(/-/g, '') : ''
  const compareDate = /^\d{8}$/.test(earlierDate) && earlierDate < tree.trade_date ? earlierDate : ''
  const [comparison, setComparison] = useState<{ date: string; value?: ReplayTreeResp }>()
  const [attempt, setAttempt] = useState(0)
  const previous = comparison?.date === compareDate ? comparison?.value : undefined
  useEffect(() => {
    if (!compareDate) return
    let current = true
    marketReplayApi.tree(compareDate).then(response => {
      if (!current) return
      const valid = response.available && response.trade_date === compareDate && response.caliber === tree.caliber && response.market === tree.market
      setComparison({ date: compareDate, value: valid ? response : undefined })
    }).catch(() => { if (current) setComparison({ date: compareDate }) })
    return () => { current = false }
  }, [attempt, compareDate, tree.caliber, tree.market])

  const { items, model } = useMemo(() => ladderModel(tree, previous), [tree, previous])
  const days = series.filter(item => item.available && item.trade_date !== tree.trade_date)
  const rate = safeNum(tree.promotion.promo_rate_pct)
  return (
    <SpatialChart
      title="3D 连板梯队"
      description={
        <>
          <p>高度表示连板层级。前景为当日，后景为上一交易日。连线仅表示两日已返回明细中的同一标的。</p>
          <p>口径 {tree.caliber} · {tree.detail_partial || tree.levels.some(level => level.members_truncated) ? '当日成员明细为部分样本' : '展示已落库成员'} · 晋级率 {rate == null ? '无数据' : `${safeFixed(rate, 1)}%`} · 样本 {safeInt(tree.promotion.sample_count, '未知')}</p>
          <p>{previous ? `对照日期 ${previous.trade_date_iso}${previous.detail_partial || previous.levels.some(level => level.members_truncated) ? '（部分成员明细）' : ''}` : !compareDate ? '没有可用的相邻交易日对照。' : comparison?.date !== compareDate ? '正在读取上一交易日明细…' : '上一交易日同口径明细不可用。'}</p>
        </>
      }
      model={model}
      selectionScope={tree.trade_date}
      controls={(
        <div className="flex flex-wrap items-end gap-2">
          <label className="space-y-1 text-[12px] text-muted-foreground">
            <span className="block">交易日</span>
            <select className="min-h-11 max-w-full rounded-md border border-input bg-card px-2 text-[16px] text-foreground"
              value={tree.trade_date} onChange={event => selectDate(event.target.value)}>
              <option value={tree.trade_date}>{tree.trade_date_iso}</option>
              {days.map(item => <option key={item.trade_date} value={item.trade_date}>{item.trade_date_iso}</option>)}
            </select>
          </label>
          {comparison?.date === compareDate && compareDate && !previous && (
            <Button type="button" variant="outline" className="min-h-11" onClick={() => { setComparison(undefined); setAttempt(value => value + 1) }}>重读对照日</Button>
          )}
        </div>
      )}
      renderDetails={id => {
        const item = items.find(value => value.block.id === id)
        if (!item) return null
        return (
          <div className="space-y-1">
            <p className="font-semibold">{item.member.name ?? item.member.symbol ?? '名称未记录'}</p>
            <p>{item.day.trade_date_iso} · {item.level.board}板</p>
            <p>该层共 {safeInt(item.level.count)} 家 · 明细 {item.level.members.length} 家</p>
            <p>行业 {item.member.industry ?? '未记录'} · 首次封板 {item.member.first_seal ?? '未记录'}</p>
            {item.member.symbol && <Button type="button" variant="outline" className="mt-2 min-h-11" onClick={() => openStock(item.member.symbol!)}>查看个股</Button>}
          </div>
        )
      }}
    />
  )
}
