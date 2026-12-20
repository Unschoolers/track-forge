import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ApiConfig } from '../../src/infrastructure/config.js'
import type { RehearsalRun } from '../../src/progression/rehearsalStore.js'
import type { RaceProofSession } from '../../src/verification/replayVerification.js'
import type { VerifiedProof } from '../../src/verification/replayVerifier.js'
import { changeRehearsal, readRehearsal } from '../../src/progression/rehearsalStore.js'
import { advanceRehearsalCup } from '../../src/progression/progress.js'
import { grantWeeklyCupXp } from '../../src/cups/weeklyCupXp.js'
import { rehearsalCupCourses, rehearsalCupSelection } from '../../src/cups/rehearsalCupSelection.js'
import { rehearsalCupCommand } from '../../src/cups/rehearsalCupService.js'
import { raceVerifier } from '../../src/verification/raceVerifier.js'
import { decodeRaceProof, raceProofHash } from '../../src/verification/replayVerification.js'
import { digest } from '../../src/tracks/trackBackup.js'

vi.mock('../../src/progression/rehearsalStore.js', () => ({ readRehearsal: vi.fn(), changeRehearsal: vi.fn() }))
vi.mock('../../src/progression/progress.js', () => ({ advanceRehearsalCup: vi.fn(progress => progress) }))
vi.mock('../../src/cups/weeklyCupXp.js', () => ({ grantWeeklyCupXp: vi.fn(progress => progress) }))
vi.mock('../../src/cups/rehearsalCupSelection.js', () => ({ rehearsalCupCourses: vi.fn(), rehearsalCupSelection: vi.fn() }))
vi.mock('../../src/verification/raceVerifier.js', () => ({ raceVerifier: { verify: vi.fn() } }))
vi.mock('../../src/verification/verifiedReplayResult.js', () => ({ validatedReplayResult: (result: unknown) => result }))

const config = {} as ApiConfig
const ref = { userId: '111', runId: 'run' }
const revision = digest('manifest')
const sessionId = '00000000-0000-4000-8000-000000000002'
const session: RaceProofSession = { sessionId, userId: ref.userId, trackId: digest('track'),
  revision: digest('course'), physicsVersion: digest('physics'), issuedAt: 2000, expiresAt: 902000,
  setup: { car: 'blue', laps: 1, seed: 42, cup: { attemptId: '00000000-0000-4000-8000-000000000001',
    revision, roundIndex: 0, lighting: 'day', weather: 'clear' } } }
const raw = JSON.stringify({ version: 1, sessionId, controls: [[120, 0, 1, 0, 0]] })
const command = { action: 'submit' as const, week: 20815, revision, sessionId, raw }
const run = { userId: ref.userId, runId: ref.runId, expiresAt: 100000, progress: {}, cupAttempts: {
  20815: { attempt: { id: session.setup.cup?.attemptId, userId: ref.userId, week: 20815, revision,
    physicsVersion: session.physicsVersion, car: 'blue', issuedAt: 1000, endsAt: 100000,
    rounds: [{ courseId: 'official-event-course', contentDigest: session.revision, settings: { laps: 1, lighting: 'day', weather: 'clear' } }] },
    rounds: [], issuedCount: 1, restartsUsed: 0, session },
} } as unknown as RehearsalRun
let current: RehearsalRun

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(3000)
  vi.clearAllMocks()
  current = structuredClone(run)
  vi.mocked(readRehearsal).mockImplementation(async () => current)
  vi.mocked(changeRehearsal).mockImplementation(async (_config, _userId, _runId, change) => {
    current = change(current)
    return current
  })
  vi.mocked(rehearsalCupSelection).mockResolvedValue({} as never)
  vi.mocked(rehearsalCupCourses).mockResolvedValue([{ trackId: 'official-event-course',
    content: 'course', contentDigest: session.revision }])
})
afterEach(() => { vi.useRealTimers() })

it('does not grant or record a rejected replay', async () => {
  vi.mocked(raceVerifier.verify).mockRejectedValue(new Error('Invalid replay'))
  await expect(rehearsalCupCommand(config, ref, command)).rejects.toThrow('Invalid replay')
  expect(changeRehearsal).not.toHaveBeenCalled()
  expect(advanceRehearsalCup).not.toHaveBeenCalled()
  expect(grantWeeklyCupXp).not.toHaveBeenCalled()
})

it('rejects expired sessions before invoking the verifier', async () => {
  vi.setSystemTime(100000)
  await expect(rehearsalCupCommand(config, ref, command)).rejects.toThrow()
  expect(raceVerifier.verify).not.toHaveBeenCalled()
  expect(changeRehearsal).not.toHaveBeenCalled()
})

it('grants only on verified completion and treats identical submissions as read-only retries', async () => {
  const result = { proofHash: raceProofHash(session, decodeRaceProof(sessionId, raw).controls),
    timeMicros: 12345000 } as VerifiedProof
  vi.mocked(raceVerifier.verify).mockResolvedValue(result)
  const first = await rehearsalCupCommand(config, ref, command)
  expect(first).toMatchObject({ attempt: { status: 'complete', roundTimesMs: [12345] },
    submission: { sessionId, status: 'verified', timeMs: 12345 } })
  expect(grantWeeklyCupXp).toHaveBeenCalledTimes(1)
  expect(advanceRehearsalCup).toHaveBeenCalledTimes(1)
  await rehearsalCupCommand(config, ref, command)
  expect(raceVerifier.verify).toHaveBeenCalledTimes(1)
  expect(changeRehearsal).toHaveBeenCalledTimes(1)
  await expect(rehearsalCupCommand(config, ref, { ...command,
    raw: JSON.stringify({ version: 1, sessionId, controls: [[121, 0, 1, 0, 0]] }) })).rejects.toThrow()
})
