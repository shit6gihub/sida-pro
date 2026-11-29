import { useEffect, useEffectEvent, useMemo, useState } from 'react'
import { fetchAPI } from '@sida/api'
import { Button } from '@sida/base-ui/components/ui/button'
import { safeFixed, safeInt } from '@/lib/format'
import SpatialChart from '@/components/spatial/SpatialChart'
import type { SpatialBlock } from '@/components/spatial/model'
import FrameReplayControls from '@/components/spatial/FrameReplayControls'
import { useFrameReplay, useVisibleSpatialTab } from '@/components/spatial/use-frame-replay'

interface DepthLevel { side: 'bid' | 'ask'; rank: number; price: number; hands: number }
interface DepthFrame { ts: number; levels: DepthLevel[] }
interface DepthResponse {
  available: boolean
  source: string | null
  as_of: string | null
  snapshot_age_sec: number | null
  stale_after_sec: number
  frames: DepthFrame[]
  live_updates_allowed?: boolean
  market_open?: boolean
  refresh_interval_sec?: number
}

const NO_FRAMES: readonly DepthFrame[] = []

const timeLabel = (ts: number) => new Date(ts * 1000).toLocaleString('zh-CN', {
  timeZone: 'Asia/Shanghai', hour12: false,
})

export function orderbookBlocks(frames: readonly DepthFrame[], cursor: number) {
  const prices = [...new Set(frames.flatMap(frame => frame.levels.map(level => level.price)))].sort((a, b) => a - b)
  const minimum = prices[0]
  const spread = (prices[prices.length - 1] ?? minimum) - minimum
  const step = prices.slice(1).reduce((gap, price, index) => Math.min(gap, price - prices[index]), Infinity)
  const width = spread > 0 ? Math.min(1.1, step / spread * 15 * .84) : 1.1
  const max = frames.reduce((peak, frame) => Math.max(peak, ...frame.levels.map(level => level.hands)), 1)
  const window = frames.slice(Math.max(0, cursor - 4), cursor + 1)
  const end = window[window.length - 1]?.ts ?? 0
  const span = end - (window[0]?.ts ?? end)
  const timeGap = window.slice(1).reduce((gap, frame, index) => Math.min(gap, frame.ts - window[index].ts), Infinity)
  const depth = span > 0 ? Math.min(.7, timeGap / span * 9 * .85) : .7
  return [...window].reverse().flatMap(frame => frame.levels.map(level => {
    const height = Math.max(.025, level.hands / max * 4.4)
    const x = spread > 0 ? (level.price - minimum) / spread * 15 - 7.5 : 0
    const peers = frame.levels.filter(item => item.price === level.price)
    const slot = width / peers.length
    const offset = (peers.indexOf(level) - (peers.length - 1) / 2) * slot
    const z = span > 0 ? (frame.ts - end) / span * 9 + 4.5 : 0
    const block: SpatialBlock = {
      id: `${frame.ts}:${level.side}:${level.rank}`,
      label: `${frame.ts === end ? '本帧' : timeLabel(frame.ts).split(' ').pop()} · ${level.side === 'bid' ? '买' : '卖'}${level.rank} · ${safeFixed(level.price, 2)} 元`,
      center: [x + offset, height / 2, z],
      size: [slot, height, depth],
      tone: level.side === 'bid' ? 'primary' : 'warning',
      historical: frame.ts !== end,
    }
    return { block, frame, level }
  }))
}

