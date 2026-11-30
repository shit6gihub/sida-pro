import { fetchAPI } from '@sida/api'

export type RotationType = 'industry' | 'concept'

export interface RotationSample {
  code: string
  rank: number
  position: number
  change_pct: number
  at: string
  archive_available: boolean
}

export interface RotationFrame {
  date: string
  coverage: number
  up: number
  down: number
  boards: RotationSample[]
}

export interface RotationReplay {
  board_type: RotationType
  source: 'tdx_tq'
  top: number
  latest_completed_date: string
  frames: RotationFrame[]
  boards: { code: string; name: string }[]
}

export function boardRotationPath(type: RotationType, end?: string, board?: string) {
  const params = new URLSearchParams({ view: 'rotation', type })
  if (end) params.set('end', end)
  if (board) params.set('board', board)
  return `/heatmap?${params}`
}

export function loadRotation(type: RotationType, days: number, end: string, board: string) {
  const params = new URLSearchParams({ type, days: String(days) })
  if (end) params.set('end', end)
  if (/^[A-Za-z0-9_.-]{1,32}$/.test(board)) params.set('board', board)
  return fetchAPI<RotationReplay>(`/boards/rotation-replay?${params}`, { cacheMode: 'reload' })
}

export function rankChange(current?: RotationSample, previous?: RotationSample) {
  if (!current || !previous) return '无连续对照'
  const positions = previous.rank - current.rank
  return positions > 0 ? `上升 ${positions} 位` : positions < 0 ? `下降 ${-positions} 位` : '名次持平'
}
