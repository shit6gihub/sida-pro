import { useNavigate, useSearchParams } from 'react-router-dom'
import { Button } from '@sida/base-ui/components/ui/button'
import BoardHeatmap from '@sida/biz-ui/components/dashboard/BoardHeatmap'
import PageHeader from '@/components/PageHeader'
import BoardTerrain from './BoardTerrain'
import BoardArchive from './BoardArchive'
import BoardRotationReplay from './BoardRotationReplay'
import { navBackState } from '@/lib/nav-back'
import { legacySymbolTarget } from '@/lib/navigation'

export default function HeatmapPage({ mayCreateObservation = false }: { mayCreateObservation?: boolean } = {}) {
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const archived = params.get('view') === 'archive'
  const rotation = params.get('view') === 'rotation'
  const spatial = params.get('view') === 'terrain'
  const switchView = (view?: 'archive' | 'terrain' | 'rotation') => setParams(current => {
    const next = new URLSearchParams(current)
    if (view) next.set('view', view)
    else next.delete('view')
    if (archived || rotation) {
      for (const key of ['date', 'type', 'metric', 'before', 'at', 'board', 'days', 'end']) next.delete(key)
    }
    return next
  })
  const openBoard = (blockCode: string) => {
    const search = params.toString()
    navigate(legacySymbolTarget(blockCode, 'board', ''), {
      state: navBackState(search ? `/heatmap?${search}` : '/heatmap', '板块热力图'),
    })
  }

  return (
    <div className="page-container sida-page-enter space-y-4">
      <PageHeader
        title="板块热力"
        description={rotation ? '逐日回放收盘样本，跟踪板块名次和实际覆盖。' : archived ? '按交易日查看后台保留的板块快照和异动记录。' : spatial ? '用高度比较涨跌幅，点选板块查看详情和成分股。' : '面积表示量能或等权，颜色表示涨跌幅（±3%）；无数据为灰色。'}
        actions={<>
          <Button type="button" className="min-h-11" variant="outline" aria-pressed={archived}
            onClick={() => switchView(archived ? undefined : 'archive')}>{archived ? '返回实时热力' : '历史盘面'}</Button>
          <Button type="button" className="min-h-11" variant="outline" aria-pressed={rotation}
            onClick={() => switchView(rotation ? undefined : 'rotation')}>{rotation ? '返回实时热力' : '轮动回放'}</Button>
          {!archived && !rotation && <Button type="button" className="min-h-11" variant="outline" aria-pressed={spatial}
            onClick={() => switchView(spatial ? undefined : 'terrain')}>{spatial ? '返回平面热力' : '3D 地形'}</Button>}
        </>}
      />
      <div className="analysis-section">
        {rotation ? <BoardRotationReplay /> : archived ? <BoardArchive mayCreateObservation={mayCreateObservation} /> : <BoardHeatmap onOpenBoard={openBoard} renderSpatial={spatial ? (cells, metric, snapshot) => (
          <BoardTerrain key={`${snapshot.type}:${metric}`} cells={cells} metric={metric} snapshot={snapshot} onOpen={openBoard} />
        ) : undefined} />}
      </div>
    </div>
  )
}
