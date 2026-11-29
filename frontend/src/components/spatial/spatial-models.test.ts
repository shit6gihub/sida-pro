import { describe, expect, it } from 'vitest'
import { LineSegments, Mesh } from 'three'
import type { ReplayTreeResp, SystemStatusSnapshot } from '@sida/api'
import { boardReplayEvents, boardTerrain } from '@/pages/BoardTerrain'
import { ladderModel } from '@/pages/ReplayTreeSpatial'
import { orderbookBlocks } from '@/pages/workbench/tabs/OrderbookDepth'
import { systemSpatialModel } from '@/components/system/SystemSpatial'
import { spatialNeighbors } from './model'
import { placeSceneLabels } from './scene-labels'
import { createMarketStage } from './market-stage'
import type { TreemapCell } from '@sida/biz-ui/lib/board-heatmap'

describe('spatial market and system views', () => {
  it('keeps the terrain baseline open below zero while keeping the depth platform', () => {
    const terrain = createMarketStage('terrain')
    const depth = createMarketStage('depth')
    try {
      expect(terrain.floorY).toBeUndefined()
      const [baseline] = terrain.object.children
      expect(terrain.object.children).toEqual([baseline])
      expect(baseline).toBeInstanceOf(LineSegments)
      const positions = (baseline as LineSegments).geometry.getAttribute('position')
      expect(positions.count).toBe(8)
      for (let i = 0; i < positions.count; i++) expect(positions.getY(i)).toBe(0)
      expect(depth.object.children.some(child => child instanceof Mesh)).toBe(true)
    } finally {
      terrain.dispose()
      depth.dispose()
    }
  })

  it('keeps the selected label visible ahead of overlapping labels and within the stage', () => {
    const placement = placeSceneLabels([
      { id: 'neighbor', x: 7, y: 20, width: 60, height: 20, priority: 1 },
      { id: 'selected', x: 5, y: 21, width: 70, height: 20, priority: 2 },
      { id: 'clear', x: 140, y: 40, width: 50, height: 20, priority: 0 },
    ], 170, 72)
    expect(placement.get('selected')).toEqual({ x: 40, y: 21 })
    expect(placement.has('neighbor')).toBe(false)
    expect(placement.get('clear')).toEqual({ x: 140, y: 40 })
  })

  it('keeps the selected label ahead of large tiles when the viewport has a finite label budget', () => {
    const placement = placeSceneLabels([
      { id: 'small', x: 60, y: 20, width: 52, height: 20, priority: 400 },
      { id: 'large', x: 135, y: 20, width: 54, height: 20, priority: 800 },
      { id: 'selected', x: 210, y: 20, width: 60, height: 20, priority: Infinity },
    ], 260, 72, 2)
    expect([...placement.keys()]).toEqual(['selected', 'large'])
  })

  it('collects direct incident edges in both directions without treating a second hop as adjacent', () => {
    const block = (id: string) => ({ id, label: id, center: [0, 0, 0] as const, size: [1, 1, 1] as const, tone: 'primary' as const })
    const model = {
      blocks: ['cache', 'api', 'model', 'scheduler'].map(block),
      connections: [
        { from: 'cache', to: 'api', tone: 'primary' as const },
        { from: 'api', to: 'model', tone: 'primary' as const },
        { from: 'model', to: 'scheduler', tone: 'primary' as const },
        { from: 'api', to: 'absent', tone: 'muted' as const },
      ],
    }
    expect([...spatialNeighbors(model, 'api')]).toEqual(['api', 'cache', 'model'])
    expect([...spatialNeighbors(model, 'absent')]).toEqual([])
  })

  it('keeps area proportional and uses a distinct neutral base for missing changes', () => {
    const items = [
      { blockCode: 'a', name: 'A', value: 3, changePct: 1 },
      { blockCode: 'b', name: 'B', value: 1, changePct: -5 },
      { blockCode: 'c', name: 'C', value: 1, changePct: null },
    ] as TreemapCell[]
    const [up, down, missing] = boardTerrain(items)
    const area = (block: typeof up) => block.size[0] * block.size[2]
    expect(area(up) / area(down)).toBeCloseTo(3)
    expect(down.center[1]).toBeLessThan(0)
    expect(down.size[1]).toBeGreaterThan(up.size[1])
    expect(missing.tone).toBe('muted')
  })

  it('preserves height ordering beyond 3% across isolated snapshots, with the same scale for both signs', () => {
    const build = (changePct: number) => boardTerrain([{ blockCode: 'a', name: 'A', value: 1, changePct }] as TreemapCell[])[0]
    const magnitudes = [0, 1, 3, 7, 15, 30, 100]
    const heights = magnitudes.map(pct => build(pct).size[1])
    expect(heights.every((height, index) => index === 0 || height > heights[index - 1])).toBe(true)
    expect(heights[heights.length - 1]).toBeLessThan(2.01)
    expect(build(-15).center[1]).toBe(-build(15).center[1])
    expect(build(-15).size[1]).toBe(build(15).size[1])
  })

  it('keeps anchored positions and sizes when live turnover ranks reverse', () => {
    const first = [
      { blockCode: 'a', name: 'A', value: 9, changePct: 1 },
      { blockCode: 'b', name: 'B', value: 1, changePct: 2 },
    ] as TreemapCell[]
    const later = first.map((cell, index) => ({ ...cell, value: 10 - cell.value, changePct: -index - 1 }))
    const basis = boardTerrain(first)
    const next = boardTerrain(later, first)
    expect(next.map(block => [block.id, block.center[0], block.size[0]])).toEqual(
      basis.map(block => [block.id, block.center[0], block.size[0]]),
    )
    expect(next.every(block => block.center[1] < 0)).toBe(true)
  })

  it('bookmarks new signals without repeating persistent signals or comparing different sources', () => {
    type Frame = Parameters<typeof boardReplayEvents>[0][number]
    const snapshot = { source: 'tdx' } as Frame['snapshot']
    const time = Date.parse('2026-11-27T10:00:00+08:00')
    const a = { blockCode: 'a', name: 'A', speed: 0, anomaly: null } as TreemapCell
    const missing = { ...a, blockCode: 'b', speed: null }
    const burst = { ...a, speed: 2, anomaly: { label: '急拉', kinds: ['surge'] as const } } as TreemapCell
    const second = { time: time + 60000, snapshot, cells: [burst, { ...burst, blockCode: 'b' }] }
    const frames = [
      { time, snapshot, cells: [a, missing] },
      second,
      { ...second, time: time + 120000 },
      { time: time + 180000, snapshot: { ...snapshot, source: 'ths' }, cells: [burst] },
    ]
    expect(boardReplayEvents(frames)).toEqual([{ index: 1, time: second.time, id: 'a', name: 'A', label: '急拉' }])
  })

  it('retains zero depth and separates simultaneous sides at the same price', () => {
    const data = orderbookBlocks([
      { ts: 60, levels: [{ side: 'bid', rank: 1, price: 1, hands: 10 }] },
      { ts: 90, levels: [
        { side: 'bid', rank: 1, price: 2, hands: 4 },
        { side: 'ask', rank: 1, price: 2, hands: 0 },
      ] },
    ], 1)
    expect(data.map(item => item.frame.ts)).toEqual([90, 90, 60])
    expect(data.map(item => item.level.hands)).toEqual([4, 0, 10])
    expect(data.map(item => item.block.historical)).toEqual([false, false, true])
    expect(data[0].block.center[0]).not.toBe(data[1].block.center[0])
    expect(data[0].block.center[2]).toBeGreaterThan(data[2].block.center[2])
  })

  it('connects only observed members and treats provided topology edges as authoritative', () => {
    const day = (date: string, symbol: string, extra: string, board: number) => ({
      trade_date: date, trade_date_iso: date,
      levels: [{ board, members: [{ symbol }, { symbol: extra }, { symbol: null }] }],
    }) as ReplayTreeResp
    const ladder = ladderModel(day('20261127', 'A', 'C', 3), day('20261126', 'A', 'B', 2))
    expect(ladder.model.connections).toEqual([{ from: '20261126:2:0', to: '20261127:3:0', tone: 'primary' }])

    const snapshot = {
      nodes: [{ id: 'redis', label: 'Redis', status: 'ok' }, { id: 'api', label: 'API', status: 'ok' }],
      edges: [
        { source: 'redis', target: 'api', connected: true },
        { source: 'redis', target: 'absent', connected: true },
      ],
    } as SystemStatusSnapshot
    expect(systemSpatialModel(snapshot, false).connections).toEqual([{ from: 'redis', to: 'api', tone: 'success' }])
    expect(systemSpatialModel(snapshot, true).connections).toEqual([{ from: 'redis', to: 'api', tone: 'muted' }])
  })
})
