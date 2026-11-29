import type { DashboardWorkbenchClock, MarketWorkbenchPhase } from '@sida/api'

export const WORKBENCH_PHASES: readonly { key: MarketWorkbenchPhase; label: string; description: string }[] = [
  { key: 'premarket', label: '盘前', description: '回顾上一交易日，梳理分析记录和待观察线索。' },
  { key: 'auction', label: '竞价', description: '先看竞价异常，再和上一交易日的晋级结构对照。' },
  { key: 'intraday', label: '盘中', description: '观察市场宽度与板块异动，保留值得盘后复核的时点。' },
  { key: 'after_hours', label: '盘后', description: '对照盘面、连板梯队和原始数据，整理复盘。' },
]

export const isoTradeDate = (value: string | null | undefined) => value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : undefined

export function parseWorkbenchPhase(value: string | null | undefined) {
  return WORKBENCH_PHASES.find(phase => phase.key === value)?.key
}

export function workbenchHome(phase: MarketWorkbenchPhase) {
  return `/?stage=${phase}`
}

export function workbenchResearchDate(phase: MarketWorkbenchPhase, clock?: DashboardWorkbenchClock) {
  return isoTradeDate(phase === 'after_hours' ? clock?.latest_completed_date : clock?.trade_date)
}

export function workbenchLink(
  path: string, phase: MarketWorkbenchPhase, date?: string, query?: Record<string, string>,
) {
  const params = new URLSearchParams({ ...query, workbenchStage: phase })
  if (date) params.set('workbenchDate', date)
  return `${path}?${params}`
}
