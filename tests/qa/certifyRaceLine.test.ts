// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest'
import { certifyRaceLine, type RaceLineCertificationOptions } from '@/application/calibration/certifyRaceLine'
import { decodeControls, MAX_REPLAY_TICKS, REPLAY_VERSION } from '@/domain/race/replayContract'
import type { DriverInput } from '@/domain/race/raceState'

const DRAFT = 'd'.repeat(64)
const REVISION = 'a'.repeat(64)
const ID = '10000000-2000-3000-4000-500000000000'
const NOW = 2_000_000
const issued = () => ({
  status: 'issued',
  session: {
    sessionId: ID, trackId: 'b'.repeat(64), revision: 'c'.repeat(64), physicsVersion: 'e'.repeat(64),
    issuedAt: NOW, expiresAt: NOW + 15 * 60_000,
    setup: {
      car: 'blue', laps: 2, seed: 37,
      cup: { attemptId: '12345678-0000-0000-0000-000000000000', revision: REVISION, roundIndex: 1, lighting: 'day', weather: 'clear' },
    },
  },
})
const verified = { status: 'verified', timeMicros: 1_980_000 }
const pending = { status: 'pending' }
const rejected = { status: 'rejected' }
const input: DriverInput = { steering: -0.3, throttle: 1, braking: false }
const brake: DriverInput = { steering: 0.4, throttle: 0, braking: true }
const inputs = [...Array.from({ length: 90 }, () => input), ...Array.from({ length: 30 }, () => brake)]

function options(request: RaceLineCertificationOptions['request'], overrides: Partial<RaceLineCertificationOptions> = {}): RaceLineCertificationOptions {
  return {
    request, draftId: DRAFT, round: 1, car: 'blue', settings: { laps: 2, lighting: 'day', weather: 'clear' },
    revision: REVISION, inputs, ...overrides,
  }
}

function clock() {
  vi.useFakeTimers({ toFake: ['Date', 'performance', 'setTimeout', 'clearTimeout'] })
  vi.setSystemTime(NOW)
}

afterEach(() => vi.useRealTimers())

it('waits the full fixed-tick duration after issuance, then submits canonical session-bound controls only', async () => {
  clock()
  const request = vi.fn<RaceLineCertificationOptions['request']>()
    .mockResolvedValueOnce(issued()).mockResolvedValueOnce(verified)
  const progress = vi.fn()
  const proof = certifyRaceLine(options(request, { progress }))
  await vi.advanceTimersByTimeAsync(0)
  expect(request.mock.calls).toEqual([[{ action: 'line-start', id: DRAFT, round: 1 }]])
  expect(progress).toHaveBeenCalledWith(0, 'waiting')
  await vi.advanceTimersByTimeAsync(1999)
  expect(request).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(1)
  expect(await proof).toEqual({ timeMicros: verified.timeMicros })
  const body = request.mock.calls[1]?.[0]
  expect(body).toMatchObject({ action: 'line-submit', id: DRAFT, sessionId: ID })
  expect(Object.keys(body ?? {}).sort()).toEqual(['action', 'id', 'raw', 'sessionId'])
  if (typeof body?.raw !== 'string') throw new Error('Expected a JSON proof')
  const envelope = JSON.parse(body.raw)
  expect(envelope).toEqual({ version: REPLAY_VERSION, sessionId: ID, controls: [[90, -0.3, 1, 0, 0], [30, 0.4, 0, 1, 0]] })
  expect(decodeControls(envelope.controls).ticks).toBe(inputs.length)
  expect(progress).toHaveBeenLastCalledWith(1, 'verifying')
})

it('does not use time already spent waiting for an issued response or a clock adjustment to shorten a race', async () => {
  clock()
  let issue: ((value: unknown) => void) | undefined
  const request = vi.fn<RaceLineCertificationOptions['request']>()
    .mockImplementationOnce(() => new Promise(resolve => { issue = resolve }))
    .mockResolvedValueOnce(verified)
  const proof = certifyRaceLine(options(request))
  await vi.advanceTimersByTimeAsync(3000)
  issue?.(issued())
  await vi.advanceTimersByTimeAsync(0)
  vi.setSystemTime(NOW + 30_000)
  await vi.advanceTimersByTimeAsync(1999)
  expect(request).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(1)
  expect(await proof).toEqual({ timeMicros: verified.timeMicros })
})

