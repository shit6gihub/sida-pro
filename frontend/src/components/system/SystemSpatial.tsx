import { useMemo } from 'react'
import type { ModuleStatus, SystemStatusSnapshot } from '@sida/api'
import { Button } from '@sida/base-ui/components/ui/button'
import SpatialChart from '@/components/spatial/SpatialChart'
import type { SpatialModel, SpatialTone } from '@/components/spatial/model'
import { ModuleStatusChip, SYSTEM_TOPOLOGY_POSITIONS } from './SystemTopology'

function tone(status: ModuleStatus): SpatialTone {
  if (status === 'ok') return 'success'
  if (status === 'fail') return 'error'
  if (status === 'slow') return 'warning'
  return 'muted'
}

export function systemSpatialModel(data: SystemStatusSnapshot, paused: boolean): SpatialModel {
  const nodes = new Map(data.nodes.map(node => [node.id, node]))
  const hasPosition = (id: string) => Object.prototype.hasOwnProperty.call(SYSTEM_TOPOLOGY_POSITIONS, id)
  const extra = data.nodes.filter(node => !hasPosition(node.id))
  return {
    blocks: data.nodes.map(node => {
      const position = hasPosition(node.id) ? SYSTEM_TOPOLOGY_POSITIONS[node.id] : undefined
      const [x, z] = position ?? [380 + extra.indexOf(node) * 42, 620]
      return {
        id: node.id, label: node.label,
        center: [(x - 500) / 52, node.id === 'api' ? 2.15 : 1.05, (z - 276) / 52],
        size: [2.45, node.id === 'api' ? 1.4 : 1.05, 1.55],
        tone: tone(node.status),
      }
    }),
    connections: data.edges.filter(edge => nodes.has(edge.source) && nodes.has(edge.target)).map(edge => {
      const failed = nodes.get(edge.source)?.status === 'fail' || nodes.get(edge.target)?.status === 'fail'
      return {
        from: edge.source, to: edge.target,
        tone: failed ? 'error' : edge.connected && !paused ? 'success' : 'muted',
      }
    }),
  }
}

export default function SystemSpatial({ data, paused, openModule }: {
  data: SystemStatusSnapshot
  paused: boolean
  openModule: (id: string) => void
}) {
  const model = useMemo(() => systemSpatialModel(data, paused), [data, paused])
  return (
    <SpatialChart
      title="系统 3D 依赖拓扑"
      description={paused ? '目前展示保留的状态记录，连线表示模块依赖。' : '连线表示模块依赖，绿色标示最近检测验证连通的线路。'}
      model={model}
      renderDetails={id => {
        const node = data.nodes.find(item => item.id === id)
        if (!node) return null
        const connected = data.edges.filter(edge => edge.source === id || edge.target === id)
        return (
          <div className="space-y-2">
            <p className="font-semibold">{node.label}</p>
            <ModuleStatusChip status={node.status} />
            <p className="text-muted-foreground">{node.detail}</p>
            {connected.length > 0 && <ul className="space-y-1 text-[12px] text-muted-foreground">
              {connected.map(edge => {
                const source = data.nodes.find(item => item.id === edge.source)?.label ?? edge.source
                const target = data.nodes.find(item => item.id === edge.target)?.label ?? edge.target
                return <li key={edge.id}>{source} → {target} · {edge.connected && !paused ? '检测连通' : '当前未验证'}</li>
              })}
            </ul>}
            <Button type="button" variant="outline" className="min-h-11" onClick={() => openModule(id)}>查看模块详情</Button>
          </div>
        )
      }}
    />
  )
}
