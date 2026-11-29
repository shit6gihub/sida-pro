import { useEffect, useId, useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { Button } from '@sida/base-ui/components/ui/button'
import { Input } from '@sida/base-ui/components/ui/input'
import { StatusChip } from '@sida/base-ui/components/ui/status-chip'
import { boardRotationPath } from '@/lib/board-rotation-replay'
import { safeFixed, safeMoneyUnsigned } from '@/lib/format'
import {
  beijingTime, changeText, conditionText, observationApi, observationDraft, observationSnapshotLink,
  type HistoricalMatches, type ObservationAnchor, type ObservationDetail, type ObservationRecord,
} from '@/lib/session-validation'

const PAGE_SIZE = 20
const statuses = { pending: '等待次日收盘', missing: '次日收盘样本缺失', met: '条件达成', unmet: '条件未达成' } as const

function ObservationForm({ anchor, onSaved }: { anchor: ObservationAnchor; onSaved: (id: string) => void }) {
  const [id] = useState(() => crypto.randomUUID())
  const [operator, setOperator] = useState<ObservationRecord['operator']>('gte')
  const [threshold, setThreshold] = useState('0')
  const [symbol, setSymbol] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy || !threshold.trim()) return
    setBusy(true)
    setFailed(false)
    try {
      const item = await observationApi.create({ ...anchor, id, operator, threshold: Number(threshold), symbol: symbol.trim() || null, note })
      onSaved(item.id)
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="space-y-3 rounded-lg bg-s2 p-3" onSubmit={submit}>
      <p className="text-[14px] font-medium">添加验证条件</p>
      <p className="text-[12px] text-muted-foreground">
        {anchor.block_code} · 北京时间 {beijingTime(anchor.snapshot_at)} · 通达信采样
      </p>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="space-y-1 text-[12px] text-muted-foreground">
          条件
          <select className="block min-h-11 w-full rounded-md border border-input bg-card px-3 text-[14px] text-foreground"
            value={operator} onChange={event => setOperator(event.target.value === 'lte' ? 'lte' : 'gte')}>
            <option value="gte">次日涨跌幅 ≥</option><option value="lte">次日涨跌幅 ≤</option>
          </select>
        </label>
        <label className="space-y-1 text-[12px] text-muted-foreground">
          阈值（%）
          <Input type="number" className="min-h-11" min={-100} max={100} step="0.01" required value={threshold}
            onChange={event => setThreshold(event.target.value)} />
        </label>
        <label className="space-y-1 text-[12px] text-muted-foreground">
          龙虎榜个股代码（选填）
          <Input className="min-h-11" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} value={symbol}
            onChange={event => setSymbol(event.target.value)} />
        </label>
      </div>
      <label className="block space-y-1 text-[12px] text-muted-foreground">
        观察依据（选填）
        <textarea className="min-h-16 w-full rounded-md border border-input bg-card p-2 text-[14px] text-foreground"
          maxLength={400} value={note} onChange={event => setNote(event.target.value)} />
      </label>
      {failed && <p role="alert" className="text-[14px] text-muted-foreground">保存失败。可重试，或返回历史盘面重新选择仍可用的快照。</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" className="min-h-11" disabled={busy}>{busy ? '正在保存…' : '保存观察'}</Button>
        <Button asChild variant="ghost" className="min-h-11"><Link to={observationSnapshotLink(anchor)}>返回历史快照</Link></Button>
      </div>
    </form>
  )
}

