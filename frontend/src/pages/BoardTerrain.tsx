import { useMemo, useState } from 'react'
import { Button } from '@sida/base-ui/components/ui/button'
import type { BoardSpatialSnapshot } from '@sida/biz-ui/components/dashboard/BoardHeatmap'
import { ANOMALY_LABEL, formatHeatPct, type HeatAreaMetric, type TreemapCell } from '@sida/biz-ui/lib/board-heatmap'
import { safeFixed, safeMoneyUnsigned, safeNum } from '@/lib/format'
import SpatialChart from '@/components/spatial/SpatialChart'
import type { SpatialBlock } from '@/components/spatial/model'
import FrameReplayControls from '@/components/spatial/FrameReplayControls'
import { useFrameReplay } from '@/components/spatial/use-frame-replay'

const BEIJING_DATE = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' })
const BEIJING_TIME = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit',
})

export interface BoardFrame {
  time: number
  cells: readonly TreemapCell[]
  snapshot: BoardSpatialSnapshot
}

function sourceName(source?: string) {
  if (source === 'tdx_tq') return '通达信采样'
  if (source === 'tdx') return '通达信'
  if (source === 'ths') return '同花顺'
  return source ?? '未记录'
}

interface Rect { x: number; z: number; w: number; d: number }

function hasArea(cell: TreemapCell) {
  return cell.value > 0 && Number.isFinite(cell.value)
}

