import { useEffect, useState, useSyncExternalStore } from 'react'
import { useTabActive } from '@sida/base-ui'

function subscribeVisibility(listener: () => void) {
  document.addEventListener('visibilitychange', listener)
  return () => document.removeEventListener('visibilitychange', listener)
}

export function useVisibleSpatialTab() {
  const tabActive = useTabActive()
  const documentVisible = useSyncExternalStore(subscribeVisibility, () => !document.hidden, () => true)
  return tabActive && documentVisible
}

interface Replay<T> {
  frames: readonly T[]
  cursor: number
  playing: boolean
}

export function useFrameReplay<T>(latest: readonly T[], initialCursor?: number) {
  const visible = useVisibleSpatialTab()
  const [history, setHistory] = useState<Replay<T> | undefined>(() =>
    initialCursor != null && initialCursor >= 0 && initialCursor < latest.length
      ? { frames: latest, cursor: initialCursor, playing: false }
      : undefined)
  const [speed, setSpeed] = useState<1 | 2>(1)
  const frames = history?.frames ?? latest
  const cursor = history?.cursor ?? frames.length - 1
  const playing = history?.playing ?? false

  useEffect(() => {
    if (!visible || !playing) return
    const timer = window.setTimeout(() => {
      setHistory(current => {
        if (!current?.playing) return current
        const next = Math.min(current.cursor + 1, current.frames.length - 1)
        return { ...current, cursor: next, playing: next < current.frames.length - 1 }
      })
    }, 1000 / speed)
    return () => window.clearTimeout(timer)
  }, [cursor, history?.frames, playing, speed, visible])

  return {
    frames, cursor, playing, speed, following: history === undefined,
    setSpeed,
    follow: () => setHistory(undefined),
    seek: (index: number) => setHistory({ frames, cursor: index, playing: false }),
    togglePlay: () => {
      if (frames.length < 2) return
      setHistory({
        frames,
        cursor: !playing && cursor >= frames.length - 1 ? 0 : cursor,
        playing: !playing,
      })
    },
  }
}
