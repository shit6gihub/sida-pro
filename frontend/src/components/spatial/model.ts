export type Point3 = readonly [number, number, number]
export type SpatialTone = 'primary' | 'muted' | 'up' | 'down' | 'success' | 'error' | 'warning'

export interface SpatialBlock {
  id: string
  label: string
  caption?: string
  center: Point3
  size: Point3
  tone: SpatialTone
}

export interface SpatialConnection {
  from: string
  to: string
  tone: SpatialTone
}

export interface SpatialModel {
  blocks: readonly SpatialBlock[]
  connections?: readonly SpatialConnection[]
}
