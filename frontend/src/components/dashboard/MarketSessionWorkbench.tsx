import { useId } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { ArrowUpRight } from 'lucide-react'
import type { DashboardWorkbenchClock, MarketWorkbenchPhase } from '@sida/api'
import { Button } from '@sida/base-ui/components/ui/button'
import { StatusChip } from '@sida/base-ui/components/ui/status-chip'
import PageTabs from '@/components/PageTabs'
import {
  WORKBENCH_PHASES, isoTradeDate, parseWorkbenchPhase, workbenchLink, workbenchResearchDate,
} from '@/lib/session-workbench'

function stageLinks(phase: MarketWorkbenchPhase, date?: string, completed?: string, canValidate = false) {
  const research = date ? `${date} 交易日` : '所选交易日'
  const history = { name: '板块历史盘面', hint: '按采样时刻回看地形和异动', perm: 'view_heatmap',
    href: workbenchLink('/heatmap', phase, completed, { view: 'archive', ...(completed ? { date: completed } : {}) }) }
  const rotation = { name: '板块轮动回放', hint: '比较多日收盘样本的排名变化', perm: 'view_heatmap',
    href: workbenchLink('/heatmap', phase, completed, { view: 'rotation', ...(completed ? { end: completed } : {}) }) }
  const ladder = { name: '连板晋级树', hint: '查看交易日日终梯队', perm: 'view_quotes',
    href: workbenchLink('/replay-tree', phase, completed, completed ? { date: completed } : undefined) }
  const auction = { name: '集合竞价', hint: '查看金额、量比和撤单结构', perm: 'view_opportunities',
    href: workbenchLink('/auction', phase, date) }
  const reports = { name: '分析记录', hint: '回看已有的盘前或盘后分析', perm: 'view_quotes',
    href: workbenchLink('/reports', phase, date, { tab: 'history' }) }
  const terrain = { name: '板块 3D 地形', hint: '观察当前板块涨跌和异动关键帧', perm: 'view_heatmap',
    href: workbenchLink('/heatmap', phase, date, { view: 'terrain' }) }
  const watch = { name: '大盘观察', hint: '查看主要指数与资金结构', perm: 'view_quotes',
    href: workbenchLink('/market-watch', phase, date, { view: 'index' }) }
  const brief: Record<MarketWorkbenchPhase, string> = {
    premarket: `请为 ${research} 整理盘前观察，区分上个交易日证据和今天待验证条件。`,
    auction: `请梳理 ${research} 的竞价异动，列出数据时点、样本范围和待开盘验证的现象。`,
    intraday: `请观察 ${research} 的盘面变化，标明实际取数时刻和需要盘后复核的线索。`,
    after_hours: `请复盘 ${research} 的市场宽度、板块异动和连板梯队，列出证据与下一交易日可验证的观察条件。`,
  }
  const assistant = { name: phase === 'after_hours' ? '带入参谋复盘' : '带入数智参谋', hint: '预填问题，确认后发送', perm: 'view_quotes',
    href: workbenchLink('/ai-copilot', phase, date, { q: brief[phase], ...(date ? { date } : {}) }) }

  switch (phase) {
    case 'premarket': return [reports, history, assistant]
    case 'auction': return [auction, ladder, assistant]
    case 'intraday': return [terrain, watch, assistant]
    case 'after_hours': return [history, rotation, ladder, ...(canValidate ? [{ name: '次日验证', hint: '对照已记录的观察条件', perm: 'view_heatmap', href: workbenchLink('/decision-ledger', phase, date) }] : []), assistant]
  }
}

export default function MarketSessionWorkbench({ clock, stale = false, myPerms }: {
  clock?: DashboardWorkbenchClock | null
  stale?: boolean
  myPerms?: Set<string> | null
}) {
  const [params, setParams] = useSearchParams()
  const titleId = useId()
  const panelId = useId()
  const manual = parseWorkbenchPhase(params.get('stage'))
  const current = parseWorkbenchPhase(clock?.phase)
  const phase = manual ?? current ?? 'premarket'
  const active = WORKBENCH_PHASES.find(item => item.key === phase)!
  const date = workbenchResearchDate(phase, clock ?? undefined)
  const completed = isoTradeDate(clock?.latest_completed_date)
  const clockTime = clock?.observed_at?.match(/T(\d{2}:\d{2})/)?.[1]
  const links = stageLinks(phase, date, completed, myPerms?.has('view_quotes')).filter(link => myPerms?.has(link.perm))

  const change = (next?: string) => setParams(existing => {
    const updated = new URLSearchParams(existing)
    if (next) updated.set('stage', next)
    else updated.delete('stage')
    return updated
  }, { replace: true })

  return (
    <section aria-labelledby={titleId} className="card-surface mb-4 space-y-3 rounded-xl bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 id={titleId} className="text-[16px] font-semibold text-foreground">分时段工作台</h2>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-[12px] text-muted-foreground">
            <StatusChip tone={stale || !current ? 'warning' : 'info'}>
              {current ? `${stale ? '上次确认 · ' : ''}${clock?.phase_text}` : 'A 股时段尚未确认'}
            </StatusChip>
            {clockTime && <span>北京时间 {clockTime}</span>}
          </div>
        </div>
        {manual && <Button type="button" variant="outline" className="min-h-11" onClick={() => change()}>跟随当前时段</Button>}
      </div>
      <PageTabs className="[&>button]:min-h-11" tabs={WORKBENCH_PHASES.map(({ key, label }) => ({ key, label }))}
        value={phase} onChange={change} idPrefix={titleId} panelId={panelId} />
      <div role="tabpanel" id={panelId} aria-labelledby={`${titleId}-${phase}`} className="space-y-2">
        <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-[12px] text-muted-foreground">
          <span>{active.description}</span>
          <span className="tabular-nums">{date ? `研究交易日 ${date}` : '交易日待确认'}</span>
          {manual && <span>手动查看</span>}
        </p>
        {links.length > 0 ? (
          <ul className="grid gap-1 sm:grid-cols-[repeat(auto-fit,minmax(180px,1fr))]">
            {links.map(link => (
              <li key={link.name} className="min-w-0">
                <Link to={link.href} className="flex min-h-11 items-center justify-between gap-2 rounded-lg bg-s2 px-3 py-2 hover:bg-s3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  <span className="min-w-0">
                    <span className="block text-[14px] font-medium text-foreground">{link.name}</span>
                    <span className="block text-[12px] text-muted-foreground">{link.hint}</span>
                  </span>
                  <ArrowUpRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                </Link>
              </li>
            ))}
          </ul>
        ) : <p role="status" className="text-[12px] text-muted-foreground">{myPerms ? '该时段暂无可访问入口。' : '正在确认入口权限…'}</p>}
      </div>
    </section>
  )
}
