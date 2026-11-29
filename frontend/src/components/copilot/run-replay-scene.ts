import {
  AmbientLight, Box3, BufferGeometry, Color, CylinderGeometry, DirectionalLight, Float32BufferAttribute,
  GridHelper, Group, IcosahedronGeometry, Line, LineBasicMaterial, Mesh, MeshBasicMaterial,
  MeshStandardMaterial, OctahedronGeometry, PerspectiveCamera, Raycaster, Scene, SRGBColorSpace, TorusGeometry,
  Vector2, Vector3, WebGLRenderer,
} from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import type { EvidenceStep } from './EvidenceCard'
import { placeSceneLabels, type SceneLabel } from '@/components/spatial/scene-labels'

export interface ReplayScene {
  show: (start: number, index: number, focused: boolean) => void
  reset: () => void
  dispose: () => void
}

function themeColor(style: CSSStyleDeclaration, token: string): Color {
  // 主题 token 可能是 "H S% L%" 三元组, 也可能已被解析成 hex/rgb —— 非法值退到中性灰,
  // 不让 NaN 传进材质(否则整个场景渲染成黑色且无报错, 与 spatial-scene 同一策略)。
  const raw = style.getPropertyValue(token).trim()
  const parts = raw.split(/\s+/).map(parseFloat)
  if (parts.length === 3 && parts.every(Number.isFinite)) {
    return new Color().setHSL(parts[0] / 360, parts[1] / 100, parts[2] / 100, SRGBColorSpace)
  }
  return new Color(raw || '#72809a')
}

