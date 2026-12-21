import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { REMIX_TRACK } from '@/domain/progression/seasonMedia'
import { createSeasonMediaReader } from '@/infrastructure/seasonMedia'
import { createSeasonSoundtrack } from '@/infrastructure/feedback/seasonSoundtrack'
import { TRACKFORGE_API_BASE } from '@/infrastructure/apiBase'

const home = { track: 'menu', gain: 1 } as const
const media = { id: 'winter', poster: { id: 'snow', revision: 'a'.repeat(64) }, track: REMIX_TRACK, validForMs: 5000 } as const

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

it('shares one anonymous read with artwork, then applies a live clear at expiry', async () => {
  const transport = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json(media))
    .mockResolvedValueOnce(Response.json({ ...media, track: null }))
  const read = createSeasonMediaReader(transport)
  const play = vi.fn()
  const router = createSeasonSoundtrack(play, read)
  router.select(home, true)
  expect(play).toHaveBeenLastCalledWith('menu', 1)
  expect(await read()).toEqual(media)
  expect(transport).toHaveBeenCalledWith(`${TRACKFORGE_API_BASE}/trackforge/season-media`, expect.objectContaining({ credentials: 'omit' }))
  expect(play).toHaveBeenLastCalledWith(REMIX_TRACK, 1)
  await vi.advanceTimersByTimeAsync(3000)
  expect((await read()).validForMs).toBe(2000)
  expect(transport).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(2000)
  expect(play).toHaveBeenLastCalledWith('menu', 1)
  expect(transport).toHaveBeenCalledTimes(2)
})

it('ignores late reads during races, mute and background, and recovers on resume', async () => {
  const read = vi.fn(async () => media)
  const play = vi.fn()
  const router = createSeasonSoundtrack(play, read)
  router.select(home, false)
  expect(read).not.toHaveBeenCalled()
  router.select(home, true)
  router.select({ track: 'grass', gain: .65 }, true)
  await vi.advanceTimersByTimeAsync(6000)
  expect(play).toHaveBeenLastCalledWith('grass', .65)
  router.select(home, true)
  router.setForeground(false)
  await vi.advanceTimersByTimeAsync(6000)
  expect(read).toHaveBeenCalledTimes(2)
  expect(play).toHaveBeenLastCalledWith('menu', 1)
  router.setForeground(true)
  await vi.advanceTimersByTimeAsync(0)
  expect(play).toHaveBeenLastCalledWith(REMIX_TRACK, 1)
  router.unavailable(REMIX_TRACK)
  expect(play).toHaveBeenLastCalledWith('menu', 1)
})

it('keeps valid artwork with unknown music and defaults safely after a network failure', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const transport = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ ...media, track: 'unknown' }))
    .mockRejectedValueOnce(new Error('offline'))
  const read = createSeasonMediaReader(transport)
  expect(await read()).toEqual({ ...media, track: null })
  await vi.advanceTimersByTimeAsync(5000)
  expect(await read()).toEqual({ id: null, poster: null, track: null, validForMs: 60_000 })
  expect(warn).toHaveBeenCalledTimes(1)
})
