import { useEffect, useEffectEvent, useId, useRef, useState, type ReactNode } from 'react'
import { Crosshair, Maximize } from 'lucide-react'
import { Button } from '@sida/base-ui/components/ui/button'
import type { SpatialModel } from './model'
import type { SpatialScene } from './spatial-scene'

interface Props {
  title: string
  description: ReactNode
  model: SpatialModel
  controls?: ReactNode
  selectionScope?: string | number
  highlightConnections?: boolean
  animateUpdates?: boolean
  renderDetails: (id: string, select: (id: string) => void) => ReactNode
}

export default function SpatialChart({ title, description, model, controls, selectionScope, highlightConnections = false, animateUpdates = false, renderDetails }: Props) {
  const heading = useId()
  const host = useRef<HTMLDivElement>(null)
  const selector = useRef<HTMLSelectElement>(null)
  const renderer = useRef<SpatialScene | null>(null)
  const [status, setStatus] = useState<'loading' | 'ready' | 'fallback'>('loading')
  const [selection, setSelection] = useState<{ scope?: string | number; id: string }>()
  const selected = model.blocks.find(item => selection?.scope === selectionScope && item.id === selection?.id) ?? model.blocks[0]
  const id = selected?.id ?? ''
  const sync = useEffectEvent(() => {
    renderer.current?.draw(model, id, highlightConnections, animateUpdates)
  })

  const selectBlock = useEffectEvent((nextId: string) => setSelection({ scope: selectionScope, id: nextId }))

  useEffect(() => {
    const element = host.current
    if (!element) return
    let current = true
    let mounted: SpatialScene | undefined
    const fallback = () => {
      if (!current) return
      mounted?.dispose()
      renderer.current = null
      setStatus('fallback')
    }
    import('./spatial-scene').then(({ mountSpatialScene }) => {
      if (!current) return
      mounted = mountSpatialScene(element, nextId => selectBlock(nextId), fallback)
      renderer.current = mounted
      sync()
      setStatus('ready')
    }).catch(fallback)
    return () => {
      current = false
      mounted?.dispose()
      renderer.current = null
    }
  }, [])

  useEffect(() => { sync() }, [model, id, highlightConnections, animateUpdates])

  return (
    <section aria-labelledby={heading} className="card-surface min-w-0 space-y-3 rounded-lg bg-card p-3 sm:p-4">
      <div>
        <h2 id={heading} className="text-[16px] font-semibold text-foreground">{title}</h2>
        <div className="mt-1 text-[12px] leading-relaxed text-muted-foreground">{description}</div>
      </div>
      {controls}
      <div className="grid min-w-0 gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(220px,0.46fr)]">
        <div className="min-w-0">
          <div hidden={status === 'fallback'} className="relative overflow-hidden rounded-lg bg-s2">
            <div ref={host} aria-hidden="true" data-testid="spatial-stage" className="relative h-[260px] sm:h-[380px]" />
            {status === 'loading' && <p role="status" className="pointer-events-none absolute inset-x-0 top-4 text-center text-[14px] text-muted-foreground">正在加载 3D 视图…</p>}
            {status === 'ready' && !selected && <p className="pointer-events-none absolute inset-x-0 top-4 text-center text-[14px] text-muted-foreground">当前范围没有可绘制记录</p>}
          </div>
          {status === 'fallback' && <p role="status" className="rounded-lg bg-s2 p-3 text-[14px] text-muted-foreground">3D 视图不可用，可从列表查看数据。</p>}
          {status === 'ready' && selected && (
            <div className="mt-1 flex flex-wrap items-center justify-between gap-x-3">
              <p className="text-[12px] text-muted-foreground">点选图形查看数据 · 拖动旋转 · 滚轮或双指缩放</p>
              <div className="flex flex-wrap gap-1">
                <Button type="button" variant="ghost" className="min-h-11" onClick={() => renderer.current?.focus()}>
                  <Crosshair aria-hidden="true" className="h-4 w-4" />{highlightConnections ? '聚焦相邻节点' : '聚焦'}
                </Button>
                <Button type="button" variant="ghost" className="min-h-11" onClick={() => renderer.current?.overview()}>
                  <Maximize aria-hidden="true" className="h-4 w-4" />全景
                </Button>
              </div>
            </div>
          )}
        </div>
        <div className="min-w-0 self-start space-y-3 rounded-lg bg-s2 p-3 text-[14px]">
          {selected ? (
            <>
              <label className="block space-y-1 text-[12px] text-muted-foreground">
                <span>查看项目</span>
                <select ref={selector} className="min-h-11 w-full rounded-md border border-input bg-card px-2 text-[16px] text-foreground" value={id} onChange={event => setSelection({ scope: selectionScope, id: event.target.value })}>
                  {model.blocks.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
                </select>
              </label>
              <div aria-live="polite" className="min-w-0 break-words">{renderDetails(id, nextId => {
                setSelection({ scope: selectionScope, id: nextId })
                selector.current?.focus({ preventScroll: true })
              })}</div>
            </>
          ) : <p className="text-muted-foreground">暂无可选项目。</p>}
        </div>
      </div>
    </section>
  )
}
