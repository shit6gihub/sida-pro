import { useCallback, useEffect, useMemo, useState } from 'react'
import { fetchAPI } from '@sida/api'
import { Button } from '@sida/base-ui/components/ui/button'
import { safeFixed, safeInt } from '@/lib/format'
import SpatialChart from '@/components/spatial/SpatialChart'
import type { SpatialBlock } from '@/components/spatial/model'

interface DepthLevel { side: 'bid' | 'ask'; rank: number; price: number; hands: number }
interface DepthFrame { ts: number; levels: DepthLevel[] }
interface DepthResponse {
  available: boolean
  source: string | null
  as_of: string | null
  snapshot_age_sec: number | null
  stale_after_sec: number
  frames: DepthFrame[]
}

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
    }
    return { block, frame, level }
  }))
}

export default function OrderbookDepth({ symbol }: { symbol: string }) {
  const [attempt, setAttempt] = useState(0)
  const [snapshot, setSnapshot] = useState<{ attempt: number; data?: DepthResponse; error?: string }>()
  const [timestamp, setTimestamp] = useState<number>()
  const load = useCallback(() => fetchAPI<DepthResponse>(
    `/orderbook-ob/depth?symbol=${encodeURIComponent(symbol)}`, { cacheMode: 'reload' },
  ), [symbol])

  useEffect(() => {
    let active = true
    load().then(data => { if (active) setSnapshot({ attempt, data }) }).catch((error: unknown) => {
      if (!active) return
      const restricted = error instanceof Error && 'status' in error && error.status === 403
      // 403 可能是"无权限", 也可能是"试用次数用完"—— 后端 message 才是真实原因, 优先透传。
      const reason = error instanceof Error && error.message ? error.message : ''
      const fallback = restricted ? '当前账号没有可用的 L2 访问权限。' : '盘口快照读取失败。'
      setSnapshot(previous => ({ attempt, data: restricted ? undefined : previous?.data, error: reason || fallback }))
    })
    return () => { active = false }
  }, [attempt, load])

  const data = snapshot?.data
  const frames = data?.frames
  const chosen = frames?.findIndex(frame => frame.ts === timestamp) ?? -1
  const cursor = chosen < 0 ? (frames?.length ?? 1) - 1 : chosen
  const items = useMemo(() => frames ? orderbookBlocks(frames, cursor) : [], [frames, cursor])
  const model = useMemo(() => ({ blocks: items.map(item => item.block) }), [items])
  const loading = snapshot?.attempt !== attempt
  if (!data?.available || !frames?.length) {
    return (
      <div className="space-y-2 rounded-lg bg-s2 p-3 text-[14px] text-muted-foreground">
        <p role="status">{loading ? '正在读取已保存的逐档盘口…' : snapshot?.error ?? '当前标的暂无可用的逐档盘口快照。'}</p>
        {!loading && <Button type="button" variant="outline" className="min-h-11" onClick={() => setAttempt(value => value + 1)}>重新读取</Button>}
      </div>
    )
  }

  const frame = frames[cursor]
  const age = data.snapshot_age_sec
  const stale = age != null && age > data.stale_after_sec
  return (
    <SpatialChart
      selectionScope={frame.ts}
      title="盘口 3D 深度回放"
      description={`横向价位、纵深为时间、柱高为挂单量（手），零量显示薄片。蓝色买盘、琥珀色卖盘。数据来自已保存的滚动快照 · 来源 ${data.source ?? '未记录'} · ${age == null ? '陈旧度未知' : stale ? '读取时已超出新鲜窗口' : '读取时在新鲜窗口内'}。`}
      model={model}
      controls={
        <div className="flex flex-wrap items-end gap-2">
          <label className="min-w-0 flex-1 text-[12px] text-muted-foreground">
            <span>回放时点 · 第 {cursor + 1} / {frames.length} 帧 · {timeLabel(frame.ts)}（北京时间）</span>
            <input className="block h-11 w-full accent-primary" type="range" min={0} max={frames.length - 1} value={cursor}
              aria-label="选择盘口快照" disabled={frames.length < 2} onChange={event => setTimestamp(frames[Number(event.target.value)].ts)} />
          </label>
          {snapshot?.error && <p role="status" className="w-full text-[12px] text-destructive">{snapshot.error} 当前保留上次快照。</p>}
          <Button type="button" variant="outline" className="min-h-11" disabled={loading} onClick={() => setAttempt(value => value + 1)}>{loading ? '读取中…' : '刷新快照'}</Button>
        </div>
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
