import { useId, type ReactNode } from 'react'
import { Button } from '@sida/base-ui/components/ui/button'
import { StatusChip } from '@sida/base-ui/components/ui/status-chip'
import type { useFrameReplay } from './use-frame-replay'

type ReplayControls = Omit<ReturnType<typeof useFrameReplay<unknown>>, 'frames'>

export default function FrameReplayControls({
  replay, count, frameTime, followStatus, followTone = 'neutral', currentIsFrame = true, archived = false, children,
}: {
  replay: ReplayControls
  count: number
  frameTime: string
  followStatus: string
  followTone?: 'neutral' | 'success' | 'warning'
  currentIsFrame?: boolean
  archived?: boolean
  children?: ReactNode
}) {
  const timeline = useId()
  const hasFrame = replay.cursor >= 0
  const showFrame = hasFrame && currentIsFrame
  return (
    <div className="space-y-2 rounded-lg bg-s2 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <StatusChip tone={replay.following ? followTone : 'info'}>
          {replay.following ? followStatus : replay.playing ? '正在回放' : '回放已暂停'}
        </StatusChip>
        {archived && !replay.following ? (
          <Button type="button" variant="outline" className="min-h-11" onClick={replay.follow}>本页末帧</Button>
        ) : !archived && (replay.following ? (
          <Button type="button" variant="outline" className="min-h-11" disabled={!showFrame}
            onClick={() => replay.seek(replay.cursor)}>暂停跟随</Button>
        ) : (
          <Button type="button" variant="outline" className="min-h-11" onClick={replay.follow}>跟随最新</Button>
        ))}
        <Button type="button" variant="outline" className="min-h-11" disabled={count < 2} onClick={replay.togglePlay}>
          {replay.playing ? '暂停回放' : '播放回放'}
        </Button>
        <Button type="button" variant="ghost" className="min-h-11" disabled={count < 2}
          aria-label={`回放速度 ${replay.speed} 倍，点击切换`} onClick={() => replay.setSpeed(replay.speed === 1 ? 2 : 1)}>
          {replay.speed}×
        </Button>
        {children}
      </div>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-[12px] text-muted-foreground">
        <label htmlFor={timeline}>快照时间轴</label>
        <span className="tabular-nums">
          {showFrame ? `第 ${replay.cursor + 1} / ${count} 帧 · ${frameTime}` : frameTime}
        </span>
      </div>
      <input id={timeline} type="range" className="block h-11 w-full accent-primary"
        min={0} max={Math.max(0, count - 1)} value={Math.max(0, replay.cursor)} disabled={count < 2}
        aria-valuetext={showFrame ? `第 ${replay.cursor + 1} 帧，${frameTime}` : undefined}
        onChange={event => replay.seek(Number(event.target.value))} />
    </div>
  )
}
