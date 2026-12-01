// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useFrameReplay } from './use-frame-replay'

afterEach(() => vi.useRealTimers())

it('holds the chosen frame during rolling updates and jumps to the true latest when following', () => {
  const { result, rerender } = renderHook(useFrameReplay<number>, { initialProps: [10, 20, 30] })
  expect(result.current.cursor).toBe(2)
  act(() => result.current.seek(1))
  rerender([20, 30, 40])
  expect(result.current.frames[result.current.cursor]).toBe(20)
  expect(result.current.frames).toEqual([10, 20, 30])
  act(() => result.current.follow())
  expect(result.current.frames[result.current.cursor]).toBe(40)
})

it('opens the archive at the requested frame while keeping the timeline available', () => {
  const { result } = renderHook(() => useFrameReplay([10, 20, 30, 40], 2))
  expect(result.current.cursor).toBe(2)
  expect(result.current.playing).toBe(false)
  act(() => result.current.seek(0))
  expect(result.current.frames[result.current.cursor]).toBe(10)
  act(() => result.current.follow())
  expect(result.current.frames[result.current.cursor]).toBe(40)
})

it('replays recorded frames at the selected speed and stops at the recorded end', () => {
  vi.useFakeTimers()
  const { result, rerender } = renderHook(useFrameReplay<number>, { initialProps: [10, 20, 30] })
  act(() => result.current.setSpeed(2))
  act(() => result.current.togglePlay())
  expect(result.current.cursor).toBe(0)
  rerender([20, 30, 40])
  act(() => vi.advanceTimersByTime(500))
  expect(result.current.cursor).toBe(1)
  act(() => vi.advanceTimersByTime(500))
  expect(result.current.cursor).toBe(2)
  expect(result.current.frames[result.current.cursor]).toBe(30)
  expect(result.current.playing).toBe(false)
  expect(result.current.following).toBe(false)
})
