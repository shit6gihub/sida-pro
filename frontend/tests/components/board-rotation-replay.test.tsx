// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import BoardRotationReplay from '@/pages/BoardRotationReplay'
import { loadRotation, type RotationReplay } from '@/lib/board-rotation-replay'

vi.mock('@/lib/board-rotation-replay', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/board-rotation-replay')>(),
  loadRotation: vi.fn(),
}))

const data: RotationReplay = {
  board_type: 'industry', source: 'tdx_tq', top: 10, latest_completed_date: '2026-11-26',
  boards: [{code: 'A', name: '半导体'}, {code: 'B', name: '软件'}],
  frames: [
    {date: '2026-11-24', coverage: 1, up: 0, down: 1, boards: [
      {code: 'A', rank: 1, position: 1, change_pct: -2, at: '2026-11-24T15:04:00+08:00', archive_available: false},
    ]},
    {date: '2026-11-25', coverage: 0, up: 0, down: 0, boards: []},
    {date: '2026-11-26', coverage: 2, up: 2, down: 0, boards: [
      {code: 'B', rank: 1, position: 1, change_pct: 4, at: '2026-11-26T15:04:00+08:00', archive_available: true},
      {code: 'A', rank: 2, position: 2, change_pct: 3, at: '2026-11-26T15:04:00+08:00', archive_available: true},
    ]},
  ],
}

afterEach(() => { cleanup(); vi.resetAllMocks() })

it('keeps the followed board across dates without treating a gap as a rank change', async () => {
  vi.mocked(loadRotation).mockResolvedValue(data)
  render(<MemoryRouter initialEntries={['/heatmap?view=rotation&board=A&end=2026-11-26']}>
    <BoardRotationReplay />
  </MemoryRouter>)
  await screen.findByText('第 2 名 / 2')
  expect(screen.getByText('通达信 · 2/3 个交易日有样本')).toBeTruthy()
  expect(loadRotation).toHaveBeenCalledWith('industry', 10, '2026-11-26', 'A')
  expect(screen.getByRole('link', {name: '打开 3D 采样快照'}).getAttribute('href')).toContain('board=A')
  fireEvent.click(screen.getByRole('button', {name: '2026-11-25 缺样本'}))
  expect(screen.getByText('当日缺样本')).toBeTruthy()
  expect(screen.getByText('较前一交易日 无连续对照')).toBeTruthy()
  expect(screen.queryByRole('link', {name: '打开 3D 采样快照'})).toBeNull()
  fireEvent.click(screen.getByRole('button', {name: '2026-11-24 第 1 名，共 1 个板块'}))
  expect(screen.getByText('原始 3D 快照不在当前归档中。')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', {name: '跟踪半导体'}))
  expect(loadRotation).toHaveBeenCalledTimes(1)
})

it('allows retry without showing a false empty ranking', async () => {
  vi.mocked(loadRotation).mockRejectedValueOnce(new Error('network')).mockResolvedValueOnce(data)
  render(<MemoryRouter><BoardRotationReplay /></MemoryRouter>)
  await screen.findByRole('alert')
  fireEvent.click(screen.getByRole('button', {name: '重试'}))
  expect(await screen.findByText('第 1 名 / 2')).toBeTruthy()
})