it('returns an existing verified receipt without waiting or rewriting a proof', async () => {
  clock()
  const request = vi.fn<RaceLineCertificationOptions['request']>().mockResolvedValue(verified)
  await expect(certifyRaceLine(options(request))).resolves.toEqual({ timeMicros: verified.timeMicros })
  expect(request.mock.calls).toEqual([[{ action: 'line-start', id: DRAFT, round: 1 }]])
})

it('resumes an already-pending certification without submitting another proof', async () => {
  clock()
  const request = vi.fn<RaceLineCertificationOptions['request']>()
    .mockResolvedValueOnce(pending).mockResolvedValueOnce(pending).mockResolvedValueOnce(verified)
  const proof = certifyRaceLine(options(request))
  await vi.advanceTimersByTimeAsync(6000)
  expect(await proof).toEqual({ timeMicros: verified.timeMicros })
  expect(request.mock.calls).toEqual([
    [{ action: 'line-start', id: DRAFT, round: 1 }],
    [{ action: 'line-resume', id: DRAFT, round: 1 }],
    [{ action: 'line-resume', id: DRAFT, round: 1 }],
  ])
})

it('polls a pending submission rather than submitting the witness twice', async () => {
  clock()
  const request = vi.fn<RaceLineCertificationOptions['request']>()
    .mockResolvedValueOnce(issued()).mockResolvedValueOnce(pending).mockResolvedValueOnce(verified)
  const proof = certifyRaceLine(options(request))
  await vi.advanceTimersByTimeAsync(5000)
  expect(await proof).toEqual({ timeMicros: verified.timeMicros })
  expect(request.mock.calls.map(([body]) => body.action)).toEqual(['line-start', 'line-submit', 'line-resume'])
})

it('stops on a rejected response, including a rejected pending proof', async () => {
  clock()
  const request = vi.fn<RaceLineCertificationOptions['request']>().mockResolvedValue(rejected)
  await expect(certifyRaceLine(options(request))).rejects.toThrow('rejected')
  expect(request).toHaveBeenCalledTimes(1)
  const resume = vi.fn<RaceLineCertificationOptions['request']>().mockResolvedValueOnce(pending).mockResolvedValueOnce(rejected)
  const proof = expect(certifyRaceLine(options(resume))).rejects.toThrow('rejected')
  await vi.advanceTimersByTimeAsync(3000)
  await proof
  expect(resume.mock.calls.map(([body]) => body.action)).toEqual(['line-start', 'line-resume'])
})

it('does not retry a rejected submitted witness', async () => {
  clock()
  const request = vi.fn<RaceLineCertificationOptions['request']>()
    .mockResolvedValueOnce(issued()).mockResolvedValueOnce(rejected)
  const proof = expect(certifyRaceLine(options(request))).rejects.toThrow('rejected')
  await vi.advanceTimersByTimeAsync(2000)
  await proof
  expect(request.mock.calls.map(([body]) => body.action)).toEqual(['line-start', 'line-submit'])
})

it('retains the encoded tick budget when caller-owned inputs change during issuance', async () => {
  clock()
  const mutableInputs = [...inputs]
  let issue: ((value: unknown) => void) | undefined
  const request = vi.fn<RaceLineCertificationOptions['request']>()
    .mockImplementationOnce(() => new Promise(resolve => { issue = resolve }))
    .mockResolvedValueOnce(verified)
  const proof = certifyRaceLine(options(request, { inputs: mutableInputs }))
  mutableInputs.length = 1
  issue?.(issued())
  await vi.advanceTimersByTimeAsync(1999)
  expect(request).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(1)
  await proof
  expect(request).toHaveBeenCalledTimes(2)
})

it('bounds the number of pending polls and never issues or submits another proof after the timeout', async () => {
  clock()
  const request = vi.fn<RaceLineCertificationOptions['request']>().mockResolvedValue(pending)
  const proof = expect(certifyRaceLine(options(request))).rejects.toThrow('still pending')
  await vi.runAllTimersAsync()
  await proof
  expect(request).toHaveBeenCalledTimes(41)
  expect(request.mock.calls.slice(1).every(([body]) => body.action === 'line-resume')).toBe(true)
})

