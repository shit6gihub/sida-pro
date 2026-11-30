import {
  BufferGeometry, Color, Float32BufferAttribute, Group, LineBasicMaterial, LineSegments, Mesh,
  MeshBasicMaterial, PlaneGeometry, ShaderMaterial, Vector2, Vector3,
} from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import type { SpatialModel } from './model'

export type MarketStage = 'terrain' | 'depth'

function createTerrainStage() {
  const stage = new Group()
  // The outline is the zero-return reference. Leave both sides open for the bars.
  const corners = [new Vector3(-10.6, 0, -6.45), new Vector3(10.6, 0, -6.45),
    new Vector3(10.6, 0, 6.45), new Vector3(-10.6, 0, 6.45)]
  const geometry = new BufferGeometry().setFromPoints(
    corners.flatMap((corner, index) => [corner, corners[(index + 1) % corners.length]]),
  )
  const material = new LineBasicMaterial({ transparent: true, opacity: .36, depthWrite: false })
  stage.add(new LineSegments(geometry, material))
  return {
    object: stage,
    floorY: undefined,
    update(model: SpatialModel) { stage.visible = model.blocks.length > 0 },
    theme(_background: Color, ink: Color, _accent: Color) { material.color.copy(ink) },
    dispose() {
      geometry.dispose()
      material.dispose()
    },
  }
}

export function createMarketStage(kind: MarketStage) {
  if (kind === 'terrain') return createTerrainStage()

  const stage = new Group()
  const width = 18.8
  const length = 11.8
  const floorY = -.09
  const floorGeometry = new PlaneGeometry(width, length)
  const slabGeometry = new RoundedBoxGeometry(width + .12, .25, length + .12, 2, .12)
  const shadowGeometry = new PlaneGeometry(width * 1.5, length * 1.65)
  const railGeometry = new BufferGeometry()
  const frameGeometry = new BufferGeometry()
  const slabMaterial = new MeshBasicMaterial()
  const railMaterial = new LineBasicMaterial({ transparent: true, opacity: .52, depthWrite: false })
  const frameMaterial = new LineBasicMaterial({ transparent: true, opacity: .72, depthWrite: false })
  const floorMaterial = new ShaderMaterial({
    uniforms: {
      centerTint: { value: new Color() }, edgeTint: { value: new Color() }, engraving: { value: new Color() },
      halfExtent: { value: new Vector2(width / 2, length / 2) },
    },
    vertexShader: `
      varying vec2 vSurface;
      void main() {
        vSurface = position.xy;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      varying vec2 vSurface;
      uniform vec3 centerTint;
      uniform vec3 edgeTint;
      uniform vec3 engraving;
      uniform vec2 halfExtent;
      void main() {
        vec2 tick = abs(fract(vSurface * 2.0 - 0.5) - 0.5) / max(fwidth(vSurface * 2.0), vec2(0.0001));
        float lines = 1.0 - smoothstep(0.0, 1.0, min(tick.x, tick.y));
        vec2 plate = vSurface / halfExtent;
        float edge = smoothstep(0.1, 1.25, length(plate));
        vec3 materialColor = mix(centerTint, edgeTint, edge);
        gl_FragColor = vec4(mix(materialColor, engraving, lines * 0.20), 1.0);
        #include <colorspace_fragment>
      }
    `,
  })
  const shadowMaterial = new ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { tone: { value: new Color() }, opacity: { value: .18 } },
    vertexShader: `
      varying vec2 vSurface;
      void main() {
        vSurface = uv * 2.0 - 1.0;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      varying vec2 vSurface;
      uniform vec3 tone;
      uniform float opacity;
      void main() {
        vec2 rim = max(abs(vSurface) - vec2(0.45, 0.40), 0.0);
        gl_FragColor = vec4(tone, (1.0 - smoothstep(0.06, 0.58, length(rim))) * opacity);
        #include <colorspace_fragment>
      }
    `,
  })
  const deck = new Mesh(slabGeometry, slabMaterial)
  deck.position.y = floorY - .122
  const floor = new Mesh(floorGeometry, floorMaterial)
  floor.rotation.x = -Math.PI / 2
  floor.position.y = floorY + .006
  const shadow = new Mesh(shadowGeometry, shadowMaterial)
  shadow.rotation.x = -Math.PI / 2
  shadow.position.set(.42, floorY - .281, -.62)
  const rail = new LineSegments(railGeometry, railMaterial)
  const frame = new LineSegments(frameGeometry, frameMaterial)
  const historicalRows = new Float32BufferAttribute(4 * 2 * 3, 3)
  const currentRow = new Float32BufferAttribute(6 * 3, 3)
  railGeometry.setAttribute('position', historicalRows)
  frameGeometry.setAttribute('position', currentRow)
  rail.frustumCulled = frame.frustumCulled = false
  stage.add(floor, deck, shadow, rail, frame)

  return {
    object: stage,
    floorY,
    update(model: SpatialModel) {
      stage.visible = model.blocks.length > 0
      const rows = [...new Set(model.blocks.map(block => block.center[2]))]
      const x = width / 2 - .55
      const y = floorY + .018
      const previous = rows.slice(1, 1 + historicalRows.count / 2)
      previous.forEach((z, index) => {
        historicalRows.setXYZ(index * 2, -x, y, z)
        historicalRows.setXYZ(index * 2 + 1, x, y, z)
      })
      historicalRows.needsUpdate = true
      railGeometry.setDrawRange(0, previous.length * 2)
      const front = rows[0]
      if (front === undefined) {
        frameGeometry.setDrawRange(0, 0)
        return
      }
      frameGeometry.setDrawRange(0, 6)
      currentRow.setXYZ(0, -x, y, front)
      currentRow.setXYZ(1, x, y, front)
      currentRow.setXYZ(2, -x, y, front - .18)
      currentRow.setXYZ(3, -x, y, front + .18)
      currentRow.setXYZ(4, x, y, front - .18)
      currentRow.setXYZ(5, x, y, front + .18)
      currentRow.needsUpdate = true
    },
    theme(background: Color, ink: Color, accent: Color) {
      const dark = background.getHSL({ h: 0, s: 0, l: 0 }).l < .45
      slabMaterial.color.copy(background).lerp(dark ? accent : ink, dark ? .17 : .18)
      floorMaterial.uniforms.centerTint.value.copy(background).lerp(ink, dark ? .13 : .032)
      floorMaterial.uniforms.edgeTint.value.copy(background).lerp(ink, dark ? .065 : .075)
      floorMaterial.uniforms.engraving.value.copy(background).lerp(ink, dark ? .28 : .22)
      shadowMaterial.uniforms.tone.value.copy(ink).multiplyScalar(dark ? 0 : .38)
      shadowMaterial.uniforms.opacity.value = dark ? .49 : .24
      railMaterial.color.copy(ink)
      frameMaterial.color.copy(accent)
    },
    dispose() {
      for (const resource of [floorGeometry, slabGeometry, shadowGeometry, railGeometry, frameGeometry,
        floorMaterial, slabMaterial, shadowMaterial, railMaterial, frameMaterial]) resource.dispose()
    },
  }
}
