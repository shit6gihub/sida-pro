import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ArrowLeft, Box, RefreshCw } from 'lucide-react'
import { Button } from '@sida/base-ui/components/ui/button'
import PageHeader from '@/components/PageHeader'
import EvidenceCard from '@/components/copilot/EvidenceCard'
import RunReplay, { type RunReplayHandle } from '@/components/copilot/RunReplay'
import { getCopilotRunDetail, type CopilotRunDetail } from '@/lib/copilot/api'

export default function RunDetailPage() {
  const { runId } = useParams<{ runId: string }>()
  return <RunDetailContent key={runId} runId={runId} />
}

function RunDetailContent({ runId }: { runId?: string }) {
  const [detail, setDetail] = useState<CopilotRunDetail | null>(null)
  const [loading, setLoading] = useState(Boolean(runId))
  const [error, setError] = useState<string | null>(null)
  const [replayOpen, setReplayOpen] = useState(false)
  const [activeSequence, setActiveSequence] = useState<number>()
  const request = useRef({ version: 0 })
  const replayControl = useRef<RunReplayHandle>(null)

  const load = useCallback(async (refresh = false) => {
    if (!runId) return
    const version = ++request.current.version
    setLoading(true)
    try {
      const response = await getCopilotRunDetail(runId, undefined, refresh)
      if (request.current.version !== version) return
      setDetail(response)
      setError(null)
    } catch (err) {
      if (request.current.version !== version) return
      setDetail(null)
      const missing = err instanceof Error && ('status' in err ? err.status === 404 : /404/.test(err.message))
      setError(missing ? '没找到这一轮运行' : '请刷新后重试')
    } finally {
      if (request.current.version === version) setLoading(false)
    }
  }, [runId])

  useEffect(() => {
    const state = request.current
    void load()
    return () => { state.version++ }
  }, [load])

  const hasSteps = !error && Boolean(detail?.steps?.length)
  return (
    <div className="page-container min-w-0 space-y-4" data-testid="run-detail-page">
      <PageHeader
        title="单轮证据"
        description={runId ? <span className="break-all">运行 <span className="font-mono">{runId.slice(0, 8)}</span></span> : undefined}
        actions={
          <>
            <Button variant="ghost" className="min-h-11" data-testid="run-detail-back" asChild>
              <Link to="/copilot/runs"><ArrowLeft aria-hidden="true" className="h-4 w-4" />任务列表</Link>
            </Button>
            {hasSteps && (
              <Button type="button" variant={replayOpen ? 'outline' : 'default'} className="min-h-11" aria-expanded={replayOpen} onClick={() => setReplayOpen(open => !open)}>
                <Box aria-hidden="true" className="h-4 w-4" />{replayOpen ? '收起回放' : '3D 回放'}
              </Button>
            )}
            <Button type="button" variant="ghost" className="min-h-11" onClick={() => void load(true)} disabled={!runId || loading} data-testid="run-detail-refresh">
              <RefreshCw aria-hidden="true" className="h-4 w-4" />{loading ? '读取中…' : '刷新'}
            </Button>
          </>
        }
      />

      {!runId ? (
        <p className="text-[14px] text-muted-foreground" data-testid="run-detail-bad-id">缺少运行标识</p>
      ) : (
        <>
          {hasSteps && replayOpen && detail && <RunReplay steps={detail.steps} onStepChange={setActiveSequence} navigationRef={replayControl} />}
          <EvidenceCard
            run={detail?.run}
            steps={detail?.steps}
            loading={loading}
            error={error}
            activeStepSeq={replayOpen && hasSteps ? activeSequence : undefined}
            onLocateStep={replayOpen && hasSteps ? sequence => replayControl.current?.locate(sequence) : undefined}
          />
        </>
      )}
    </div>
  )
}