it('rejects stale round bindings and invalid or expiring sessions before sending controls', async () => {
  clock()
  const base = issued()
  const setup = base.session.setup
  for (const changed of [
    { ...setup, car: 'red' }, { ...setup, laps: 1 },
    { ...setup, cup: { ...setup.cup, revision: 'f'.repeat(64) } },
    { ...setup, cup: { ...setup.cup, roundIndex: 0 } },
    { ...setup, cup: { ...setup.cup, lighting: 'night' } },
    { ...setup, cup: { ...setup.cup, weather: 'rain' } },
  ]) {
    const request = vi.fn<RaceLineCertificationOptions['request']>().mockResolvedValue({ ...base, session: { ...base.session, setup: changed } })
    await expect(certifyRaceLine(options(request))).rejects.toThrow('no longer matches')
    expect(request).toHaveBeenCalledTimes(1)
  }
  const expired = vi.fn<RaceLineCertificationOptions['request']>()
    .mockResolvedValue({ ...base, session: { ...base.session, expiresAt: NOW + 1999 } })
  await expect(certifyRaceLine(options(expired))).rejects.toThrow('expire')
  expect(expired).toHaveBeenCalledTimes(1)
  const bogus = vi.fn<RaceLineCertificationOptions['request']>()
    .mockResolvedValue({ ...base, session: { ...base.session, sessionId: 'wrong-id' } })
  await expect(certifyRaceLine(options(bogus))).rejects.toThrow('session identity')
  expect(bogus).toHaveBeenCalledTimes(1)
})

it('aborts before a request, during the real-time wait and during pending polling', async () => {
  clock()
  for (const [response, time, calls] of [[issued(), 1200, 1], [pending, 1500, 1]] as const) {
    const controller = new AbortController()
    const request = vi.fn<RaceLineCertificationOptions['request']>().mockResolvedValue(response)
    const proof = expect(certifyRaceLine(options(request, { signal: controller.signal }))).rejects.toThrow('cancelled')
    await vi.advanceTimersByTimeAsync(time)
    controller.abort(new Error('cancelled'))
    await proof
    await vi.runAllTimersAsync()
    expect(request).toHaveBeenCalledTimes(calls)
  }
  const controller = new AbortController()
  controller.abort(new Error('cancelled'))
  const request = vi.fn<RaceLineCertificationOptions['request']>()
  await expect(certifyRaceLine(options(request, { signal: controller.signal }))).rejects.toThrow('cancelled')
  expect(request).not.toHaveBeenCalled()
})

it('does not submit when aborted while awaiting issuance, even if a valid session later arrives', async () => {
  clock()
  let issue: ((value: unknown) => void) | undefined
  const request = vi.fn<RaceLineCertificationOptions['request']>().mockImplementation(() => new Promise(resolve => { issue = resolve }))
  const controller = new AbortController()
  const proof = expect(certifyRaceLine(options(request, { signal: controller.signal }))).rejects.toThrow('obsolete')
  controller.abort(new Error('obsolete'))
  issue?.(issued())
  await proof
  expect(request).toHaveBeenCalledTimes(1)
})

it('validates replay bounds and Cup draft identity before issuing a session', async () => {
  const request = vi.fn<RaceLineCertificationOptions['request']>()
  for (const invalid of [[], Array.from({ length: MAX_REPLAY_TICKS + 1 }, () => input),
    [{ ...input, steering: 1.1 }], [{ ...input, boostRequested: true }], [{ ...input, throttle: NaN }]]) {
    await expect(certifyRaceLine(options(request, { inputs: invalid }))).rejects.toThrow()
  }
  await expect(certifyRaceLine(options(request, { draftId: 'not-a-draft' }))).rejects.toThrow('Invalid Race line Cup round')
  await expect(certifyRaceLine(options(request, { round: 12 }))).rejects.toThrow('Invalid Race line Cup round')
  expect(request).not.toHaveBeenCalled()
})
