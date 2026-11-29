export interface SceneLabel {
  id: string
  x: number
  y: number
  width: number
  height: number
  priority: number
}

export function placeSceneLabels(candidates: readonly SceneLabel[], width: number, height: number, limit = Infinity) {
  const placed = new Map<string, { x: number; y: number }>()
  const boxes: { left: number; right: number; top: number; bottom: number }[] = []
  const padding = 5
  const gap = 5
  for (const item of [...candidates].sort((a, b) => b.priority - a.priority)) {
    if (placed.size >= limit) break
    const halfWidth = item.width / 2
    const halfHeight = item.height / 2
    if (item.width + padding * 2 > width || item.height + padding * 2 > height) continue
    const x = Math.min(width - halfWidth - padding, Math.max(halfWidth + padding, item.x))
    const y = Math.min(height - halfHeight - padding, Math.max(halfHeight + padding, item.y))
    const box = { left: x - halfWidth, right: x + halfWidth, top: y - halfHeight, bottom: y + halfHeight }
    if (boxes.some(other => box.left < other.right + gap && box.right > other.left - gap
      && box.top < other.bottom + gap && box.bottom > other.top - gap)) continue
    boxes.push(box)
    placed.set(item.id, { x, y })
  }
  return placed
}