function HistoryMatches({ id }: { id: string }) {
  const [history, setHistory] = useState<HistoricalMatches>()
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)

  const run = async () => {
    setBusy(true)
    setFailed(false)
    try { setHistory(await observationApi.history(id)) }
    catch { setFailed(true) }
    finally { setBusy(false) }
  }

  const d = history?.distribution
  return (
    <div className="space-y-2">
      <Button type="button" variant="outline" className="min-h-11" disabled={busy} onClick={() => void run()}>
        {busy ? '匹配中…' : history ? '重新匹配' : '匹配历史形态'}
      </Button>
      {failed && <p role="alert" className="text-[14px] text-muted-foreground">匹配失败，请重试。</p>}
      {history && (
        <div className="space-y-2 text-[12px] text-muted-foreground">
          <p>{history.start_date} 至 {history.end_date} · 有效收盘窗口样本 {history.covered_days} 个交易日</p>
          <p>匹配观察日前三个连续交易日的涨跌方向。样本及其结果须早于参考序列，缺日时跳过。参考序列 {history.reference.map(changeText).join(' / ')}</p>
          {d ? <>
            <p>匹配 {history.samples.length} 组 · 次日上涨 {d.up}／平盘 {d.flat}／下跌 {d.down} · 最低 {changeText(d.min)}／中位 {changeText(d.median)}／最高 {changeText(d.max)}</p>
            <details>
              <summary className="min-h-11 cursor-pointer content-center text-[14px] text-foreground">查看匹配样本</summary>
              <ul className="space-y-1">{history.samples.map(s => <li key={s.match_date} className="tabular-nums">{s.match_date} → {s.outcome_date} {changeText(s.return_pct)}</li>)}</ul>
            </details>
          </> : <p>{history.reference.some(value => value === null) ? '参考序列缺少连续交易日样本。' : '在当前覆盖期内找不到满足条件的样本。'}</p>}
        </div>
      )}
    </div>
  )
}

function ObservationResult({ detail }: { detail: ObservationDetail }) {
  const { record, outcome } = detail
  const { target_rank: rank, anchor_rank: start, theme_anchor: t0, theme_target: t1, lhb } = outcome
  return (
    <div className="min-w-0 space-y-3 rounded-lg bg-s2 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-[16px] font-semibold">{record.name}</h3>
        <StatusChip tone={outcome.status === 'met' ? 'success' : outcome.status === 'missing' ? 'warning' : 'neutral'}>
          {statuses[outcome.status]}
        </StatusChip>
        {outcome.retrospective && <StatusChip>事后补记</StatusChip>}
      </div>
      <p className="text-[14px]">{conditionText(record.operator, record.threshold)} · <span className="whitespace-nowrap">验证日 {outcome.target_date}</span></p>
      <p className="text-[12px] text-muted-foreground">记录于北京时间 {beijingTime(record.created_at)}</p>
      {record.note && <p className="whitespace-pre-wrap break-words text-[14px] text-muted-foreground">{record.note}</p>}
      <dl className="grid gap-3 text-[14px] sm:grid-cols-2">
        <div><dt className="text-[12px] text-muted-foreground">原始快照 · 通达信</dt>
          <dd>{beijingTime(record.snapshot_at)} · {changeText(record.snapshot_pct)}</dd>
          {record.snapshot_amount !== null && <dd>成交额 {safeMoneyUnsigned(record.snapshot_amount)}元</dd>}
        </div>
        <div><dt className="text-[12px] text-muted-foreground">验证结果 · 通达信收盘窗口采样</dt>
          {rank ? <dd>{changeText(rank.change_pct)} · {beijingTime(rank.ts)}</dd> : <dd>{statuses[outcome.status]}</dd>}
        </div>
        <div><dt className="text-[12px] text-muted-foreground">板块轮动 · 同分类有效样本排名</dt>
          <dd>{start ? `${start.rank}/${start.coverage}` : '—'} → {rank ? `${rank.rank}/${rank.coverage}` : '—'}</dd>
        </div>
        <div><dt className="text-[12px] text-muted-foreground">题材延续 · 收盘定型</dt>
          <dd>{t0 || t1 ? `情绪分 ${safeFixed(t0?.score, 1, '—')} → ${safeFixed(t1?.score, 1, '—')} · 涨停数 ${t0?.limit_up_count ?? '—'} → ${t1?.limit_up_count ?? '—'}` : '该板块暂无对齐的定型记录'}</dd>
        </div>
        {record.symbol && <div><dt className="text-[12px] text-muted-foreground">龙虎榜次日表现 · 东财机构买卖统计</dt>
          <dd>{record.symbol} · {lhb?.status === 'available' ? changeText(lhb.return_pct) : lhb?.status === 'conflicting' ? '来源值不一致' : lhb ? '暂无已记录的次日表现' : '等待次日收盘'}</dd>
        </div>}
      </dl>
      <p className="text-[12px] text-muted-foreground">收盘窗口为北京时间 15:00–15:05。各板块取窗口内最后一个有效样本，参与排名的板块数见分母。</p>
      <div className="flex flex-wrap gap-2">
        <Button asChild variant="ghost" className="min-h-11"><Link to={observationSnapshotLink(record)}>打开原始快照</Link></Button>
        <Button asChild variant="ghost" className="min-h-11">
          <Link to={boardRotationPath(record.board_type, outcome.status === 'pending' ? record.trade_date : outcome.target_date, record.block_code)}>查看板块轮动</Link>
        </Button>
      </div>
      <HistoryMatches key={record.id} id={record.id} />
    </div>
  )
}

