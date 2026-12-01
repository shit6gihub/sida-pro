import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { fetchAPI } from '@sida/api'
import { Button } from '@sida/base-ui/components/ui/button'
import { buildPalette, type BoardSpatialSnapshot } from '@sida/biz-ui/components/dashboard/BoardHeatmap'
import { ANOMALY_LABEL, formatHeatPct, hasUsableVolume, toTreemapCells, type AnomalyKind, type BoardHeatItem, type HeatAreaMetric } from '@sida/biz-ui/lib/board-heatmap'
import { safeMoneyUnsigned } from '@/lib/format'
import { navBackState } from '@/lib/nav-back'
import { legacySymbolTarget } from '@/lib/navigation'
import { boardRotationPath } from '@/lib/board-rotation-replay'
import BoardTerrain, { type BoardFrame } from './BoardTerrain'

interface ReplayItem extends BoardHeatItem {
  events?: { kind: AnomalyKind }[]
}

interface BoardArchiveResponse {
  type: BoardSpatialSnapshot['type']
  trade_date: string | null
  dates: string[]
  source: string
  interval_s: number
  retention_days: number
  next_before: string | null
  layout: BoardHeatItem[]
  frames: { at: string; items: ReplayItem[] }[]
}

export function boardArchivePath(type: string, date: string, metric: string, time: number, id: string, context?: URLSearchParams) {
  const query = new URLSearchParams({ view: 'archive', type, date, metric, at: new Date(time).toISOString(), board: id })
  for (const key of ['workbenchStage', 'workbenchDate']) {
    const value = context?.get(key)
    if (value) query.set(key, value)
  }
  return `/heatmap?${query}`
}

function snapshotFor(data: BoardArchiveResponse, count: number, missingVolume: boolean): BoardSpatialSnapshot {
  return {
    type: data.type, tradeDate: data.trade_date, source: data.source, count, liveCount: 0,
    live: false, asOf: null, updateFailed: false, marketOpen: false, missingVolume,
  }
}

