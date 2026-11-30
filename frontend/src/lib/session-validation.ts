import { fetchAPI } from '@sida/api'
import { safeFixed } from '@/lib/format'

export interface ObservationAnchor {
  board_type: 'industry' | 'concept'
  block_code: string
  snapshot_at: string
}

export interface ObservationRecord extends ObservationAnchor {
  id: string
  name: string
  trade_date: string
  snapshot_pct: number | null
  snapshot_amount: number | null
  operator: 'gte' | 'lte'
  threshold: number
  symbol: string | null
  note: string
  created_at: string
}

type ObservationInput = ObservationAnchor & Pick<ObservationRecord, 'id' | 'operator' | 'threshold' | 'symbol' | 'note'>
type Rank = { rank: number; coverage: number; change_pct: number; ts: string }
type Theme = { score: number | null; limit_up_count: number | null }

export interface ObservationDetail {
  record: ObservationRecord
  outcome: {
    target_date: string
    retrospective: boolean
    status: 'pending' | 'missing' | 'met' | 'unmet'
    anchor_rank: Rank | null
    target_rank: Rank | null
    theme_anchor: Theme | null
    theme_target: Theme | null
    lhb: { status: 'missing' | 'conflicting' | 'available'; return_pct: number | null } | null
  }
}

export interface HistoricalMatches {
  start_date: string
  end_date: string
  reference: (number | null)[]
  covered_days: number
  samples: { match_date: string; outcome_date: string; return_pct: number }[]
  distribution: { up: number; flat: number; down: number; min: number; median: number; max: number } | null
}

const path = '/decisions/research-observations'
const reload = { cacheMode: 'reload' } as const
export const observationApi = {
  list: (offset: number) => fetchAPI<{ items: ObservationRecord[]; has_more: boolean }>(`${path}?offset=${offset}`, reload),
  create: (input: ObservationInput) => fetchAPI<ObservationRecord>(path, { method: 'POST', body: JSON.stringify(input) }),
  detail: (id: string) => fetchAPI<ObservationDetail>(`${path}/${encodeURIComponent(id)}`, reload),
  history: (id: string) => fetchAPI<HistoricalMatches>(`${path}/${encodeURIComponent(id)}/history`, reload),
}

export function observationDraft(params: URLSearchParams) {
  const board_type = params.get('boardType')
  const block_code = params.get('board')
  const snapshot_at = params.get('at')
  if ((board_type !== 'industry' && board_type !== 'concept') || !block_code || !snapshot_at || !Number.isFinite(Date.parse(snapshot_at))) return null
  return { board_type, block_code, snapshot_at } satisfies ObservationAnchor
}

const beijing = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
})
const tradeDay = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' })
export const beijingTime = (at: string) => beijing.format(new Date(at))
export function observationSnapshotLink(anchor: ObservationAnchor) {
  return `/heatmap?${new URLSearchParams({
    view: 'archive', type: anchor.board_type, date: tradeDay.format(new Date(anchor.snapshot_at)),
    metric: 'equal', at: anchor.snapshot_at, board: anchor.block_code,
  })}`
}
export const changeText = (value: number | null) => value == null ? '—' : `${value > 0 ? '+' : ''}${safeFixed(value, 2)}%`
export const conditionText = (operator: ObservationRecord['operator'], threshold: number) =>
  `次日板块涨跌幅 ${operator === 'gte' ? '≥' : '≤'} ${changeText(threshold)}`