export default function SessionValidationSection() {
  const titleId = useId()
  const [params, setParams] = useSearchParams()
  const draft = observationDraft(params)
  const selectedId = params.get('observation') ?? ''
  const [offset, setOffset] = useState(0)
  const [attempt, setAttempt] = useState(0)
  const [list, setList] = useState<{ key: string; data?: { items: ObservationRecord[]; has_more: boolean } }>()
  const [detail, setDetail] = useState<{ key: string; data?: ObservationDetail }>()
  const listKey = `${offset}:${attempt}`
  const detailKey = `${selectedId}:${attempt}`

  useEffect(() => {
    let active = true
    observationApi.list(offset).then(
      data => { if (active) setList({ key: listKey, data }) },
      () => { if (active) setList({ key: listKey }) },
    )
    return () => { active = false }
  }, [listKey, offset])

  useEffect(() => {
    if (!selectedId) return
    let active = true
    observationApi.detail(selectedId).then(
      data => { if (active) setDetail({ key: detailKey, data }) },
      () => { if (active) setDetail({ key: detailKey }) },
    )
    return () => { active = false }
  }, [detailKey, selectedId])

  const refresh = () => setAttempt(value => value + 1)
  const select = (id: string) => setParams(current => {
    const next = new URLSearchParams(current)
    for (const key of ['boardType', 'board', 'at']) next.delete(key)
    next.set('observation', id)
    return next
  }, { replace: true })

  return (
    <section aria-labelledby={titleId} className="card-surface space-y-3 rounded-xl bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div><h2 id={titleId} className="text-[16px] font-semibold">次日验证</h2>
          <p className="text-[12px] text-muted-foreground">从历史盘面记录观察条件，次日收盘后对照结果。</p></div>
        <Button type="button" variant="outline" className="min-h-11" onClick={refresh}>刷新验证</Button>
      </div>
      {draft && <ObservationForm key={JSON.stringify(draft)} anchor={draft} onSaved={id => { setOffset(0); refresh(); select(id) }} />}
      {list?.key !== listKey ? <p role="status" className="text-[14px] text-muted-foreground">正在读取观察记录…</p>
        : !list.data ? <p role="alert" className="text-[14px] text-muted-foreground">观察记录读取失败，可刷新重试。</p>
          : list.data.items.length === 0 ? <p className="text-[14px] text-muted-foreground">
            暂无观察记录。<Link className="underline underline-offset-4" to="/heatmap?view=archive">从板块历史盘面建档</Link>
          </p> : <>
            <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
              {list.data.items.map(item => <li key={item.id} className="min-w-0">
                <Button type="button" variant={item.id === selectedId ? 'secondary' : 'outline'} aria-pressed={item.id === selectedId}
                  className="min-h-11 h-auto w-full justify-start break-words whitespace-normal text-left"
                  onClick={() => select(item.id)}>{item.name} · {item.trade_date} · {conditionText(item.operator, item.threshold)}</Button>
              </li>)}
            </ul>
            {(offset > 0 || list.data.has_more) && <div className="flex gap-2">
              <Button type="button" variant="outline" className="min-h-11" disabled={offset === 0} onClick={() => setOffset(value => value - PAGE_SIZE)}>上一页</Button>
              <Button type="button" variant="outline" className="min-h-11" disabled={!list.data.has_more} onClick={() => setOffset(value => value + PAGE_SIZE)}>下一页</Button>
            </div>}
          </>}
      {selectedId && !draft && (detail?.key !== detailKey ? <p role="status" className="text-[14px] text-muted-foreground">正在读取验证结果…</p>
        : detail.data ? <ObservationResult key={selectedId} detail={detail.data} />
          : <p role="alert" className="text-[14px] text-muted-foreground">记录不可用，可刷新或选择其他观察。</p>)}
    </section>
  )
}
