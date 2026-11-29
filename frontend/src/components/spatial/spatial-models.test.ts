import { describe, expect, it } from 'vitest'
import type { ReplayTreeResp, SystemStatusSnapshot } from '@sida/api'
import { boardTerrain } from '@/pages/BoardTerrain'
import { ladderModel } from '@/pages/ReplayTreeSpatial'
import { orderbookBlocks } from '@/pages/workbench/tabs/OrderbookDepth'
import { systemSpatialModel } from '@/components/system/SystemSpatial'
import type { TreemapCell } from '@sida/biz-ui/lib/board-heatmap'

describe('spatial market and system views', () => {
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
    expect(down.size[1]).toBeCloseTo(3 * .67)
    expect(missing.tone).toBe('muted')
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
