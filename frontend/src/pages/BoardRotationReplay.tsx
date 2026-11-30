import { useEffect, useId, useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { Button } from '@sida/base-ui/components/ui/button'
import { Input } from '@sida/base-ui/components/ui/input'
import { StatusChip } from '@sida/base-ui/components/ui/status-chip'
import FrameReplayControls from '@/components/spatial/FrameReplayControls'
import { useFrameReplay } from '@/components/spatial/use-frame-replay'
import { loadRotation, rankChange, type RotationReplay, type RotationType } from '@/lib/board-rotation-replay'
import { beijingTime, changeText } from '@/lib/session-validation'
import { boardArchivePath } from './BoardArchive'

const spans = [5, 10, 20]
const datePattern = /^\d{4}-\d{2}-\d{2}$/
const selectClass = 'block min-h-11 w-full rounded-md border border-input bg-card px-2 text-[14px] text-foreground'
const changeClass = (value: number) => value > 0 ? 'text-stock-up' : value < 0 ? 'text-stock-down' : 'text-muted-foreground'

function RotationFrames({ data, code, selectBoard }: {
  data: RotationReplay
  code: string
  selectBoard: (code: string) => void
}) {
  const id = useId()
  const [context] = useSearchParams()
  const replay = useFrameReplay(data.frames)
  const frame = replay.frames[replay.cursor]
  const previous = replay.frames[replay.cursor - 1]
  const leaders = frame.boards.filter(board => board.position <= data.top)
  const current = frame.boards.find(board => board.code === code)
  const prior = previous?.boards.find(board => board.code === code)
  const names = new Map(data.boards.map(board => [board.code, board.name]))
  const covered = data.frames.filter(day => day.coverage > 0).length
  const barMaximum = Math.max(1, ...data.frames.flatMap(day => day.boards
    .filter(board => board.position <= data.top).map(board => Math.abs(board.change_pct))))
  const coverageText = frame.coverage ? `覆盖 ${frame.coverage} 个板块` : '当日未采到收盘窗口数据'

  return (
    <section aria-labelledby={id} className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id={id} className="text-[16px] font-semibold">收盘窗口排名</h2>
        <span className="text-[12px] text-muted-foreground">通达信 · {covered}/{data.frames.length} 个交易日有样本</span>
      </div>
      <FrameReplayControls replay={replay} count={data.frames.length}
        frameTime={`${frame.date} · ${coverageText}`} followStatus="区间末日" followTone={frame.coverage ? 'neutral' : 'warning'} archived />
      <div className="grid gap-3 xl:grid-cols-[minmax(0,0.85fr)_minmax(0,1fr)]">
        <div className="min-w-0 self-start space-y-2 rounded-lg bg-s2 p-3">
          <h3 className="text-[14px] font-semibold">跟踪板块</h3>
          {data.boards.length > 0 && <label className="block text-[12px] text-muted-foreground">
            选择跟踪板块
            <select className={selectClass} value={code} onChange={event => selectBoard(event.target.value)}>
              {code && !names.has(code) && <option value={code}>{code} · 区间无样本</option>}
              {data.boards.map(board => <option key={board.code} value={board.code}>{board.name}</option>)}
            </select>
          </label>}
          {code ? <>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[14px] font-medium">{names.get(code) ?? code}</span>
              <StatusChip tone={current ? 'info' : 'neutral'}>{current ? `第 ${current.rank} 名 / ${frame.coverage}` : '当日缺样本'}</StatusChip>
              {current && <span className={`text-[14px] tabular-nums ${changeClass(current.change_pct)}`}>{changeText(current.change_pct)}</span>}
            </div>
            <p className="text-[12px] text-muted-foreground">
              较前一交易日 {rankChange(current, prior)}{current ? ` · 样本时间 ${beijingTime(current.at)}` : ''}
            </p>
            <ul className="grid grid-cols-5 gap-1 sm:grid-cols-10 xl:grid-cols-5">
              {data.frames.map((day, index) => {
                const sample = day.boards.find(board => board.code === code)
                const rank = sample ? `${sample.rank}/${day.coverage}` : '—'
                return <li key={day.date} className="min-w-0">
                  <button type="button" className={`min-h-11 w-full rounded-md px-1 py-1.5 text-[12px] tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${index === replay.cursor ? 'bg-s3 font-medium text-foreground' : 'bg-card text-muted-foreground hover:bg-s3'}`}
                    aria-current={index === replay.cursor ? 'date' : undefined}
                    aria-label={`${day.date} ${sample ? `第 ${sample.rank} 名，共 ${day.coverage} 个板块` : '缺样本'}`}
                    onClick={() => replay.seek(index)}>
                    <span className="block">{day.date.slice(5)}</span><span>{rank}</span>
                  </button>
                </li>
              })}
            </ul>
            {current?.archive_available && <Button asChild variant="ghost" className="min-h-11">
              <Link to={boardArchivePath(data.board_type, frame.date, 'equal', Date.parse(current.at), code, context)}>打开 3D 采样快照</Link>
            </Button>}
            {current && !current.archive_available && <p className="text-[12px] text-muted-foreground">原始 3D 快照不在当前归档中。</p>}
          </> : <p className="text-[14px] text-muted-foreground">区间内暂无排名可跟踪。</p>}
          <p className="text-[12px] text-muted-foreground">名次按同分类样本涨跌幅排列，同涨跌幅并列。每日最多展示 10 项，条长按区间统一比例显示涨跌幅绝对值。排名分母随采样覆盖变化。</p>
        </div>
        <div className="min-w-0 space-y-2 rounded-lg bg-s2 p-3">
          <div className="flex flex-wrap items-baseline justify-between gap-x-2">
            <h3 className="text-[14px] font-semibold">当日涨跌排名</h3>
            <span className="text-[12px] text-muted-foreground">{frame.date}</span>
          </div>
          {frame.coverage ? <>
            <p className="text-[12px] text-muted-foreground">
              {coverageText} · 涨 {frame.up}／平 {frame.coverage - frame.up - frame.down}／跌 {frame.down}
            </p>
            <ul className="grid gap-1">
              {leaders.map(board => (
                <li key={board.code}>
                  <button type="button" aria-pressed={code === board.code} aria-label={`跟踪${names.get(board.code) ?? board.code}`}
                    className={`grid min-h-11 w-full grid-cols-[2rem_minmax(0,1fr)_4.5rem] items-center gap-2 rounded-md px-2 py-1.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${code === board.code ? 'bg-s3' : 'hover:bg-s3'}`}
                    onClick={() => selectBoard(board.code)}>
                    <span className="text-[12px] tabular-nums text-muted-foreground">{board.rank}</span>
                    <span className="min-w-0">
                      <span className="block truncate text-[14px] font-medium">{names.get(board.code) ?? board.code}</span>
                      <span aria-hidden="true" className="mt-1 block h-1 rounded-full bg-card">
                        <span className={`block h-full rounded-full bg-current ${changeClass(board.change_pct)}`}
                          style={{ width: `${Math.abs(board.change_pct) / barMaximum * 100}%` }} />
                      </span>
                    </span>
                    <span className={`text-right text-[14px] tabular-nums ${changeClass(board.change_pct)}`}>{changeText(board.change_pct)}</span>
                  </button>
                </li>
              ))}
            </ul>
          </> : <p role="status" className="text-[14px] text-muted-foreground">当日未采到收盘窗口数据。可拖动时间轴查看其他交易日。</p>}
        </div>
      </div>
    </section>
  )
}

function RotationWindow({ type, days, end, board, onSelect }: {
  type: RotationType; days: number; end: string; board: string; onSelect: (code: string) => void
}) {
  const [response, setResponse] = useState<RotationReplay>()
  const [attempt, setAttempt] = useState(0)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    // 后端只对"当前跟踪的板块"返回完整排名序列, 所以换板块必须重取;
    // 旧响应留在 state 里, 重取期间不会闪回"正在读取"。
    let active = true
    loadRotation(type, days, end, board).then(
      data => { if (active) setResponse(data) },
      () => { if (active) setFailed(true) },
    )
    return () => { active = false }
  }, [attempt, board, days, end, type])

  if (failed) return <div className="space-y-2">
    <p role="alert" className="text-[14px] text-muted-foreground">轮动数据读取失败。</p>
    <Button type="button" variant="outline" className="min-h-11"
      onClick={() => { setFailed(false); setAttempt(value => value + 1) }}>重试</Button>
  </div>
  if (!response) return <p role="status" className="text-[14px] text-muted-foreground">正在读取收盘窗口样本…</p>
  const latestCovered = response.frames.slice().reverse().find(frame => frame.coverage > 0)
  const selected = board || latestCovered?.boards[0]?.code || ''
  return <RotationFrames data={response} code={selected} selectBoard={onSelect} />
}

