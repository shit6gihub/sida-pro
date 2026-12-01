import { useNavigate, useSearchParams } from 'react-router-dom'
import BoardHeatmap from '@sida/biz-ui/components/dashboard/BoardHeatmap'
import { heatBands, type HeatBand } from '@sida/biz-ui/components/dashboard/BoardHeatmapOverview'
import type { HeatAreaMetric } from '@sida/biz-ui/lib/board-heatmap'
import PageHeader from '@/components/PageHeader'
import PageTabs from '@/components/PageTabs'
import BoardTerrain from './BoardTerrain'
import BoardArchive from './BoardArchive'
import BoardRotationReplay from './BoardRotationReplay'
import { navBackState } from '@/lib/nav-back'
import { legacySymbolTarget } from '@/lib/navigation'

const views = [
  { key: 'overview', label: '二维全景' },
  { key: 'terrain', label: '实时 3D' },
  { key: 'archive', label: '历史盘面' },
  { key: 'rotation', label: '轮动回放' },
]

export default function HeatmapPage({ mayCreateObservation = false }: { mayCreateObservation?: boolean } = {}) {
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const current = views.find(view => view.key === params.get('view'))?.key ?? 'overview'
  const archived = current === 'archive'
  const rotation = current === 'rotation'
  const spatial = current === 'terrain'
  const fromOverview = params.get('focus') === 'anomaly'
  const patchParams = (patch: Record<string, string | undefined>, replace = false) => setParams(previous => {
    const next = new URLSearchParams(previous)
    for (const [key, value] of Object.entries(patch)) {
      if (value) next.set(key, value)
      else next.delete(key)
    }
    return next
  }, { replace })
  const switchView = (view: string) => {
    if (view === current) return
    const keepSelection = view === 'overview' && fromOverview
    patchParams({
      view: view === 'overview' ? undefined : view,
      focus: undefined, date: undefined, before: undefined, at: undefined, days: undefined, end: undefined,
      ...(!keepSelection && (archived || rotation || view === 'archive' || view === 'rotation')
        ? { board: undefined, band: undefined } : {}),
    })
  }
  const openBoard = (blockCode: string) => {
    const search = params.toString()
    navigate(legacySymbolTarget(blockCode, 'board', ''), {
      state: navBackState(search ? `/heatmap?${search}` : '/heatmap', '板块热力图'),
    })
  }
  const metric: HeatAreaMetric = params.get('metric') === 'equal' ? 'equal' : 'volume'
  const board = params.get('board') ?? undefined
  const band: HeatBand | undefined = heatBands.find(item => item.key === params.get('band'))?.key

  return (
    <div className="page-container sida-page-enter space-y-3">
      <PageHeader title="板块热力"
        description={rotation ? '逐日回放收盘样本，跟踪板块名次和实际覆盖。'
          : archived ? '按交易日查看后台保留的板块快照和异动记录。'
            : spatial ? '旋转地形并对照板块涨跌与分时异动。'
              : '按涨跌分区查看板块。点选色块查看详情、成分股和 3D 异动回放。'} />
      <PageTabs tabs={views} value={current} onChange={switchView} idPrefix="heatmap-view" panelId="heatmap-panel"
        className="[&>button]:min-h-11 [&>button]:px-2 sm:[&>button]:px-3" />
      <div id="heatmap-panel" role="tabpanel" aria-labelledby={`heatmap-view-${current}`} className="analysis-section !p-2 sm:!p-3">
        {rotation ? <BoardRotationReplay /> : archived ? <BoardArchive mayCreateObservation={mayCreateObservation} /> : (
          <BoardHeatmap onOpenBoard={openBoard} overview={{
            type: params.get('type') === 'concept' ? 'concept' : 'industry',
            metric, board, band, onChange: patch => patchParams(patch, true),
            onReplay: (code, date, area) => patchParams({ view: 'archive', focus: 'anomaly', board: code,
              date: date ?? undefined, at: undefined, before: undefined, metric: area }),
          }} renderSpatial={spatial ? (cells, area, snapshot) => (
            <BoardTerrain key={`${snapshot.type}:${area}:${board ?? ''}`} cells={cells} metric={area} snapshot={snapshot}
              initialBoard={board} onOpen={openBoard} />
          ) : undefined} />
        )}
      </div>
    </div>
  )
}
