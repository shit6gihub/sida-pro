// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getCopilotRunDetail, type CopilotRunDetail } from '@/lib/copilot/api'
import RunDetailPage from '@/pages/copilot/RunDetailPage'
import { createReplayScene } from '../run-replay-scene'

vi.mock('@/lib/copilot/api', () => ({ getCopilotRunDetail: vi.fn() }))
vi.mock('../run-replay-scene', () => ({ createReplayScene: vi.fn() }))

const steps = Array.from({ length: 12 }, (_, index) => ({
  seq: index + 3,
  tool: `read_evidence_${index + 1}`,
  ok: index !== 10,
  elapsed_ms: index === 10 ? null : 42,
  args: index === 10 ? null : '{"fixture":true}',
  result_digest: index === 10 ? null : '测试摘要',
}))

const run: CopilotRunDetail['run'] = {
  run_id: 'run-fixture', status: 'degraded', recipe: null, question: '测试参谋运行',
  tool_calls: steps.length, elapsed_ms: 481, created_at: '2026-11-29T02:00:00',
}

function renderRunDetail() {
  return render(
    <MemoryRouter initialEntries={['/copilot/runs/run-fixture']}>
      <Routes><Route path="/copilot/runs/:runId" element={<RunDetailPage />} /></Routes>
    </MemoryRouter>,
  )
}

describe('参谋单轮执行回放', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(getCopilotRunDetail).mockResolvedValue({ run, steps })
  })

  afterEach(cleanup)

  it('按需打开，失败定位能穿过场景分段，同时保留原证据列表', async () => {
    const scene = { show: vi.fn(), reset: vi.fn(), dispose: vi.fn() }
    vi.mocked(createReplayScene).mockReturnValue(scene)
    renderRunDetail()

    const open = await screen.findByRole('button', { name: '3D 回放' })
    expect(createReplayScene).not.toHaveBeenCalled()
    fireEvent.click(open)
    await screen.findByRole('button', { name: '聚焦' })
    expect(getCopilotRunDetail).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: '定位首个失败' }))
    const preview = within(screen.getByTestId('run-replay-step'))
    expect(preview.getByText('步骤 13 · 失败')).toBeTruthy()
    expect(preview.getByText('耗时 未记录')).toBeTruthy()
    expect(preview.getByText('未记录结果摘要')).toBeTruthy()
    expect(scene.show).toHaveBeenLastCalledWith(10, 10, false)
    expect(screen.getByTestId('evidence-step-13').getAttribute('aria-current')).toBe('step')

    fireEvent.click(screen.getByRole('button', { name: '聚焦' }))
    expect(scene.show).toHaveBeenLastCalledWith(10, 10, true)
    fireEvent.change(screen.getByRole('slider'), { target: { value: '0' } })
    expect(preview.getByText('步骤 3 · 成功')).toBeTruthy()
    expect(scene.show).toHaveBeenLastCalledWith(0, 0, true)
  })

  it('从证据列表定位后聚焦对应步骤，并能直接跳到下一个失败', async () => {
    vi.mocked(getCopilotRunDetail).mockResolvedValue({ run, steps: steps.map((step, index) =>
      index === 11 ? { ...step, ok: false } : step) })
    const scene = { show: vi.fn(), reset: vi.fn(), dispose: vi.fn() }
    vi.mocked(createReplayScene).mockReturnValue(scene)
    renderRunDetail()
    fireEvent.click(await screen.findByRole('button', { name: '3D 回放' }))
    await screen.findByRole('button', { name: '聚焦' })

    fireEvent.click(screen.getByRole('button', { name: '在回放中定位步骤 13' }))
    expect(scene.show).toHaveBeenLastCalledWith(10, 10, true)
    expect(document.activeElement?.textContent).toBe('read_evidence_11')
    fireEvent.click(screen.getByRole('button', { name: '下一个失败' }))
    expect(scene.show).toHaveBeenLastCalledWith(10, 11, true)
    expect(screen.getByTestId('evidence-step-14').getAttribute('aria-current')).toBe('step')
  })

  it('3D 初始化失败时仍能逐步检查参数和摘要', async () => {
    vi.mocked(createReplayScene).mockImplementation(() => { throw new Error('WebGL unavailable') })
    renderRunDetail()
    fireEvent.click(await screen.findByRole('button', { name: '3D 回放' }))
    expect(await screen.findByText(/3D 视图不可用/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '下一步' }))
    const preview = within(screen.getByTestId('run-replay-step'))
    expect(preview.getByText('read_evidence_2')).toBeTruthy()
    expect(preview.getByText('测试摘要')).toBeTruthy()
    expect(screen.getByTestId('evidence-card-steps')).toBeTruthy()
  })

  it('没有已记录的步骤时保留空态', async () => {
    vi.mocked(getCopilotRunDetail).mockResolvedValue({ run, steps: [] })
    renderRunDetail()
    await waitFor(() => expect(screen.queryByTestId('evidence-card-loading')).toBeNull())
    expect(screen.queryByRole('button', { name: '3D 回放' })).toBeNull()
    expect(screen.getByTestId('evidence-card-empty')).toBeTruthy()
  })
})