export default function BoardRotationReplay() {
  const [params, setParams] = useSearchParams()
  const type = params.get('type') === 'concept' ? 'concept' : 'industry'
  const value = Number(params.get('days'))
  const days = spans.includes(value) ? value : 10
  const date = params.get('end') ?? ''
  const end = datePattern.test(date) ? date : ''
  const requestedBoard = params.get('board') ?? ''
  const board = /^[A-Za-z0-9_.-]{1,32}$/.test(requestedBoard) ? requestedBoard : ''
  const update = (patch: Record<string, string>) => setParams(current => {
    const next = new URLSearchParams(current)
    for (const [name, value] of Object.entries(patch)) {
      if (value) next.set(name, value)
      else next.delete(name)
    }
    return next
  }, { replace: true })
  const setDate = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    update({ end: String(new FormData(event.currentTarget).get('end') ?? '') })
  }

  return (<div className="card-surface space-y-4 rounded-xl bg-card p-3 sm:p-4">
    <div className="flex flex-wrap items-end gap-3">
      <label className="text-[12px] text-muted-foreground">板块分类
        <select className={selectClass} value={type} onChange={event => update({ type: event.target.value, board: '' })}>
          <option value="industry">行业</option><option value="concept">概念</option>
        </select>
      </label>
      <label className="text-[12px] text-muted-foreground">回放区间
        <select className={selectClass} value={days} onChange={event => update({ days: event.target.value })}>
          {spans.map(n => <option key={n} value={n}>{n} 个交易日</option>)}
        </select>
      </label>
      <form key={end} className="flex flex-wrap items-end gap-2" onSubmit={setDate}>
        <label className="text-[12px] text-muted-foreground">截至日期
          <Input type="date" name="end" defaultValue={end} min="1990-12-19" className="min-h-11" />
        </label>
        <Button type="submit" variant="outline" className="min-h-11">应用日期</Button>
        {end && <Button type="button" variant="ghost" className="min-h-11" onClick={() => update({ end: '' })}>最近收盘</Button>}
      </form>
    </div>
    <p className="text-[12px] text-muted-foreground">使用 15:00–15:05 的最后有效样本。休市日定位至此前交易日，尚未收盘的日期定位至最近已完成交易日。</p>
    <RotationWindow key={`${type}:${days}:${end}`} type={type} days={days} end={end} board={board}
      onSelect={code => update({ board: code })} />
  </div>)
}
