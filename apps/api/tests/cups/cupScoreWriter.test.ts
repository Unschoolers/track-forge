import { requireFixture } from '../../../../tests/fixtures/requireFixture.js'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { weeklyCup, WEEKLY_CUP_START } from '../../../../src/domain/race/cupLeaderboard.js'
import { CUP_PREWRITE_TIMEOUT_MS, newCupLifecycle, reapUnstartedCupWriters, reserveCupAdvance, type CupLifecycle } from '../../../../src/domain/race/cupLifecycle.js'
import { changeCupLifecycle, readCupLifecycle } from '../../src/cups/cupLifecycleStore.js'
import { withCupScoreWriter } from '../../src/cups/cupScoreWriter.js'
import type { ApiConfig } from '../../src/infrastructure/config.js'

vi.mock('../../src/cups/cupLifecycleStore.js', () => ({ changeCupLifecycle: vi.fn(), readCupLifecycle: vi.fn() }))
const config = {} as ApiConfig
const week = WEEKLY_CUP_START + 14
let state: CupLifecycle
beforeEach(() => {
  vi.resetAllMocks()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(weeklyCup(week).startsAt + 1000)
  state = newCupLifecycle(week)
  vi.mocked(changeCupLifecycle).mockImplementation(async (_config, _week, change) => {
    const next = change(state)
    if (!next) throw new Error('Lifecycle busy')
    state = next
    return next
  })
  vi.mocked(readCupLifecycle).mockImplementation(async () => ({ state, etag: '1' }))
})
afterEach(() => vi.useRealTimers())

it('holds a result reservation until the acknowledged record write has completed', async () => {
  await withCupScoreWriter(config, week, async write => {
    expect(state.writers).toHaveLength(1)
    expect(reserveCupAdvance(state, 'a'.repeat(32))).toBeUndefined()
    await write(async () => { expect(state.writers[0]?.writing).toBe(true) })
  })
  expect(state.writers).toEqual([])
  expect(reserveCupAdvance(state, 'a'.repeat(32))).toBeDefined()
})

it('keeps an ambiguous mutation reserved but releases definite conflicts and validation failures', async () => {
  const rejected = async () => { throw { code: 412 } }
  await expect(withCupScoreWriter(config, week, write => write(rejected))).rejects.toEqual({ code: 412 })
  expect(state.writers).toEqual([])
  await expect(withCupScoreWriter(config, week, async () => { throw new Error('Invalid race') })).rejects.toThrow('Invalid race')
  expect(state.writers).toEqual([])
  await expect(withCupScoreWriter(config, week, write => write(async () => { throw { code: 503 } }))).rejects.toEqual({ code: 503 })
  expect(state.writers).toHaveLength(1)
  expect(reserveCupAdvance(state, 'a'.repeat(32))).toBeUndefined()
})

it('does not run a writer once the closure reservation has won', async () => {
  state = requireFixture(reserveCupAdvance(state, 'a'.repeat(32)))
  const operation = vi.fn()
  await expect(withCupScoreWriter(config, week, operation)).rejects.toThrow('Lifecycle busy')
  expect(operation).not.toHaveBeenCalled()
})

it('never executes a delayed mutation after its unstarted reservation was reclaimed', async () => {
  const mutate = vi.fn()
  await expect(withCupScoreWriter(config, week, async write => {
    vi.setSystemTime(Date.now() + CUP_PREWRITE_TIMEOUT_MS)
    state = reapUnstartedCupWriters(state, Date.now())
    await write(mutate)
  })).rejects.toThrow('Lifecycle busy')
  expect(mutate).not.toHaveBeenCalled()
  expect(state.writers).toEqual([])
})

it('keeps an uncertain started reservation even after the pre-write timeout', async () => {
  await expect(withCupScoreWriter(config, week, write => write(async () => { throw { code: 503 } }))).rejects.toEqual({ code: 503 })
  vi.setSystemTime(Date.now() + CUP_PREWRITE_TIMEOUT_MS)
  expect(reapUnstartedCupWriters(state, Date.now()).writers).toEqual(state.writers)
  expect(state.writers[0]?.writing).toBe(true)
})
