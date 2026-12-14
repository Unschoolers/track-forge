import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { weeklyCup, WEEKLY_CUP_START } from '../../../src/domain/race/cupLeaderboard.js'
import { newCupLifecycle, reserveCupAdvance, type CupLifecycle } from '../../../src/domain/race/cupLifecycle.js'
import { changeCupLifecycle, readCupLifecycle } from './cupLifecycleStore.js'
import { withCupScoreWriter } from './cupScoreWriter.js'
import type { ApiConfig } from './config.js'

vi.mock('./cupLifecycleStore.js', () => ({ changeCupLifecycle: vi.fn(), readCupLifecycle: vi.fn() }))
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
    await write(async () => { expect(state.writers).toHaveLength(1) })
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
  state = reserveCupAdvance(state, 'a'.repeat(32))!
  const operation = vi.fn()
  await expect(withCupScoreWriter(config, week, operation)).rejects.toThrow('Lifecycle busy')
  expect(operation).not.toHaveBeenCalled()
})
