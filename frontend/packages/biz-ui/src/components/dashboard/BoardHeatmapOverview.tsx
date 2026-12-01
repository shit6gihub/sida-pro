import { useId, type ReactNode } from 'react'
import { Button } from '@sida/base-ui/components/ui/button'
import { withAlpha } from '@sida/biz-ui/lib/stock-colors'
import { formatHeatPct, heatStepOf, type HeatPalette, type TreemapCell } from '@sida/biz-ui/lib/board-heatmap'

export const heatBands = [
  { key: 'deep-down', label: '≤−3%', swatch: -3 },
  { key: 'down', label: '小幅跌', swatch: -1.5, range: '−3% < 涨跌幅 < 0%' },
  { key: 'flat', label: '平盘', swatch: 0 },
  { key: 'up', label: '小幅涨', swatch: 1.5, range: '0% < 涨跌幅 < +3%' },
  { key: 'deep-up', label: '≥+3%', swatch: 3 },
  { key: 'missing', label: '缺行情', swatch: null },
] as const

export type HeatBand = typeof heatBands[number]['key']

export function heatBand(pct: number | null): HeatBand {
  if (pct == null || !Number.isFinite(pct)) return 'missing'
  if (heatStepOf(pct) === 'zero') return 'flat'
  if (pct <= -3) return 'deep-down'
  if (pct < 0) return 'down'
  return pct < 3 ? 'up' : 'deep-up'
}

export function heatGroups(cells: readonly TreemapCell[]) {
  const up: TreemapCell[] = [], down: TreemapCell[] = [], flat: TreemapCell[] = [], missing: TreemapCell[] = []
  for (const cell of cells) {
    switch (heatBand(cell.changePct)) {
      case 'deep-up': case 'up': up.push(cell); break
      case 'deep-down': case 'down': down.push(cell); break
      case 'flat': flat.push(cell); break
      case 'missing': missing.push(cell); break
    }
  }
  return [{ name: '上涨', cells: up }, { name: '下跌', cells: down },
    { name: '平盘', cells: flat }, { name: '缺行情', cells: missing }].filter(group => group.cells.length > 0)
}

export function overviewFill(pct: number | null, palette: HeatPalette) {
  if (pct == null || !Number.isFinite(pct) || heatStepOf(pct) === 'zero') return palette.neutral
  return withAlpha(pct > 0 ? palette.up : palette.down, .16 + Math.min(Math.abs(pct) / 3, 1) * .78)
}

export function HeatmapLegend({ cells, band, palette, onSelect }: {
  cells: readonly TreemapCell[]
  band?: HeatBand
  palette: HeatPalette
  onSelect: (key?: HeatBand) => void
}) {
  return <div role="group" aria-label="涨跌幅筛选" className="flex flex-wrap items-center gap-1">
    <Button type="button" size="sm" variant={!band ? 'secondary' : 'ghost'} className="min-h-11"
      aria-pressed={!band} onClick={() => onSelect()}>全部 {cells.length}</Button>
    {heatBands.map(item => {
      const size = cells.filter(cell => heatBand(cell.changePct) === item.key).length
      return <Button key={item.key} type="button" size="sm" variant={band === item.key ? 'secondary' : 'ghost'}
        aria-pressed={band === item.key} title={'range' in item ? item.range : item.label} className="min-h-11 gap-1.5" onClick={() => onSelect(band === item.key ? undefined : item.key)}>
        <span className="size-2.5 shrink-0 rounded-sm" aria-hidden
          style={{ backgroundColor: overviewFill(item.swatch, palette) }} />
        {item.label} <span className="tabular-nums text-muted-foreground">{size}</span>
      </Button>
    })}
  </div>
}

export function HeatmapBoardDetail({ cells, selected, onSelect, onClose, render }: {
  cells: readonly TreemapCell[]
  selected?: TreemapCell
  onSelect: (id: string) => void
  onClose: () => void
  render: (cell: TreemapCell) => ReactNode
}) {
  const title = useId()
  const sorted = [...cells].sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))
  return <aside aria-labelledby={title} className="min-w-0 space-y-3 rounded-lg bg-s2 p-3">
    <div className="flex items-center justify-between gap-2">
      <h2 id={title} className="text-[14px] font-semibold">板块详情</h2>
      {selected && <Button type="button" variant="ghost" size="sm" className="min-h-11" onClick={onClose}>清除选中</Button>}
    </div>
    <label className="block space-y-1 text-[12px] text-muted-foreground">
      <span>选择板块</span>
      <select className="block min-h-11 w-full rounded-md border border-input bg-card px-2 text-[14px] text-foreground"
        value={selected?.blockCode ?? ''} onChange={event => event.target.value ? onSelect(event.target.value) : onClose()}>
        <option value="">选择板块</option>
        {sorted.map(cell => <option key={cell.blockCode} value={cell.blockCode}>{cell.name} · {formatHeatPct(cell.changePct)}</option>)}
      </select>
    </label>
    {selected ? render(selected) : <p className="text-[12px] text-muted-foreground">点选色块或使用列表，查看行情与对应的 3D 异动回放。</p>}
  </aside>
}
