import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Button } from '@sida/base-ui/components/ui/button'
import BoardHeatmap from '@sida/biz-ui/components/dashboard/BoardHeatmap'
import PageHeader from '@/components/PageHeader'
import BoardTerrain from './BoardTerrain'
import { navBackState } from '@/lib/nav-back'

export default function HeatmapPage() {
  const navigate = useNavigate()
  const [spatial, setSpatial] = useState(false)
  const openBoard = (blockCode: string) =>
    navigate(`/boards/${encodeURIComponent(blockCode)}`, { state: navBackState('/heatmap', '板块热力图') })

  return (
    <div className="page-container sida-page-enter space-y-4">
      <PageHeader
        title="板块热力"
        description={spatial ? '用高度比较涨跌幅，点选板块查看详情和成分股。' : '面积表示量能或等权，颜色表示涨跌幅（±3%）；无数据为灰色。'}
        actions={<Button type="button" className="min-h-11" variant="outline" aria-pressed={spatial} onClick={() => setSpatial(!spatial)}>{spatial ? '返回平面热力' : '3D 地形'}</Button>}
      />
      <div className="analysis-section">
        <BoardHeatmap onOpenBoard={openBoard} renderSpatial={spatial ? (cells, metric, snapshot) => (
          <BoardTerrain key={`${snapshot.type}:${metric}`} cells={cells} metric={metric} snapshot={snapshot} onOpen={openBoard} />
        ) : undefined} />
      </div>
    </div>
  )
}