export default function BoardArchive({ mayCreateObservation = false }: { mayCreateObservation?: boolean } = {}) {
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const type = params.get('type') === 'concept' ? 'concept' : 'industry'
  const metric: HeatAreaMetric = params.get('metric') === 'equal' ? 'equal' : 'volume'
  const selectedDate = params.get('date') || ''
  const before = params.get('before')
  const at = params.get('at')
  const selectedBoard = params.get('board') ?? undefined
  const focusAnomaly = params.get('focus') === 'anomaly' && !at
  const query = new URLSearchParams({ type })
  if (selectedDate) {
    query.set('date', selectedDate)
    if (before) query.set('before', before)
    else if (at) query.set('through', at)
  }
  const request = query.toString()
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState<{ key: string; data?: BoardArchiveResponse }>()
  const key = `${request}:${attempt}`
  useEffect(() => {
    let active = true
    fetchAPI<BoardArchiveResponse>(`/boards/replay?${request}`, { cacheMode: 'reload' }).then(
      data => { if (active) setResult({ key, data }) },
      () => { if (active) setResult({ key }) },
    )
    return () => { active = false }
  }, [key, request])
  const data = result?.key === key ? result.data : undefined
  const date = data?.trade_date ?? selectedDate
  const missingVolume = metric === 'volume' && Boolean(data?.layout.length) && !hasUsableVolume(data?.layout ?? [])
  const terrain = useMemo(() => {
    if (!data?.frames.length || missingVolume) return null
    const options = { palette: buildPalette(), areaMetric: metric }
    const frames: BoardFrame[] = data.frames.map(frame => {
      const items = new Map(frame.items.map(item => [item.block_code, item]))
      const cells = toTreemapCells(frame.items, options).map(cell => {
        const kinds = (items.get(cell.blockCode)?.events ?? []).map(e => e.kind).filter(kind => ANOMALY_LABEL[kind])
        return { ...cell, anomaly: kinds.length ? { kinds, label: kinds.map(kind => ANOMALY_LABEL[kind]).join(' · ') } : null }
      })
      return { time: Date.parse(frame.at), cells, snapshot: snapshotFor(data, cells.length, false) }
    })
    return { frames, layout: toTreemapCells(data.layout, options) }
  }, [data, metric, missingVolume])

  const locator = useMemo(() => {
    if (!focusAnomaly || !selectedBoard || !terrain) return undefined
    let fallback: number | undefined
    for (let index = terrain.frames.length - 1; index >= 0; index--) {
      const cell = terrain.frames[index].cells.find(item => item.blockCode === selectedBoard)
      if (!cell) continue
      if (cell.anomaly) return { cursor: index, message: '已定位该板块本页最近的已归档异动。' }
      fallback ??= index
    }
    if (fallback !== undefined) return { cursor: fallback, message: '本页未发现该板块的异动，已定位其最近可用快照。' }
    return { cursor: undefined, message: '该板块在此页没有已归档快照，可调整日期或查看全局回放。' }
  }, [focusAnomaly, selectedBoard, terrain])

  const change = (patch: Record<string, string | null>, resetPage = true) => {
    const next = new URLSearchParams(params)
    if (resetPage) ['before', 'at'].forEach(name => next.delete(name))
    if (resetPage && (!focusAnomaly || patch.type)) next.delete('board')
    if (patch.type) next.delete('focus')
    Object.entries(patch).forEach(([name, value]) => value ? next.set(name, value) : next.delete(name))
    setParams(next, { replace: true })
  }
  const returnState = (id: string, time: number) => navBackState(boardArchivePath(type, date, metric, time, id, params), '板块历史回放')
  const inputClass = 'mt-1 block min-h-11 w-full rounded-md border border-input bg-card px-2 text-[14px] text-foreground'
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-3 rounded-lg bg-s2 p-3">
        <label className="min-w-32 text-[12px] text-muted-foreground">交易日
          <select value={date} className={inputClass} onChange={event => change({ date: event.target.value })}>
            {!date && <option value="">最近有记录的交易日</option>}
            {date && !data?.dates.includes(date) && <option value={date}>{date}</option>}
            {data?.dates.map(day => <option key={day} value={day}>{day}</option>)}
          </select>
        </label>
        <label className="min-w-24 text-[12px] text-muted-foreground">板块分类
          <select value={type} className={inputClass} onChange={event => change({ type: event.target.value, date: selectedDate })}>
            <option value="industry">行业</option><option value="concept">概念</option>
          </select>
        </label>
        <label className="min-w-24 text-[12px] text-muted-foreground">面积
          <select value={metric} className={inputClass} onChange={event => change({ metric: event.target.value }, false)}>
            <option value="volume">成交额</option><option value="equal">等权</option>
          </select>
        </label>
        {data?.next_before && <Button type="button" variant="outline" className="min-h-11"
          onClick={() => change({ date, before: data.next_before })}>更早快照</Button>}
        {(before || at) && <Button type="button" variant="outline" className="min-h-11"
          onClick={() => change({ date })}>返回最新一页</Button>}
        {focusAnomaly && <Button type="button" variant="outline" className="min-h-11"
          onClick={() => change({ board: null, focus: null }, false)}>查看全局回放</Button>}
      </div>
      {data && at && data.frames.length > 0 && Date.parse(data.frames[data.frames.length - 1].at) !== Date.parse(at)
        && <p role="status" className="text-[12px] text-muted-foreground">所选时刻的快照不可用，已打开此前最近的一帧。</p>}
      {locator && <p role="status" className="rounded-lg bg-s2 px-3 py-2 text-[12px] text-muted-foreground">
        {locator.message}
      </p>}
      {data && <p className="text-[12px] text-muted-foreground">通达信后台采样，来源不可用时保留原有记录。最多可查询最近 {data.retention_days} 个有采样的交易日。</p>}
      {result?.key !== key ? <p role="status" className="text-[14px] text-muted-foreground">正在读取历史快照…</p>
        : !data ? (
          <div className="space-y-2"><p role="status" className="text-[14px] text-muted-foreground">历史快照读取失败。</p>
            <Button type="button" variant="outline" className="min-h-11" onClick={() => setAttempt(value => value + 1)}>重试</Button></div>
        ) : missingVolume ? <p role="status" className="text-[14px] text-muted-foreground">布局基准帧缺少成交额。切换到等权可查看涨跌地形。</p>
          : !terrain ? <p role="status" className="text-[14px] text-muted-foreground">该范围暂无已采样的历史快照。</p> : (
            <BoardTerrain key={`${request}:${metric}:${selectedBoard ?? ''}`} cells={[]} metric={metric}
              snapshot={snapshotFor(data, 0, false)}
              archive={{ ...terrain, initialBoard: locator && locator.cursor === undefined ? undefined : selectedBoard,
                initialCursor: locator?.cursor, intervalSeconds: data.interval_s }}
              onOpen={(id, time) => {
                if (time === undefined) return
                const target = legacySymbolTarget(id, 'board', '')
                const separator = target.includes('?') ? '&' : '?'
                navigate(`${target}${separator}${new URLSearchParams({ archiveAt: new Date(time).toISOString() })}`, { state: returnState(id, time) })
              }}
              renderArchiveActions={(id, time, cell) => {
                const { name, changePct, volume } = cell
                const evidence = `快照涨跌幅 ${formatHeatPct(changePct)}，成交额 ${volume == null ? '无数据' : `${safeMoneyUnsigned(volume)}元`}。`
                const anchor = new Date(time).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })
                return (
                  <div className="flex flex-wrap gap-2">
                    <Button type="button" variant="outline" className="min-h-11" onClick={() => navigate(
                      `/replay-tree?${new URLSearchParams({ date, board: name, archiveAt: new Date(time).toISOString() })}`, { state: returnState(id, time) },
                    )}>同日晋级树</Button>
                    <Button type="button" variant="outline" className="min-h-11" onClick={() => navigate(
                      `/ai-copilot?${new URLSearchParams({ date, archive: '1', q: `复盘 ${date} ${name}（${id}），以北京时间 ${anchor} 的通达信板块快照为研究锚点。${evidence}请列出证据及其实际时间，明确哪些数据只反映日终或当前状态。` })}`,
                      { state: returnState(id, time) },
                    )}>带入参谋</Button>
                    <Button asChild variant="outline" className="min-h-11">
                      <Link to={boardRotationPath(type, date, id)}>查看板块轮动</Link>
                    </Button>
                    {mayCreateObservation && <Button asChild variant="outline" className="min-h-11">
                      <Link to={`/decision-ledger?${new URLSearchParams({ boardType: type, board: id, at: new Date(time).toISOString() })}`}>添加次日验证</Link>
                    </Button>}
                  </div>
                )
              }} />
          )}
    </div>
  )
}
