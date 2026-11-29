import {
  AmbientLight, Box3, BoxGeometry, BoxHelper, BufferGeometry, Color, DirectionalLight,
  GridHelper, Group, LineBasicMaterial, LineSegments, Mesh, MeshStandardMaterial,
  PerspectiveCamera, Raycaster, Scene, SRGBColorSpace, Vector2, Vector3, WebGLRenderer,
} from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import type { SpatialBlock, SpatialModel, SpatialTone } from './model'

export interface SpatialScene {
  draw: (model: SpatialModel, selected: string) => void
  focus: () => void
  overview: () => void
  dispose: () => void
}

const tones: Record<SpatialTone, string> = {
  primary: '--primary', muted: '--muted-foreground', up: '--stock-up', down: '--stock-down',
  success: '--success', error: '--destructive', warning: '--accent-primary',
}

function themeColor(style: CSSStyleDeclaration, name: string, fallback: string) {
  const raw = style.getPropertyValue(name).trim() || style.getPropertyValue(fallback).trim()
  const parts = raw.split(/\s+/).map(parseFloat)
  if (parts.length === 3 && parts.every(Number.isFinite)) {
    return new Color().setHSL(parts[0] / 360, parts[1] / 100, parts[2] / 100, SRGBColorSpace)
  }
  return new Color(raw || '#72809a')
}