export default function OrderbookDepth({ symbol }: { symbol: string }) {
  const [request, setRequest] = useState({ id: 0, automatic: false })
  const [snapshot, setSnapshot] = useState<{ id: number; checkedAt: number; data?: DepthResponse; error?: string }>()
  const visible = useVisibleSpatialTab()
  const data = snapshot?.data
  const replay = useFrameReplay(data?.frames ?? NO_FRAMES)
  const { frames, cursor, following } = replay
  const loading = snapshot?.id !== request.id
  const forgetHistory = useEffectEvent(replay.follow)

  useEffect(() => {
    let active = true
    const query = `symbol=${encodeURIComponent(symbol)}${request.automatic ? '&automatic=true' : ''}`
    fetchAPI<DepthResponse>(`/orderbook-ob/depth?${query}`, { cacheMode: 'reload' })
      .then(result => { if (active) setSnapshot({ id: request.id, checkedAt: Date.now(), data: result }) })
      .catch((error: unknown) => {
        if (!active) return
        const restricted = error instanceof Error && 'status' in error && (error.status === 401 || error.status === 403)
        if (restricted) forgetHistory()
        const reason = error instanceof Error && error.message ? error.message : ''
        const fallback = restricted ? '当前账号没有可用的 L2 访问权限。' : '盘口快照读取失败。'
        const checkedAt = Date.now()
        setSnapshot(previous => ({ id: request.id, checkedAt, data: restricted ? undefined : previous?.data, error: reason || fallback }))
      })
    return () => { active = false }
  }, [request, symbol])

  const refresh = (automatic = false) => setRequest(current => ({ id: current.id + 1, automatic }))
  const poll = useEffectEvent(() => refresh(true))
  const checkedAt = snapshot?.checkedAt
  const pollInterval = data?.market_open ? Math.max(5, data.refresh_interval_sec ?? 20) * 1000 : 60_000

  useEffect(() => {
    if (!visible || !following || !data?.live_updates_allowed || loading || checkedAt == null) return
    const delay = Math.max(0, pollInterval - (Date.now() - checkedAt))
    const timer = window.setTimeout(poll, delay)
    return () => window.clearTimeout(timer)
  }, [checkedAt, data?.live_updates_allowed, following, loading, pollInterval, visible])

  const items = useMemo(() => frames.length ? orderbookBlocks(frames, cursor) : [], [frames, cursor])
  const model = useMemo(() => ({ blocks: items.map(item => item.block) }), [items])
  const frame = frames[cursor]
  if (!data || !frame) {
    const emptyLabel = data && following && data.live_updates_allowed && data.market_open
      ? '当前标的暂无逐档快照，盘中仍会检查新快照。'
      : '当前标的暂无可用的逐档盘口快照。'
    return (
      <div className="space-y-2 rounded-lg bg-s2 p-3 text-[14px] text-muted-foreground">
        <p role="status">{!snapshot ? '正在读取已保存的逐档盘口…' : snapshot.error ?? emptyLabel}</p>
        {snapshot && <Button type="button" variant="outline" className="min-h-11" disabled={loading} onClick={() => refresh()}>重新读取</Button>}
      </div>
    )
  }

  const age = data.snapshot_age_sec
  const stale = age == null || age > data.stale_after_sec
  const followStatus = snapshot?.error ? '更新失败' : !data.live_updates_allowed ? '手动刷新'
    : !data.market_open ? '非采集时段' : stale ? '等待新鲜快照' : '盘中跟随'
  return (
    <SpatialChart
      selectionScope={frame.ts}
      animateUpdates
      marketStage="depth"
      title="盘口 3D 深度回放"
      description={`横向价位、纵深为时间、柱高为挂单量（手），零量显示薄片。蓝色买盘、琥珀色卖盘。数据来自已保存的滚动快照 · 来源 ${data.source ?? '未记录'}。`}
      model={model}
      controls={
        <FrameReplayControls replay={{
          ...replay,
          follow: () => {
            replay.follow()
            if (data.live_updates_allowed && !loading) refresh(true)
          },
        }} count={frames.length} frameTime={`${timeLabel(frame.ts)}（北京时间）`} followStatus={followStatus}
          followTone={snapshot?.error || (data.market_open && stale) ? 'warning' : data.live_updates_allowed && data.market_open ? 'success' : 'neutral'}>
          <Button type="button" variant="ghost" className="min-h-11" disabled={loading} onClick={() => refresh()}>{loading ? '读取中…' : '刷新快照'}</Button>
          {following && <span className="text-[12px] text-muted-foreground">
            {age == null ? '快照延迟未知' : `读取时距采集 ${safeInt(age)} 秒${stale ? ' · 已超出新鲜窗口' : ''}`}
          </span>}
          {snapshot?.error && <p role="status" className="w-full text-[12px] text-destructive">{snapshot.error} 当前保留上次快照。</p>}
        </FrameReplayControls>
      }
      renderDetails={id => {
        const item = items.find(entry => entry.block.id === id)
        if (!item) return null
        return (
          <div className="space-y-1">
            <p className="font-semibold">{item.level.side === 'bid' ? '买' : '卖'} {item.level.rank}档</p>
            <p>价位 {safeFixed(item.level.price, 2)} 元</p>
            <p>挂单量 {safeInt(item.level.hands)} 手</p>
            <p>{timeLabel(item.frame.ts)}（北京时间）</p>
          </div>
        )
      }}
    />
  )
}
