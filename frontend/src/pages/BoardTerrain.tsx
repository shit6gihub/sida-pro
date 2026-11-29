import { useMemo, useState } from 'react'
import { Button } from '@sida/base-ui/components/ui/button'
import type { BoardSpatialSnapshot } from '@sida/biz-ui/components/dashboard/BoardHeatmap'
import { formatHeatPct, type HeatAreaMetric, type TreemapCell } from '@sida/biz-ui/lib/board-heatmap'
import { safeMoneyUnsigned, safeNum } from '@/lib/format'
import SpatialChart from '@/components/spatial/SpatialChart'
import type { SpatialBlock } from '@/components/spatial/model'
import FrameReplayControls from '@/components/spatial/FrameReplayControls'
import { useFrameReplay } from '@/components/spatial/use-frame-replay'

const BEIJING_DATE = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' })
const BEIJING_TIME = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit',
})

interface BoardFrame {
  time: number
  cells: readonly TreemapCell[]
  snapshot: BoardSpatialSnapshot
}

function sourceName(source?: string) {
  if (source === 'tdx') return '通达信'
  if (source === 'ths') return '同花顺'
  return source ?? '未记录'
}

interface Rect { x: number; z: number; w: number; d: number }

export function boardTerrain(cells: readonly TreemapCell[]): SpatialBlock[] {
  const result: SpatialBlock[] = []
  const sorted = cells.filter(cell => cell.value > 0 && Number.isFinite(cell.value)).sort((a, b) => b.value - a.value)
  function pack(group: TreemapCell[], area: Rect) {
    if (!group.length) return
    if (group.length === 1) {
      const cell = group[0]
      const pct = safeNum(cell.changePct)
      const magnitude = Math.abs(pct ?? 0)
      // Fixed, monotone scale keeps successive frames comparable while leaving headroom for outliers.
      const height = .085 + 1.925 * (magnitude / (magnitude + 5))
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

export default function BoardTerrain({ cells, metric, snapshot, onOpen }: {
  cells: readonly TreemapCell[]
  metric: HeatAreaMetric
  snapshot: BoardSpatialSnapshot
  onOpen: (id: string) => void
}) {
  const [recorded, setRecorded] = useState<readonly BoardFrame[]>([])
  const time = cells.length && snapshot.live && !snapshot.updateFailed && snapshot.asOf ? Date.parse(snapshot.asOf) : NaN
  const previous = recorded[recorded.length - 1]
  if (Number.isFinite(time) && (!previous || time > previous.time)) {
    const sameDay = previous && BEIJING_DATE.format(previous.time) === BEIJING_DATE.format(time)
    setRecorded([...(sameDay ? recorded.slice(-59) : []), { time, cells, snapshot }])
  }

  const replay = useFrameReplay(recorded)
  const frame = replay.frames[replay.cursor]
  const displayed = replay.following ? cells : frame?.cells ?? cells
  const shownSnapshot = !replay.following && frame ? frame.snapshot : snapshot
  const shownTime = replay.following ? (snapshot.asOf && snapshot.live ? Date.parse(snapshot.asOf) : NaN) : frame?.time ?? NaN
  const frameTime = Number.isFinite(shownTime)
    ? `${BEIJING_DATE.format(shownTime)} ${BEIJING_TIME.format(shownTime)}（北京时间）`
    : `数据日期 ${shownSnapshot.tradeDate ?? '未记录'}`
  const followStatus = snapshot.updateFailed ? '更新失败' : !cells.length ? '暂无可绘数据'
    : !snapshot.live ? (snapshot.marketOpen ? '盘中快照暂缺 · 日线数据' : '最近日终数据')
    : Number.isFinite(time) ? '盘中跟随' : '盘中时间未记录'
  const model = useMemo(() => ({ blocks: boardTerrain(displayed) }), [displayed])
  return (
    <SpatialChart
      animateUpdates
      marketStage="terrain"
      title="板块 3D 地形"
      description={`面积${metric === 'equal' ? '等权' : '表示成交额，个别缺额用最小占位'}。涨在零线上方、跌在下方。高度随涨跌绝对值增加，大幅波动按固定曲线压缩，精确数值见详情。灰色薄片表示平盘或无涨跌数据。`}
      model={model}
      controls={
        <FrameReplayControls replay={replay} count={replay.frames.length} frameTime={frameTime} followStatus={followStatus}
          followTone={snapshot.updateFailed || (snapshot.marketOpen && !snapshot.live) ? 'warning'
            : followStatus === '盘中跟随' ? 'success' : 'neutral'}
          currentIsFrame={replay.following ? frame?.time === shownTime : Boolean(frame)}>
          <span className="text-[12px] text-muted-foreground">
            来源 {sourceName(shownSnapshot.source)}
            {shownSnapshot.live && ` · 盘中覆盖 ${shownSnapshot.liveCount}/${shownSnapshot.count}`}
          </span>
          <p className="w-full text-[12px] text-muted-foreground">
            回放收录当前分类和面积模式下收到的盘中快照，最多 60 帧。
          </p>
          {snapshot.updateFailed && <p role="status" className="w-full text-[12px] text-destructive">更新失败，保留上次响应。</p>}
          {replay.following && snapshot.missingVolume && <p role="status" className="w-full text-[12px] text-muted-foreground">
            当前快照缺少成交额。切换到「面积:等权」可查看涨跌分布。
          </p>}
        </FrameReplayControls>
      }
      renderDetails={id => {
        const cell = displayed.find(item => item.blockCode === id)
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
