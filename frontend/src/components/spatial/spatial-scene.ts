import {
  AmbientLight, Box3, BoxGeometry, BoxHelper, BufferGeometry, Color, DirectionalLight,
  GridHelper, Group, HemisphereLight, LineBasicMaterial, LineLoop, LineSegments, Mesh, MeshStandardMaterial,
  PerspectiveCamera, Raycaster, Scene, Spherical, SRGBColorSpace, Vector2, Vector3, WebGLRenderer,
} from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { spatialNeighbors, type SpatialBlock, type SpatialModel, type SpatialTone } from './model'
import { placeSceneLabels, type SceneLabel } from './scene-labels'
import { createMarketStage, type MarketStage } from './market-stage'

export interface SpatialScene {
  draw: (model: SpatialModel, selected: string, highlight: boolean, animateUpdates: boolean) => void
  focus: () => void
  overview: () => void
  dispose: () => void
}

interface BarMotion {
  mesh: Mesh
  fromPosition: Vector3
  toPosition: Vector3
  fromScale: Vector3
  toScale: Vector3
  previousTone?: SpatialTone
  tone: SpatialTone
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

export function mountSpatialScene(host: HTMLElement, pick: (id: string) => void, unavailable: () => void, kind?: MarketStage): SpatialScene {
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
  const motions = matchMedia('(prefers-reduced-motion: reduce)')
  controls.enableDamping = Boolean(kind) && !motions.matches
  controls.dampingFactor = .16
  controls.zoomSpeed = kind ? .85 : 1
  controls.minDistance = .9
  controls.maxDistance = 125
  controls.maxPolarAngle = Math.PI * .86
  const heading = (kind === 'terrain' ? new Vector3(.36, 1.18, 1)
    : kind === 'depth' ? new Vector3(.44, .82, 1) : new Vector3(.31, .95, 1)).normalize()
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
  const stage = kind && createMarketStage(kind)
  const rim = new LineLoop(new BufferGeometry().setFromPoints([
    [-.40, .5, -.47], [.40, .5, -.47], [.47, .5, -.40], [.47, .5, .40],
    [.40, .5, .47], [-.40, .5, .47], [-.47, .5, .40], [-.47, .5, -.40],
  ].map(([x, y, z]) => new Vector3(x, y, z))), new LineBasicMaterial())
  rim.visible = false
  scene.add(content, links, stage ? stage.object : grid, outline, rim, light)
  if (stage) {
    const fill = new DirectionalLight(0xffffff, .9)
    fill.position.set(7, 3, -6)
    scene.add(fill, new HemisphereLight(0xffffff, 0x9daacc, 1.15))
  } else {
    scene.add(new AmbientLight(0xffffff, 1.35))
  }
  const geometry = kind ? new RoundedBoxGeometry(1, 1, 1, 2, .085) : new BoxGeometry()
  const referenceGeometry = new BoxGeometry()
  const referenceMaterial = new MeshStandardMaterial()
  const referenceMesh = new Mesh(referenceGeometry, referenceMaterial)
  const referenceOutline = new BoxHelper(referenceMesh)
  referenceOutline.visible = false
  referenceOutline.material.depthTest = false
  referenceOutline.material.transparent = true
  referenceOutline.material.depthWrite = false
  referenceOutline.material.opacity = .72
  referenceOutline.renderOrder = 1
  scene.add(referenceOutline)

  const names = Object.keys(tones) as SpatialTone[]
  const surfaces = new Map(names.map(tone => [tone, new MeshStandardMaterial({ roughness: kind ? .43 : .68, metalness: kind ? .08 : 0 })]))
  const historicalSurfaces = new Map((kind === 'depth' ? names : []).map(tone => [tone, new MeshStandardMaterial({ roughness: .63, metalness: .04 })]))
  const strokes = new Map(names.map(tone => [tone, new LineBasicMaterial()]))
  const contextSurface = new MeshStandardMaterial({ roughness: .68 })
  const contextStroke = new LineBasicMaterial()
  const cursor = new Vector2()
  const ray = new Raycaster()
  const point = new Vector3()
  const terrainCorner = new Vector3()
  const terrainWidth = new Vector3()
  const terrainDepth = new Vector3()
  const to = new Vector3()
  const aim = new Vector3()
  const bounds = new Box3()
  const cameraOffset = new Spherical()
  const orbitAngles = new Spherical()
  const orbitTarget = new Spherical()
  const nextOffset = new Vector3()
  let width = 1
  let height = 1
  let frame = 0
  let disposed = false
  let model: SpatialModel | undefined
  let active = ''
  let highlight = false
  let cameraFocused = false
  let neighbors = new Set<string>()
  let cluster = new Map<string, {
    block: SpatialBlock; mesh: Mesh; label: HTMLSpanElement; width: number; height: number
  }>()
  let transition: {
    started: number; origin: Vector3; target: Vector3; duration: number
    fromOrbit?: Spherical; toOrbit?: Spherical
  } | undefined
  let dataMotion: {
    started: number
    bars: BarMotion[]
  } | undefined

  function schedule() {
    if (!disposed && !frame) frame = requestAnimationFrame(render)
  }

  function updateSelection() {
    const mesh = cluster.get(active)?.mesh
    outline.visible = !stage && Boolean(mesh)
    rim.visible = Boolean(stage && mesh)
    if (!mesh) return
    if (stage) {
      rim.position.copy(mesh.position)
      rim.position.y += .009
      rim.scale.copy(mesh.scale)
    } else {
      outline.setFromObject(mesh)
    }
  }

  function terrainFootprint(mesh: Mesh) {
    const x = mesh.position.x - mesh.scale.x / 2
    const z = mesh.position.z - mesh.scale.z / 2
    const y = mesh.position.y + mesh.scale.y / 2
    terrainCorner.set(x, y, z).project(camera)
    terrainWidth.set(x + mesh.scale.x, y, z).project(camera).sub(terrainCorner)
    terrainDepth.set(x, y, z + mesh.scale.z).project(camera).sub(terrainCorner)
    return Math.abs(terrainWidth.x * terrainDepth.y - terrainWidth.y * terrainDepth.x) * width * height / 4
  }

  function render(now: number) {
    frame = 0
    if (transition) {
      const p = motions.matches ? 1 : Math.min(1, Math.max(0, (now - transition.started) / transition.duration))
      const t = 1 - (1 - p) ** 3
      controls.target.lerpVectors(transition.target, aim, t)
      const { fromOrbit, toOrbit } = transition
      if (fromOrbit && toOrbit) {
        cameraOffset.set(
          fromOrbit.radius * (toOrbit.radius / fromOrbit.radius) ** t,
          fromOrbit.phi + (toOrbit.phi - fromOrbit.phi) * t,
          fromOrbit.theta + (toOrbit.theta - fromOrbit.theta) * t,
        )
        camera.position.copy(controls.target).add(nextOffset.setFromSpherical(cameraOffset))
      } else {
        camera.position.lerpVectors(transition.origin, to, t)
      }
      controls.update()
      if (p < 1) schedule()
      else transition = undefined
    } else if (controls.enableDamping) {
      controls.update()
    }
    if (dataMotion) {
      const progress = motions.matches ? 1 : Math.min(1, Math.max(0, (now - dataMotion.started) / (stage ? 385 : 320)))
      const eased = 1 - (1 - progress) ** 3
      for (const bar of dataMotion.bars) {
        bar.mesh.position.lerpVectors(bar.fromPosition, bar.toPosition, eased)
        bar.mesh.scale.lerpVectors(bar.fromScale, bar.toScale, eased)
        if (kind === 'terrain' && progress < 1 && Math.sign(bar.fromPosition.y) !== Math.sign(bar.toPosition.y)) {
          bar.mesh.scale.y = Math.max(.012, Math.abs(bar.mesh.position.y) * 2)
          const tone = bar.previousTone && Math.sign(bar.mesh.position.y) === Math.sign(bar.fromPosition.y)
            ? bar.previousTone : bar.tone
          bar.mesh.material = surfaces.get(tone) ?? contextSurface
        } else if (kind === 'terrain') {
          bar.mesh.material = surfaces.get(bar.tone) ?? contextSurface
        }
      }
      updateSelection()
      if (progress < 1) schedule()
      else dataMotion = undefined
    }
    renderer.render(scene, camera)
    const candidates: SceneLabel[] = []
    for (const item of cluster.values()) {
      const { block, mesh } = item
      const selected = block.id === active
      const related = neighbors.has(block.id)
      if (!selected && kind !== 'terrain' && (highlight ? !related : cluster.size > 14)) continue
      point.copy(mesh.position)
      point.y += mesh.scale.y / 2 + (stage ? .36 : .25)
      point.project(camera)
      if (Math.abs(point.x) > 1 || Math.abs(point.y) > 1 || Math.abs(point.z) > 1) continue
      const footprint = kind === 'terrain' && !selected ? terrainFootprint(mesh) : 0
      if (!selected && kind === 'terrain' && footprint < Math.max(170, item.width * 5)) continue
      const priority = selected ? Infinity : kind === 'terrain' ? footprint
        : related ? 1 : stage ? Math.min(.95, block.size[0] * block.size[2] / 45) : 0
      candidates.push({ id: block.id, width: item.width, height: item.height,
        x: (point.x + 1) * width / 2, y: (1 - point.y) * height / 2, priority })
    }
    const labelLimit = kind === 'terrain' ? Math.max(3, Math.min(9, Math.floor(width / 105))) : Infinity
    const placements = placeSceneLabels(candidates, width, height, labelLimit)
    for (const [id, { label }] of cluster) {
      const placement = placements.get(id)
      label.hidden = !placement
      if (placement) {
        label.style.left = `${placement.x}px`
        label.style.top = `${placement.y}px`
      }
    }
  }

  function frameView(focus = false, animate = false) {
    const selected = cluster.get(active)
    if (focus && selected) {
      if (stage) {
        bounds.setFromCenterAndSize(point.set(...selected.block.center), nextOffset.set(...selected.block.size))
        if (referenceOutline.visible) bounds.expandByObject(referenceMesh)
      } else {
        bounds.setFromObject(selected.mesh)
      }
      if (highlight) {
        for (const id of neighbors) {
          const adjacent = cluster.get(id)?.mesh
          if (adjacent && adjacent !== selected.mesh) bounds.expandByObject(adjacent)
        }
      }
    } else bounds.setFromObject(content)
    if (bounds.isEmpty()) {
      camera.position.set(0, 12, 15)
      controls.target.set(0, 0, 0)
      controls.update()
      schedule()
      return
    }
    if (stage?.floorY !== undefined && !focus) bounds.min.y = Math.min(bounds.min.y, stage.floorY - .18)
    else if (kind === 'terrain' && !focus) bounds.min.y = Math.min(bounds.min.y, 0)
    bounds.getCenter(aim)
    const size = bounds.getSize(point)
    const halfExtent = (axis: Vector3) =>
      (Math.abs(axis.x) * size.x + Math.abs(axis.y) * size.y + Math.abs(axis.z) * size.z) / 2
    const aperture = Math.tan(camera.fov * Math.PI / 360)
    const radius = Math.max(3.5, halfExtent(heading)
      + Math.max(halfExtent(cameraUp) / aperture, halfExtent(cameraRight) / (aperture * camera.aspect)) * (focus ? 1.35 : stage ? 1.12 : 1.20))
    to.copy(aim).addScaledVector(heading, radius)
    if (animate && !motions.matches) {
      const fromOrbit = stage ? orbitAngles.setFromVector3(nextOffset.copy(camera.position).sub(controls.target)) : undefined
      const toOrbit = stage ? orbitTarget.setFromVector3(nextOffset.copy(to).sub(aim)) : undefined
      if (fromOrbit && toOrbit) {
        const delta = toOrbit.theta - fromOrbit.theta
        toOrbit.theta = fromOrbit.theta + Math.atan2(Math.sin(delta), Math.cos(delta))
      }
      transition = { started: performance.now(), origin: camera.position.clone(), target: controls.target.clone(),
        duration: stage ? 520 : 320, fromOrbit, toOrbit }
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
    frameView(cameraFocused)
  }

  function updateTheme() {
    const style = getComputedStyle(host)
    const bg = themeColor(style, '--s2', '--background')
    const ink = themeColor(style, '--foreground', '--primary')
    scene.background = bg
    grid.material.color.copy(bg).lerp(ink, .07)
    contextSurface.color.copy(bg).lerp(ink, .19)
    contextStroke.color.copy(bg).lerp(ink, .11)
    const accent = themeColor(style, '--primary', '--foreground')
    outline.material.color.copy(accent)
    referenceOutline.material.color.copy(ink)
    rim.material.color.copy(accent)
    stage && stage.theme(bg, ink, accent)
    for (const tone of names) {
      const color = themeColor(style, tones[tone], '--muted-foreground')
      const material = surfaces.get(tone)
      material?.color.copy(color)
      if (kind && material) {
        material.emissive.copy(color)
        material.emissiveIntensity = .10
      }
      historicalSurfaces.get(tone)?.color.copy(color).lerp(bg, .58)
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

  function updateModel(next: SpatialModel, animate: boolean) {
    const previous = cluster
    model = next
    stage && stage.update(next)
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
      label.className = 'absolute max-w-[132px] -translate-x-1/2 -translate-y-1/2 truncate rounded bg-card text-[12px] text-foreground '
        + (stage ? 'px-2 py-1 font-medium shadow-sm' : 'px-1.5 py-0.5')
      labels.append(label)
      label.dataset.node = block.id
      return [block.id, { block, mesh, label, width: 0, height: 0 }]
    }))
    for (const item of cluster.values()) {
      item.width = item.label.offsetWidth || Math.min(132, (item.label.textContent?.length ?? 0) * 10 + 12)
      item.height = item.label.offsetHeight || 22
    }
    dataMotion = undefined
    if (animate) {
      const bars: BarMotion[] = []
      for (const [id, { mesh, block }] of cluster) {
        const old = previous.get(id)
        const fromPosition = old?.mesh.position.clone() ?? mesh.position.clone().setY(Math.sign(block.center[1]) * .0125)
        const fromScale = old?.mesh.scale.clone() ?? mesh.scale.clone().setY(.025)
        if (fromPosition.equals(mesh.position) && fromScale.equals(mesh.scale)) continue
        const previousTone = old && (old.mesh.material === surfaces.get(old.block.tone) ? old.block.tone
          : Math.sign(fromPosition.y) > 0 ? 'up' : 'down')
        bars.push({ mesh, fromPosition, fromScale, toPosition: mesh.position.clone(), toScale: mesh.scale.clone(),
          previousTone, tone: block.tone })
        mesh.position.copy(fromPosition)
        mesh.scale.copy(fromScale)
      }
      if (bars.length) dataMotion = { started: performance.now(), bars }
    }
    content.updateMatrixWorld(true)
  }

  function updateConnections(next: SpatialModel) {
    cleanLinks()
    neighbors = highlight ? spatialNeighbors(next, active) : new Set()
    for (const [id, { block, mesh }] of cluster) {
      const palette = block.historical ? historicalSurfaces : surfaces
      mesh.material = (highlight && !neighbors.has(id) ? contextSurface : palette.get(block.tone) ?? surfaces.get(block.tone)) ?? contextSurface
    }
    const batches = new Map<SpatialTone | 'context', Vector3[]>()
    for (const connection of next.connections ?? []) {
      const start = cluster.get(connection.from)?.mesh.position
      const end = cluster.get(connection.to)?.mesh.position
      if (!start || !end) continue
      const incident = connection.from === active || connection.to === active
      const tone = highlight && !incident ? 'context' : connection.tone
      const points = batches.get(tone) ?? []
      points.push(start, end)
      batches.set(tone, points)
    }
    for (const [tone, points] of batches) {
      const material = tone === 'context' ? contextStroke : strokes.get(tone)
      links.add(new LineSegments(new BufferGeometry().setFromPoints(points), material))
    }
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
  const applyMotionPreference = () => {
    controls.enableDamping = Boolean(kind) && !motions.matches
    schedule()
  }
  motions.addEventListener('change', applyMotionPreference)

  const observer = new ResizeObserver(resize)
  observer.observe(host)
  const theme = new MutationObserver(updateTheme)
  theme.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-theme', 'style'] })
  // 挂 DOM 放在初始化末尾: 中途抛错时不会在 host 里留下孤儿 canvas/WebGL 上下文。
  host.append(canvas, labels)
  resize()
  updateTheme()

  return {
    draw(next, selected, emphasized, animateUpdates) {
      const changedModel = next.blocks !== model?.blocks || next.connections !== model?.connections
      const changedSelection = selected !== active
      const changedMode = emphasized !== highlight
      const resized = changedModel && (next.blocks.length !== model?.blocks.length
        || next.blocks.some((block, index) => block.id !== model?.blocks[index]?.id
          || block.center.some((value, axis) => value !== model?.blocks[index]?.center[axis])
          || block.size.some((value, axis) => value !== model?.blocks[index]?.size[axis])))
      const preserveView = animateUpdates && Boolean(model?.blocks.length) && Boolean(next.blocks.length)
      if (changedModel) updateModel(next, preserveView && !motions.matches)
      const previousLabel = cluster.get(active)?.label
      previousLabel?.classList.remove('text-primary')
      previousLabel?.classList.add('text-foreground')
      active = selected
      highlight = emphasized
      if (changedModel || changedMode || (highlight && changedSelection)) updateConnections(next)
      const selectedNode = cluster.get(active)
      selectedNode?.label.classList.replace('text-foreground', 'text-primary')
      updateSelection()
      const reference = next.reference
      referenceOutline.visible = Boolean(reference)
      if (reference) {
        referenceMesh.position.set(...reference.center)
        referenceMesh.scale.set(...reference.size)
        referenceOutline.setFromObject(referenceMesh)
      }
      if ((!preserveView && resized) || (cameraFocused && (changedMode || (changedSelection && (!preserveView || !changedModel))))) {
        frameView(cameraFocused, cameraFocused && !resized)
      }
      schedule()
    },
    focus() {
      cameraFocused = true
      frameView(true, true)
    },
    overview() {
      cameraFocused = false
      frameView(false, true)
    },
    dispose() {
      if (disposed) return
      disposed = true
      cancelAnimationFrame(frame)
      observer.disconnect()
      theme.disconnect()
      canvas.removeEventListener('webglcontextlost', lost)
      controls.dispose()
      motions.removeEventListener('change', applyMotionPreference)
      cleanLinks()
      stage && stage.dispose()
      for (const resource of [geometry, grid.geometry, grid.material, outline.geometry, outline.material, rim.geometry,
        rim.material, referenceGeometry, referenceMaterial, referenceOutline.geometry, referenceOutline.material, contextSurface, contextStroke, ...surfaces.values(), ...historicalSurfaces.values(), ...strokes.values()]) resource.dispose()
      renderer.dispose()
      renderer.forceContextLoss()
      canvas.remove()
      labels.remove()
    },
  }
}
