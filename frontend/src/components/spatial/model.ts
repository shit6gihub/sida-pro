export type Point3 = readonly [number, number, number]
export type SpatialTone = 'primary' | 'muted' | 'up' | 'down' | 'success' | 'error' | 'warning'

export interface SpatialBlock {
  id: string
  label: string
  caption?: string
  center: Point3
  size: Point3
  tone: SpatialTone
  historical?: boolean
}

export interface SpatialConnection {
  from: string
  to: string
  tone: SpatialTone
}

export interface SpatialModel {
  blocks: readonly SpatialBlock[]
  connections?: readonly SpatialConnection[]
  reference?: SpatialBlock
}

/** Direct neighbors referenced by the provided graph, preserving its original direction. */
export function spatialNeighbors(model: SpatialModel, id: string) {
  const available = new Set(model.blocks.map(block => block.id))
  const neighbors = new Set<string>()
  if (!available.has(id)) return neighbors
  neighbors.add(id)
  for (const edge of model.connections ?? []) {
    if (edge.from === id && available.has(edge.to)) neighbors.add(edge.to)
    if (edge.to === id && available.has(edge.from)) neighbors.add(edge.from)
  }
  return neighbors
}