export function mountSpatialScene(host: HTMLElement, pick: (id: string) => void, unavailable: () => void): SpatialScene {
  const canvas = document.createElement('canvas')
  const context = canvas.getContext('webgl2', { antialias: true, alpha: false })
  if (!context) throw new Error('WebGL 2 unavailable')
  const renderer = new WebGLRenderer({ canvas, context })
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5))
  canvas.className = 'absolute inset-0 block h-full w-full cursor-grab active:cursor-grabbing'
  const labels = document.createElement('div')
  labels.className = 'pointer-events-none absolute inset-0 overflow-hidden'

  const scene = new Scene()
  const camera = new PerspectiveCamera(39, 1, .08, 300)
  const controls = new OrbitControls(camera, canvas)
  controls.enablePan = false
  controls.minDistance = .9
  controls.maxDistance = 125
  controls.maxPolarAngle = Math.PI * .86
  const heading = new Vector3(.31, .95, 1).normalize()
  const cameraRight = new Vector3(heading.z, 0, -heading.x).normalize()
  const cameraUp = heading.clone().cross(cameraRight).normalize()
  const light = new DirectionalLight(0xffffff, 2)
  light.position.set(-6, 11, 8)
  const content = new Group()
  const links = new Group()
  const grid = new GridHelper(36, 24)
  grid.material.vertexColors = false
  grid.position.y = -.015
  const outline = new BoxHelper(content, 0xffffff)
  outline.visible = false
  outline.material.depthTest = false
  outline.renderOrder = 2
  scene.add(content, links, grid, outline, light, new AmbientLight(0xffffff, 1.35))
  const geometry = new BoxGeometry()
  const names = Object.keys(tones) as SpatialTone[]
  const surfaces = new Map(names.map(tone => [tone, new MeshStandardMaterial({ roughness: .68 })]))
  const strokes = new Map(names.map(tone => [tone, new LineBasicMaterial()]))
  const cursor = new Vector2()
  const ray = new Raycaster()
  const point = new Vector3()
  const to = new Vector3()
  const aim = new Vector3()
  const bounds = new Box3()
  const motions = matchMedia('(prefers-reduced-motion: reduce)')
  let width = 1
  let height = 1
  let frame = 0
  let disposed = false
  let model: SpatialModel | undefined
  let active = ''
  let cluster = new Map<string, { block: SpatialBlock; mesh: Mesh; label: HTMLSpanElement }>()
  let transition: { started: number; origin: Vector3; target: Vector3 } | undefined

  function schedule() {
    if (!disposed && !frame) frame = requestAnimationFrame(render)
  }

  function render(now: number) {
    frame = 0
    if (transition) {
      const p = Math.min(1, Math.max(0, (now - transition.started) / 320))
      const t = 1 - Math.pow(1 - p, 3)
      camera.position.lerpVectors(transition.origin, to, t)
      controls.target.lerpVectors(transition.target, aim, t)
      controls.update()
      if (p < 1) schedule()
      else transition = undefined
    }
    renderer.render(scene, camera)
    for (const { block, mesh, label } of cluster.values()) {
      label.hidden = cluster.size > 14 && block.id !== active
      if (label.hidden) continue
      point.copy(mesh.position)
      point.y += block.size[1] / 2 + .25
      point.project(camera)
      label.hidden = Math.abs(point.x) > .87 || Math.abs(point.y) > .91 || Math.abs(point.z) > 1
      label.style.left = `${(point.x + 1) * width / 2}px`
      label.style.top = `${(1 - point.y) * height / 2}px`
    }
  }

  function frameView(focus = false, animate = false) {
    const selected = cluster.get(active)?.mesh
    const subject = focus && selected ? selected : content
    bounds.setFromObject(subject)
    if (bounds.isEmpty()) {
      camera.position.set(0, 12, 15)
      controls.target.set(0, 0, 0)
      controls.update()
      schedule()
      return
    }
    bounds.getCenter(aim)
    const size = bounds.getSize(point)
    const halfExtent = (axis: Vector3) =>
      (Math.abs(axis.x) * size.x + Math.abs(axis.y) * size.y + Math.abs(axis.z) * size.z) / 2
    const aperture = Math.tan(camera.fov * Math.PI / 360)
    const radius = Math.max(3.5, halfExtent(heading)
      + Math.max(halfExtent(cameraUp) / aperture, halfExtent(cameraRight) / (aperture * camera.aspect)) * (focus ? 1.35 : 1.20))
    to.copy(aim).addScaledVector(heading, radius)
    if (animate && !motions.matches) {
      transition = { started: performance.now(), origin: camera.position.clone(), target: controls.target.clone() }
    } else {
      transition = undefined
      camera.position.copy(to)
      controls.target.copy(aim)
      controls.update()
    }
    schedule()
  }

  function resize() {
    width = Math.max(1, host.clientWidth)
    height = Math.max(1, host.clientHeight)
    camera.aspect = width / height
    camera.updateProjectionMatrix()
    renderer.setSize(width, height, false)
    frameView()
  }

  function updateTheme() {
    const style = getComputedStyle(host)
    const bg = themeColor(style, '--s2', '--background')
    const ink = themeColor(style, '--foreground', '--primary')
    scene.background = bg
    grid.material.color.copy(bg).lerp(ink, .07)
    outline.material.color.copy(themeColor(style, '--primary', '--foreground'))
    for (const tone of names) {
      const color = themeColor(style, tones[tone], '--muted-foreground')
      surfaces.get(tone)?.color.copy(color)
      strokes.get(tone)?.color.copy(color).lerp(bg, .28)
    }
    schedule()
  }

  function cleanLinks() {
    for (const line of links.children) {
      if (line instanceof LineSegments) line.geometry.dispose()
    }
    links.clear()
  }

  function updateModel(next: SpatialModel) {
    model = next
    cleanLinks()
    content.clear()
    labels.replaceChildren()
    cluster = new Map(next.blocks.map(block => {
      const mesh = new Mesh(geometry, surfaces.get(block.tone))
      mesh.position.set(...block.center)
      mesh.scale.set(...block.size)
      mesh.userData.id = block.id
      content.add(mesh)
      const label = document.createElement('span')
      label.textContent = block.caption ?? block.label
      label.className = 'absolute max-w-[132px] -translate-x-1/2 -translate-y-1/2 truncate rounded bg-card px-1.5 py-0.5 text-[12px] text-foreground'
      labels.append(label)
      return [block.id, { block, mesh, label }]
    }))
    const batches = new Map<SpatialTone, Vector3[]>()
    for (const connection of next.connections ?? []) {
      const start = cluster.get(connection.from)?.mesh.position
      const end = cluster.get(connection.to)?.mesh.position
      if (!start || !end) continue
      const points = batches.get(connection.tone) ?? []
      points.push(start, end)
      batches.set(connection.tone, points)
    }
    for (const [tone, points] of batches) {
      links.add(new LineSegments(new BufferGeometry().setFromPoints(points), strokes.get(tone)))
    }
    content.updateMatrixWorld(true)
  }

  const contacts = new Set<number>()
  let down: { id: number; x: number; y: number } | undefined
  canvas.addEventListener('pointerdown', event => {
    contacts.add(event.pointerId)
    down = contacts.size === 1 && event.button === 0 ? { id: event.pointerId, x: event.clientX, y: event.clientY } : undefined
  })
  canvas.addEventListener('pointermove', event => {
    if (down?.id === event.pointerId && Math.hypot(event.clientX - down.x, event.clientY - down.y) > 6) down = undefined
  })
  const clearContact = (event: PointerEvent) => {
    contacts.delete(event.pointerId)
    if (down?.id === event.pointerId) down = undefined
  }
  canvas.addEventListener('pointerup', event => {
    const tapped = down?.id === event.pointerId && Math.hypot(event.clientX - down.x, event.clientY - down.y) <= 6
    clearContact(event)
    if (!tapped) return
    const rect = canvas.getBoundingClientRect()
    cursor.set((event.clientX - rect.x) / rect.width * 2 - 1, 1 - (event.clientY - rect.y) / rect.height * 2)
    ray.setFromCamera(cursor, camera)
    const hit = ray.intersectObjects(content.children, false)[0]
    if (hit) pick(hit.object.userData.id as string)
  })
  canvas.addEventListener('pointercancel', clearContact)
  canvas.addEventListener('lostpointercapture', clearContact)
  const lost = (event: Event) => { event.preventDefault(); unavailable() }
  canvas.addEventListener('webglcontextlost', lost)
  controls.addEventListener('change', schedule)
  controls.addEventListener('start', () => { transition = undefined })

  const observer = new ResizeObserver(resize)
  observer.observe(host)
  const theme = new MutationObserver(updateTheme)
  theme.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-theme', 'style'] })
  // 挂 DOM 放在初始化末尾: 中途抛错时不会在 host 里留下孤儿 canvas/WebGL 上下文。
  host.append(canvas, labels)
  resize()
  updateTheme()

  return {
    draw(next, selected) {
      const resized = next !== model && (next.blocks.length !== model?.blocks.length
        || next.blocks.some((block, index) => block.id !== model?.blocks[index]?.id
          || block.center.some((value, axis) => value !== model?.blocks[index]?.center[axis])
          || block.size.some((value, axis) => value !== model?.blocks[index]?.size[axis])))
      if (next !== model) updateModel(next)
      active = selected
      const selectedMesh = cluster.get(active)?.mesh
      outline.visible = Boolean(selectedMesh)
      if (selectedMesh) outline.setFromObject(selectedMesh)
      if (resized) frameView()
      schedule()
    },
    focus: () => frameView(true, true),
    overview: () => frameView(false, true),
    dispose() {
      if (disposed) return
      disposed = true
      cancelAnimationFrame(frame)
      observer.disconnect()
      theme.disconnect()
      canvas.removeEventListener('webglcontextlost', lost)
      controls.dispose()
      cleanLinks()
      for (const resource of [geometry, grid.geometry, grid.material, outline.geometry, outline.material, ...surfaces.values(), ...strokes.values()]) resource.dispose()
      renderer.dispose()
      renderer.forceContextLoss()
      canvas.remove()
      labels.remove()
    },
  }
}