export function boardTerrain(cells: readonly TreemapCell[], anchor = cells): SpatialBlock[] {
  const result: SpatialBlock[] = []
  const current = new Map(cells.filter(hasArea).map(cell => [cell.blockCode, cell]))
  const anchored = anchor.filter(hasArea)
  const boardIds = new Set(anchored.map(cell => cell.blockCode))
  const sorted = [...anchored, ...[...current.values()].filter(cell => !boardIds.has(cell.blockCode))]
    .sort((a, b) => b.value - a.value || a.blockCode.localeCompare(b.blockCode))
  function pack(group: TreemapCell[], area: Rect) {
    if (!group.length) return
    if (group.length === 1) {
      const cell = current.get(group[0].blockCode)
      if (!cell) return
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

function comparable(before: BoardFrame, after: BoardFrame) {
  return Boolean(before.snapshot.source) && before.snapshot.source === after.snapshot.source
    && BEIJING_DATE.format(before.time) === BEIJING_DATE.format(after.time)
}

export function boardReplayEvents(frames: readonly BoardFrame[], archived = false) {
  return frames.flatMap((frame, index) => {
    const prior = frames[index - 1]
    if (!archived && (!prior || !comparable(prior, frame))) return []
    const previous = new Map(prior?.cells.map(cell => [cell.blockCode, cell]))
    return frame.cells.flatMap(cell => {
      const before = previous.get(cell.blockCode)
      const changes = cell.anomaly?.kinds.filter(kind => {
        if (archived) return true
        const priorValue = kind === 'heavy_volume' ? before?.volumeRatio : before?.speed
        return safeNum(priorValue) != null && !before?.anomaly?.kinds.includes(kind)
      })
      return (archived || before) && changes?.length ? [{
        index, time: frame.time, id: cell.blockCode, name: cell.name,
        label: changes.map(kind => ANOMALY_LABEL[kind]).join(' · '),
      }] : []
    })
  }).reverse().slice(0, 8)
}

export default function BoardTerrain({ cells, metric, snapshot, onOpen, archive, initialBoard, renderArchiveActions }: {
  cells: readonly TreemapCell[]
  metric: HeatAreaMetric
  snapshot: BoardSpatialSnapshot
  onOpen: (id: string, at?: number) => void
  initialBoard?: string
  archive?: { frames: readonly BoardFrame[]; layout: readonly TreemapCell[]; intervalSeconds: number; initialBoard?: string; initialCursor?: number }
  renderArchiveActions?: (id: string, at: number, cell: TreemapCell) => React.ReactNode
}) {
  const [recorded, setRecorded] = useState<readonly BoardFrame[]>([])
  const [layout, setLayout] = useState<{ day: string; cells: readonly TreemapCell[] }>()
  const initialSelection = archive?.initialBoard ?? initialBoard
  const [selectedId, setSelectedId] = useState(initialSelection)
  const [focusRequest, setFocusRequest] = useState<{ id: string } | undefined>(() => {
    if (!initialSelection || (archive && archive.initialCursor == null)) return undefined
    return { id: initialSelection }
  })
  const [showReference, setShowReference] = useState(false)
  const time = cells.length && snapshot.live && !snapshot.updateFailed && snapshot.asOf ? Date.parse(snapshot.asOf) : NaN
  const previous = recorded[recorded.length - 1]
  if (!archive && Number.isFinite(time) && (!previous || time > previous.time)) {
    const day = BEIJING_DATE.format(time)
    const sameDay = previous && BEIJING_DATE.format(previous.time) === day
    if (layout?.day !== day) setLayout({ day, cells })
    setRecorded([...(sameDay ? recorded.slice(-59) : []), { time, cells, snapshot }])
  }

  const replay = useFrameReplay(archive?.frames ?? recorded, archive?.initialCursor)
  const frame = replay.frames[replay.cursor]
  const isLive = !archive && replay.following
  const displayed = isLive ? cells : frame?.cells ?? cells
  const shownSnapshot = !isLive && frame ? frame.snapshot : snapshot
  const shownTime = isLive ? (snapshot.asOf && snapshot.live ? Date.parse(snapshot.asOf) : NaN) : frame?.time ?? NaN
  const frameTime = Number.isFinite(shownTime)
    ? `${BEIJING_DATE.format(shownTime)} ${BEIJING_TIME.format(shownTime)}（北京时间）`
    : `数据日期 ${shownSnapshot.tradeDate ?? '未记录'}`
  const followStatus = archive ? '历史快照' : snapshot.updateFailed ? '更新失败' : !cells.length ? '暂无可绘数据'
    : !snapshot.live ? (snapshot.marketOpen ? '盘中快照暂缺 · 日线数据' : '最近日终数据')
    : Number.isFinite(time) ? '盘中跟随' : '盘中时间未记录'
  const anchor = archive?.layout ?? (frame && layout?.day === BEIJING_DATE.format(frame.time)
    ? layout.cells : replay.frames[0]?.cells ?? displayed)
  const blocks = useMemo(() => boardTerrain(displayed, anchor), [displayed, anchor])
  const isArchive = Boolean(archive)
  const events = useMemo(() => boardReplayEvents(replay.frames, isArchive), [replay.frames, isArchive])
  const prior = replay.frames[replay.cursor - 1]
  const activeId = blocks.find(block => block.id === selectedId)?.id ?? blocks[0]?.id
  const gap = archive && frame && prior && frame.time - prior.time > 1.5 * archive.intervalSeconds * 1000
  const compareFrame = !gap && frame && prior && comparable(prior, frame)
    && (!replay.following || frame.time === shownTime) ? prior : undefined
  const reference = useMemo(() => {
    if (!showReference || !compareFrame) return undefined
    const previous = compareFrame.cells.find(cell => cell.blockCode === activeId)
    const current = displayed.find(cell => cell.blockCode === activeId)
    const previousPct = safeNum(previous?.changePct)
    const currentPct = safeNum(current?.changePct)
    if (previousPct == null || currentPct == null) return undefined
    const block = boardTerrain(compareFrame.cells, anchor).find(item => item.id === activeId)
    if (!block) return undefined
    const delta = currentPct - previousPct
    return { block, delta: Math.abs(delta) < .005 ? 0 : delta, time: compareFrame.time, previousPct }
  }, [activeId, anchor, compareFrame, displayed, showReference])
  const model = useMemo(() => ({ blocks, reference: reference?.block }), [blocks, reference?.block])
  return (
    <SpatialChart
      animateUpdates
      marketStage="terrain"
      selectedId={selectedId}
      onSelect={setSelectedId}
      focusRequest={focusRequest}
      title="板块 3D 地形"
      description={`面积${metric === 'equal' ? '等权' : '按首帧成交额排布，缺额用最小占位'}。回放期间保留板块布局。涨在零线上方、跌在下方。高度随涨跌绝对值增加，大幅波动按固定曲线压缩，精确数值见详情。灰色薄片表示平盘或无涨跌数据。`}
      model={model}
      controls={
        <FrameReplayControls replay={replay} archived={isArchive} count={replay.frames.length} frameTime={frameTime} followStatus={followStatus}
          followTone={snapshot.updateFailed || (snapshot.marketOpen && !snapshot.live) ? 'warning'
            : followStatus === '盘中跟随' ? 'success' : 'neutral'}
          currentIsFrame={replay.following ? frame?.time === shownTime : Boolean(frame)}>
          <span className="text-[12px] text-muted-foreground">
            来源 {sourceName(shownSnapshot.source)}
            {shownSnapshot.live && ` · 盘中覆盖 ${shownSnapshot.liveCount}/${shownSnapshot.count}`}
          </span>
          <p className="w-full text-[12px] text-muted-foreground">
            {archive ? `按实际采样回放（约每 ${archive.intervalSeconds / 60} 分钟），停采与午休时段留空。`
              : '回放收录当前分类和面积模式下收到的盘中快照，最多 60 帧。'}
          </p>
          {gap && <p className="w-full text-[12px] text-muted-foreground">与前帧之间有采样空档，前帧轮廓不可用。</p>}
          {events.length > 0 && (
            <div className="w-full space-y-1">
              <p className="text-[12px] font-medium text-foreground">异动关键帧</p>
              <div className="flex flex-wrap gap-1">
                {events.map(event => (
                  <Button key={`${event.time}:${event.id}`} type="button" variant="ghost" className="min-h-11"
                    aria-pressed={!replay.following && replay.cursor === event.index && activeId === event.id}
                    onClick={() => {
                      replay.seek(event.index)
                      setSelectedId(event.id)
                      setShowReference(true)
                      setFocusRequest({ id: event.id })
                    }}>
                    {BEIJING_TIME.format(event.time)} · {event.name} · {event.label}
                  </Button>
                ))}
              </div>
            </div>
          )}
          {compareFrame && (
            <Button type="button" variant="ghost" className="min-h-11" aria-pressed={showReference}
              onClick={() => setShowReference(value => !value)}>叠加前一帧轮廓</Button>
          )}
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
            {showReference && compareFrame && (reference ? (
              <p className="text-[12px] text-muted-foreground">
                细线为 {BEIJING_TIME.format(reference.time)} 的前一帧，涨跌幅 {formatHeatPct(reference.previousPct)}，
                本帧变化 {reference.delta > 0 ? '+' : ''}{safeFixed(reference.delta, 2)} 个百分点。
              </p>
            ) : <p className="text-[12px] text-muted-foreground">此板块两帧间缺少可比较的涨跌幅。</p>)}
            <Button type="button" variant="outline" className="min-h-11" onClick={() => onOpen(id, frame?.time)}>查看{archive ? '当前' : ''}成分股</Button>
            {archive && frame && renderArchiveActions?.(id, frame.time, cell)}
          </div>
        )
      }}
    />
  )
}
