import { useMemo } from 'react'
import { Button } from '@sida/base-ui/components/ui/button'
import { formatHeatPct, type HeatAreaMetric, type TreemapCell } from '@sida/biz-ui/lib/board-heatmap'
import { safeMoneyUnsigned, safeNum } from '@/lib/format'
import SpatialChart from '@/components/spatial/SpatialChart'
import type { SpatialBlock } from '@/components/spatial/model'

interface Rect { x: number; z: number; w: number; d: number }

export function boardTerrain(cells: readonly TreemapCell[]): SpatialBlock[] {
  const result: SpatialBlock[] = []
  const sorted = cells.filter(cell => cell.value > 0 && Number.isFinite(cell.value)).sort((a, b) => b.value - a.value)
  function pack(group: TreemapCell[], area: Rect) {
    if (!group.length) return
    if (group.length === 1) {
      const cell = group[0]
      const pct = safeNum(cell.changePct)
      const height = Math.max(.085, Math.min(3, Math.abs(pct ?? 0)) * .67)
      result.push({
        id: cell.blockCode, label: cell.name,
        center: [area.x + area.w / 2, pct != null && pct < 0 ? -height / 2 : height / 2, area.z + area.d / 2],
        size: [area.w * .94, height, area.d * .94],
        tone: pct == null || pct === 0 ? 'muted' : pct > 0 ? 'up' : 'down',
      })
      return
    }
    const total = group.reduce((sum, item) => sum + item.value, 0)
    let split = 1
    let weight = group[0].value
    while (split < group.length - 1 && weight + group[split].value / 2 < total / 2) {
      weight += group[split].value
      split++
    }
    const share = weight / total
    if (area.w >= area.d) {
      const w = area.w * share
      pack(group.slice(0, split), { ...area, w })
      pack(group.slice(split), { ...area, x: area.x + w, w: area.w - w })
    } else {
      const d = area.d * share
      pack(group.slice(0, split), { ...area, d })
      pack(group.slice(split), { ...area, z: area.z + d, d: area.d - d })
    }
  }
  pack(sorted, { x: -10, z: -6, w: 20, d: 12 })
  return result
}

export default function BoardTerrain({ cells, metric, onOpen }: {
  cells: readonly TreemapCell[]
  metric: HeatAreaMetric
  onOpen: (id: string) => void
}) {
  const model = useMemo(() => ({ blocks: boardTerrain(cells) }), [cells])
  return (
    <SpatialChart
      title="板块 3D 地形"
      description={`面积${metric === 'equal' ? '等权' : '表示成交额，个别缺额用最小占位'}。以零涨跌为基准，涨在上、跌在下，立体高度按 ±3% 截断。灰色薄片表示平盘或涨跌缺失。`}
      model={model}
      renderDetails={id => {
        const cell = cells.find(item => item.blockCode === id)
        if (!cell) return null
        const volume = safeMoneyUnsigned(cell.volume, '无数据')
        return (
          <div className="space-y-2">
            <p className="font-semibold">{cell.name}</p>
            <p>涨跌幅 {formatHeatPct(cell.changePct)}</p>
            <p>成交额 {volume}{volume !== '无数据' && '元'}</p>
            <p>数据日期 {cell.date || '未记录'}</p>
            <Button type="button" variant="outline" className="min-h-11" onClick={() => onOpen(id)}>查看成分股</Button>
          </div>
        )
      }}
    />
  )
}