export function createReplayScene(
  host: HTMLElement,
  steps: readonly Pick<EvidenceStep, 'seq' | 'ok'>[],
  windowSize: number,
  select: (index: number) => void,
  unavailable: () => void,
): ReplayScene {
  const renderer = new WebGLRenderer({ antialias: true })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5))
  const canvas = renderer.domElement
  canvas.className = 'absolute inset-0 block h-full w-full cursor-grab active:cursor-grabbing'
  const numbers = document.createElement('div')
  numbers.className = 'pointer-events-none absolute inset-0 overflow-hidden'
  host.append(canvas, numbers)

  const scene = new Scene()
  const camera = new PerspectiveCamera(38, 1, .1, 90)
  const controls = new OrbitControls(camera, canvas)
  controls.enablePan = false
  controls.minDistance = 3.2
  controls.maxDistance = 58
  controls.maxPolarAngle = Math.PI * .47
  controls.zoomSpeed = .7
  controls.rotateSpeed = .7
  const angle = new Vector3(0, .73, 1).normalize()
  const motion = matchMedia('(prefers-reduced-motion: reduce)')
  const box = new Box3()
  const scratch = new Vector3()
  const target = new Vector3()
  const destination = new Vector3()

  const trace = new Group()
  const grid = new GridHelper(25, 25)
  grid.position.y = -.62
  grid.material.vertexColors = false
  const light = new DirectionalLight(0xffffff, 2.25)
  light.position.set(-4, 8, 4)
  scene.add(trace, grid, light, new AmbientLight(0xffffff, 1.2))

  const crystal = new IcosahedronGeometry(.47, 1)
  const failureCrystal = new OctahedronGeometry(.56)
  failureCrystal.rotateY(Math.PI / 4)
  const base = new CylinderGeometry(.66, .78, .23, 28)
  const ring = new TorusGeometry(.91, .033, 8, 48).rotateX(Math.PI / 2)
  const good = new MeshStandardMaterial({ roughness: .64, metalness: .15 })
  const fail = good.clone()
  const plinth = new MeshStandardMaterial({ roughness: .72 })
  const goodHalo = new MeshBasicMaterial()
  const failHalo = new MeshBasicMaterial()
  const trailGeometry = new BufferGeometry()
  const trailPositions = new Float32BufferAttribute(windowSize * 3, 3)
  trailGeometry.setAttribute('position', trailPositions)
  const trailMaterial = new LineBasicMaterial()
  const trail = new Line(trailGeometry, trailMaterial)
  const progressGeometry = new BufferGeometry()
  const progressPositions = new Float32BufferAttribute(windowSize * 3, 3)
  progressGeometry.setAttribute('position', progressPositions)
  const progressMaterial = new LineBasicMaterial()
  const progressLine = new Line(progressGeometry, progressMaterial)
  progressLine.renderOrder = 1
  scene.add(trail, progressLine)

  interface Node {
    group: Group
    hotspot: Mesh
    halo: Mesh
    label: HTMLSpanElement
    width: number
    height: number
  }
  let nodes: Node[] = []
  const pointer = new Vector2()
  const ray = new Raycaster()
  const contacts = new Set<number>()
  let tap: { id: number; x: number; y: number } | undefined
  let start = -1
  let index = 0
  let focused = false
  let loop = 0
  let width = 1
  let height = 1
  let disposed = false
  let transition: { from: Vector3; looking: Vector3; since: number } | undefined

  function schedule() {
    if (!disposed && !loop) loop = requestAnimationFrame(render)
  }

  function render(now: number) {
    loop = 0
    if (transition) {
      const progress = Math.min(1, Math.max(0, now - transition.since) / 310)
      const ease = 1 - Math.pow(1 - progress, 3)
      camera.position.lerpVectors(transition.from, destination, ease)
      controls.target.lerpVectors(transition.looking, target, ease)
      controls.update()
      if (progress === 1) transition = undefined
      else schedule()
    }

    renderer.render(scene, camera)
    const candidates: SceneLabel[] = []
    nodes.forEach(({ group, width: labelWidth, height: labelHeight }, offset) => {
      scratch.copy(group.position)
      scratch.y += .92
      scratch.project(camera)
      if (Math.abs(scratch.x) > 1 || Math.abs(scratch.y) > 1 || Math.abs(scratch.z) > 1) return
      candidates.push({ id: String(offset), width: labelWidth, height: labelHeight,
        x: (scratch.x + 1) * width / 2, y: (1 - scratch.y) * height / 2,
        priority: start + offset === index ? 2 : steps[start + offset]?.ok === false ? 1 : 0 })
    })
    const placements = placeSceneLabels(candidates, width, height)
    nodes.forEach(({ label }, offset) => {
      const placement = placements.get(String(offset))
      label.hidden = !placement
      if (placement) {
        label.style.left = `${placement.x}px`
        label.style.top = `${placement.y}px`
      }
    })
  }

  function updateTheme() {
    const style = getComputedStyle(host)
    const ink = themeColor(style, '--foreground')
    const sky = themeColor(style, '--s2')
    const primary = themeColor(style, '--primary')
    const destructive = themeColor(style, '--destructive')
    scene.background = sky
    good.color.copy(primary)
    fail.color.copy(destructive)
    plinth.color.copy(sky).lerp(ink, .22)
    goodHalo.color.copy(primary)
    failHalo.color.copy(destructive)
    trailMaterial.color.copy(ink).lerp(sky, .76)
    progressMaterial.color.copy(primary)
    grid.material.color.copy(sky).lerp(ink, .075)
    schedule()
  }

  function layOut(nextStart: number) {
    start = nextStart
    trace.clear()
    numbers.replaceChildren()
    const visible = steps.slice(start, start + windowSize)
    const columns = Math.ceil(visible.length / (visible.length > 5 ? 2 : 1))
    nodes = visible.map((step, local) => {
      const row = Math.floor(local / columns)
      const slot = local % columns
      const column = row === 0 ? slot : columns - 1 - slot
      const group = new Group()
      const z = visible.length > columns ? (row === 0 ? 1.7 : -1.7) : 0
      group.position.set((column - (columns - 1) / 2) * 2.55, .08, z)
      const plate = new Mesh(base, plinth)
      plate.position.y = -.37
      const hotspot = new Mesh(step.ok ? crystal : failureCrystal, step.ok ? good : fail)
      hotspot.userData.index = start + local
      const halo = new Mesh(ring, step.ok ? goodHalo : failHalo)
      halo.position.y = -.31
      group.add(plate, halo, hotspot)
      trace.add(group)

      const label = document.createElement('span')
      label.textContent = String(step.seq)
      label.className = 'absolute -translate-x-1/2 -translate-y-1/2 rounded bg-card px-1.5 py-0.5 text-[12px] font-medium tabular-nums text-foreground'
      numbers.append(label)
      return { group, hotspot, halo, label, width: label.offsetWidth || label.textContent.length * 9 + 12, height: label.offsetHeight || 22 }
    })
    nodes.forEach(({ group }, local) => {
      trailPositions.setXYZ(local, group.position.x, -.48, group.position.z)
      progressPositions.setXYZ(local, group.position.x, -.45, group.position.z)
    })
    trailPositions.needsUpdate = true
    progressPositions.needsUpdate = true
    trailGeometry.computeBoundingSphere()
    progressGeometry.computeBoundingSphere()
    trailGeometry.setDrawRange(0, nodes.length)
    scene.updateMatrixWorld(true)
  }

  function frame(animate: boolean) {
    if (!nodes.length) return
    if (focused) {
      target.copy(nodes[index - start].group.position)
      destination.copy(target).addScaledVector(angle, 6.3)
    } else {
      box.setFromObject(trace).getCenter(target)
      const horizontal = Math.max(1.4, (box.max.x - box.min.x) / 2 + .75)
      const fit = horizontal / (Math.tan(camera.fov * Math.PI / 360) * camera.aspect)
      destination.copy(target).addScaledVector(angle, Math.max(12.8, fit * 1.21))
    }
    if (animate && !motion.matches) {
      transition = { from: camera.position.clone(), looking: controls.target.clone(), since: performance.now() }
    } else {
      transition = undefined
      camera.position.copy(destination)
      controls.target.copy(target)
      controls.update()
    }
    schedule()
  }

  function resize() {
    const bounds = host.getBoundingClientRect()
    width = Math.max(1, bounds.width)
    height = Math.max(1, bounds.height)
    camera.aspect = width / height
    camera.updateProjectionMatrix()
    renderer.setSize(width, height, false)
    frame(false)
  }

  function onPointerDown(event: PointerEvent) {
    contacts.add(event.pointerId)
    tap = contacts.size === 1 && event.button === 0 ? { id: event.pointerId, x: event.clientX, y: event.clientY } : undefined
  }

  function onPointerMove(event: PointerEvent) {
    if (tap?.id === event.pointerId && Math.hypot(event.clientX - tap.x, event.clientY - tap.y) > 6) tap = undefined
  }

  function resetContact(event: PointerEvent) {
    contacts.delete(event.pointerId)
    if (tap?.id === event.pointerId) tap = undefined
  }

  function pick(event: PointerEvent) {
    const isTap = tap?.id === event.pointerId && Math.hypot(event.clientX - tap.x, event.clientY - tap.y) <= 6
    resetContact(event)
    if (!isTap) return
    const bounds = canvas.getBoundingClientRect()
    pointer.set((event.clientX - bounds.left) / bounds.width * 2 - 1, 1 - (event.clientY - bounds.top) / bounds.height * 2)
    ray.setFromCamera(pointer, camera)
    const hit = ray.intersectObjects(nodes.map(node => node.hotspot), false)[0]
    if (hit) select(hit.object.userData.index as number)
  }

  function contextLost(event: Event) {
    event.preventDefault()
    unavailable()
  }

  canvas.addEventListener('pointerdown', onPointerDown)
  canvas.addEventListener('pointermove', onPointerMove)
  canvas.addEventListener('pointerup', pick)
  canvas.addEventListener('pointercancel', resetContact)
  canvas.addEventListener('lostpointercapture', resetContact)
  canvas.addEventListener('webglcontextlost', contextLost)
  controls.addEventListener('change', schedule)
  controls.addEventListener('start', () => { transition = undefined })

  const resizeObserver = new ResizeObserver(resize)
  resizeObserver.observe(host)
  const themeObserver = new MutationObserver(updateTheme)
  themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-theme', 'style'] })
  resize()
  updateTheme()

  return {
    show(nextStart, nextIndex, nextFocused) {
      const changedWindow = nextStart !== start
      const changedFocus = focused !== nextFocused
      const changedStep = index !== nextIndex
      const firstDraw = start === -1
      if (changedWindow) layOut(nextStart)
      index = nextIndex
      focused = nextFocused
      const played = Math.min(nodes.length, Math.max(0, index - start + 1))
      progressGeometry.setDrawRange(0, played)
      progressLine.visible = played > 1
      nodes.forEach(({ hotspot, halo, label }, offset) => {
        const active = start + offset === index
        hotspot.scale.setScalar(active ? 1.22 : 1)
        halo.visible = active
        label.classList.toggle('font-semibold', active)
        label.classList.toggle('text-primary', active)
        label.classList.toggle('text-foreground', !active)
      })
      if (changedWindow || changedFocus || (focused && changedStep)) frame(!firstDraw)
      schedule()
    },
    reset() {
      focused = false
      frame(true)
    },
    dispose() {
      if (disposed) return
      disposed = true
      cancelAnimationFrame(loop)
      resizeObserver.disconnect()
      themeObserver.disconnect()
      canvas.removeEventListener('webglcontextlost', contextLost)
      controls.dispose()
      for (const resource of [crystal, failureCrystal, base, ring, good, fail, plinth, goodHalo, failHalo, trailGeometry, trailMaterial, progressGeometry, progressMaterial, grid.geometry, grid.material]) {
        resource.dispose()
      }
      renderer.dispose()
      renderer.forceContextLoss()
      canvas.remove()
      numbers.remove()
    },
  }
}
