import { createHash } from 'node:crypto'
import { mkdir, readFile, rm, rmdir, writeFile } from 'node:fs/promises'
import { expect, it } from 'vitest'
import { decodeControls, decodeReplaySetup, MAX_REPLAY_TICKS, ReplayControls, replayRandom } from '../../src/verification/replayContract.js'
import { digest } from '../../src/tracks/trackBackup.js'
import { PLAYER_TUNING_REVISION } from '../../../../src/domain/race/playerTuningContract.js'
import type { ReplayOutcome, ReplaySetup } from '../../src/verification/replayContract.js'

const compiled = new URL('../../dist/apps/api/src/verification/replayVerification.js', import.meta.url).href
const engine = new URL('../../dist/apps/api/src/race-verifier.mjs', import.meta.url).href
const workerVerifier = new URL('../../dist/apps/api/src/verification/raceVerifier.js', import.meta.url).href
const track = JSON.stringify({ format: 'trackforge-track', formatVersion: 1,
  track: { id: 'straight', name: 'Straight stage', routeKind: 'point-to-point', version: 8,
    points: Array.from({ length: 13 }, (_, i) => ({ x: i * 100, y: 0, surface: 'street' })),
    trees: [], terrain: { cellSize: 32, cells: [] } } })
const now = 1_800_000_000_000

it('records exact control transitions and rejects invalid or excessive input', () => {
  const recorder = new ReplayControls()
  recorder.append(0.123456789, 1, false)
  recorder.append(0.123456789, 1, false)
  recorder.append(0, 0, true, true)
  expect(recorder.snapshot()).toEqual([[2, 0.123456789, 1, 0, 0], [1, 0, 0, 1, 1]])
  expect(decodeControls(recorder.snapshot()).ticks).toBe(3)
  for (const bad of [[[1, 2, 1, 0, 0]], [[2, 0, 1, 0, 1]], [[MAX_REPLAY_TICKS + 1, 0, 1, 0, 0]], [[1, 0, NaN, 0, 0]], { time: 1 }]) {
    expect(() => decodeControls(bad)).toThrow()
  }
  const first = replayRandom(123), second = replayRandom(123)
  expect(Array.from({ length: 100 }, () => first.next())).toEqual(Array.from({ length: 100 }, () => second.next()))
})
it('runs real packaged physics twice and generates the same finish and ghost', async () => {
  const { createRaceProofSession, verifyRaceProof } = await import(compiled)
  const { simulateReplay } = await import(engine) as { simulateReplay(c: string, s: ReplaySetup, inputs: unknown): Promise<ReplayOutcome> }
  const session = await createRaceProofSession('111', digest('track'), digest(track), { car: 'blue', laps: 1 }, now)
  const simulated = await simulateReplay(track, session.setup, [[3600, 0, 1, 0, 0]])
  expect(simulated.finished).toBe(true)
  if (!simulated.finished) throw Error(simulated.reason)
  const encode = (controls: unknown) => JSON.stringify({ version: 1, sessionId: session.sessionId, controls })
  const proof = encode([[simulated.ticks, 0, 1, 0, 0]])
  const result = await verifyRaceProof(session, '111', track, proof, now + 60_000)
  expect(result.timeMicros).toBe(simulated.timeMicros)
  expect(result.frames).toEqual(simulated.frames)
  expect(result.category).toMatchObject({ build: 'stock', mode: 'time-trial', routeKind: 'point-to-point' })
  expect(await verifyRaceProof(session, '111', track, proof, now + 60_000)).toEqual(result)
  const split = encode([[1, 0, 1, 0, 0], [simulated.ticks - 1, 0, 1, 0, 0]])
  expect((await verifyRaceProof(session, '111', track, split, now + 60_000)).proofHash).toBe(result.proofHash)
  await expect(verifyRaceProof(session, '111', track, proof, now)).rejects.toThrow('elapsed server time')
  await expect(verifyRaceProof(session, '111', track, proof, NaN)).rejects.toThrow('session')
  await expect(verifyRaceProof(session, '111', track, JSON.stringify({ version: 1, sessionId: 'other', controls: [[1, 0, 1, 0, 0]] }), now + 60_000)).rejects.toThrow('session')
  await expect(verifyRaceProof(session, '111', track, JSON.stringify({ version: 1, sessionId: session.sessionId, controls: [[1, 0, 1, 0, 0]], time: 1 }), now + 60_000)).rejects.toThrow('envelope')
  await expect(verifyRaceProof(session, '222', track, proof, now + 60_000)).rejects.toThrow('session')
  await expect(verifyRaceProof(session, '111', `${track} `, proof, now + 60_000)).rejects.toThrow('revision')
  await expect(verifyRaceProof(session, '111', track, proof, session.expiresAt)).rejects.toThrow('expired')
  await expect(verifyRaceProof(session, '111', track, encode([[simulated.ticks + 1, 0, 1, 0, 0]]), now + 60_000)).rejects.toThrow('after finish')
  await expect(verifyRaceProof(session, '111', track, encode([[60, 0, 0, 0, 0]]), now + 60_000)).rejects.toThrow('before finish')
})

it('verifies an exact stock Drift finish in the packaged worker and rejects extra controls or supplied points', async () => {
  const { createRaceProofSession, raceProofHash, studioLineTrackId, verifyRaceProof } = await import(compiled)
  const { raceVerifier } = await import(workerVerifier)
  const content = JSON.stringify({ ...JSON.parse(track).track, id: `official-event-${'a'.repeat(64)}`, origin: 'seeded', lighting: 'day' })
  const cup = { attemptId: 'b21e4d60-4cb9-4da5-9dcb-2bd776086e55', revision: digest('mixed cup'), roundIndex: 1,
    lighting: 'day' as const, weather: 'clear' as const, driftSeconds: 60 }
  const session = await createRaceProofSession('111', studioLineTrackId(cup.revision, cup.roundIndex, digest(content)), digest(content),
    { car: 'blue', laps: 1, cup }, now)
  const request = { session, userId: '111', content, receivedAt: now }
  const controls = [[298, 0, 1, 0, 0]] as const
  const proof = { version: 1, sessionId: session.sessionId, controls }
  const result = await raceVerifier.verify({ ...request, raw: JSON.stringify(proof) })
  const official = { ...session, trackId: digest('official') }
  await expect(verifyRaceProof(official, '111', content, JSON.stringify(proof), now)).rejects.toThrow('elapsed server time')
  const normal = await verifyRaceProof(official, '111', content, JSON.stringify(proof), now + 60_000)
  expect(result).toMatchObject({ driftPoints: 0, timeMicros: normal.timeMicros, frames: normal.frames,
    finishedAt: now, proofHash: raceProofHash(session, controls), category: { build: 'stock', car: 'blue' } })
  expect(result.driftQuest).toEqual({ clean: true, skill: false, hunterPoints: 0 })
  const slide = { ...proof, controls: [[265, 0, 1, 0, 0], [6, 1, 1, 1, 0], [28, 1, 1, 0, 0]] }
  const slidingFinish = await verifyRaceProof(official, '111', content, JSON.stringify(slide), now + 60_000)
  expect(slidingFinish).toMatchObject({ driftPoints: 21, timeMicros: 4_974_776, driftQuest: { clean: true, skill: true, hunterPoints: 1 } })
  await expect(raceVerifier.verify({ ...request, raw: JSON.stringify({ ...proof, driftQuest: slidingFinish.driftQuest }) })).rejects.toThrow('envelope')
  expect(result.timeMicros).toBe(4_956_107)
  expect(result.frames.at(-1)).toMatchObject({ t: result.timeMicros / 1_000_000 })
  expect(result.proofHash).not.toBe(raceProofHash({ ...session, setup: { ...session.setup, cup: { ...cup, driftSeconds: 59 } } }, controls))
  for (const [tape, reason] of [
    [[[297, 0, 1, 0, 0]], 'before finish'],
    [[[299, 0, 1, 0, 0]], 'after finish'],
    [[[1, 0, 1, 0, 1], [297, 0, 1, 0, 0]], 'Recovery is unavailable'],
  ] as const) {
    await expect(raceVerifier.verify({ ...request, raw: JSON.stringify({ ...proof, controls: tape }) })).rejects.toThrow(reason)
  }
  await expect(raceVerifier.verify({ ...request, raw: JSON.stringify({ ...proof, driftPoints: 50_000 }) })).rejects.toThrow('envelope')
})

it('accepts only the exact Studio Race scope immediately and still requires a full replay', async () => {
  const { createRaceProofSession, raceProofHash, studioLineTrackId, verifyRaceProof } = await import(compiled)
  const { raceVerifier } = await import(workerVerifier)
  const { simulateReplay } = await import(engine)
  const courseId = `official-event-${'a'.repeat(64)}`
  const content = JSON.stringify({ ...JSON.parse(track).track, id: courseId, origin: 'seeded', lighting: 'day' })
  const revision = digest(content)
  const cup = { attemptId: 'b21e4d60-4cb9-4da5-9dcb-2bd776086e55', revision: digest('studio cup'), roundIndex: 0,
    lighting: 'day' as const, weather: 'clear' as const }
  const trackId = studioLineTrackId(cup.revision, cup.roundIndex, revision)
  const session = await createRaceProofSession('111', trackId, revision, { car: 'blue', laps: 1, cup }, now)
  const result: ReplayOutcome = await simulateReplay(content, session.setup, [[3600, 0, 1, 0, 0]])
  if (!result.finished) throw new Error(result.reason)
  const controls = [[result.ticks, 0, 1, 0, 0]] as const
  const proof = { version: 1, sessionId: session.sessionId, controls }
  const raw = JSON.stringify(proof)
  const request = { session, userId: '111', content, raw, receivedAt: now }
  expect(await raceVerifier.verify(request)).toMatchObject({ finishedAt: now, timeMicros: result.timeMicros,
    frames: result.frames, proofHash: raceProofHash(session, controls), category: { trackId, build: 'stock' } })
  for (const [ticks, reason] of [[result.ticks - 1, 'before finish'], [result.ticks + 1, 'after finish']] as const) {
    const changed = JSON.stringify({ ...proof, controls: [[ticks, 0, 1, 0, 0]] })
    await expect(raceVerifier.verify({ ...request, raw: changed })).rejects.toThrow(reason)
  }
  await expect(verifyRaceProof(session, '111', `${content} `, raw, now)).rejects.toThrow('revision')
  await expect(verifyRaceProof(session, '111', content, raw, session.expiresAt)).rejects.toThrow('expired')
  for (const id of [
    digest(JSON.stringify(['cup-private-practice', digest('draft'), courseId])),
    digest(JSON.stringify(['weekly-cup-course', courseId])),
    studioLineTrackId(cup.revision, 1, revision),
    studioLineTrackId(digest('other cup'), 0, revision),
    studioLineTrackId(cup.revision, 0, digest('other course')),
  ]) {
    await expect(raceVerifier.verify({ ...request, session: { ...session, trackId: id } })).rejects.toThrow('elapsed server time')
  }
  const spoofed = JSON.stringify({ ...proof, source: 'studio' })
  await expect(raceVerifier.verify({ ...request, raw: spoofed })).rejects.toThrow('envelope')
})

it('records only accepted manual recovery cuts at the pre-step time', async () => {
  const { simulateReplay } = await import(engine) as { simulateReplay(c: string, s: ReplaySetup, inputs: unknown): Promise<ReplayOutcome> }
  const setup: ReplaySetup = { car: 'blue', laps: 1, seed: 123 }
  const lead = [60, 0, 1, 0, 0]
  const reset = [1, 0, 1, 0, 1]
  const single = await simulateReplay(track, setup, [lead, reset, [3599, 0, 1, 0, 0]])
  const repeated = await simulateReplay(track, setup, [lead, reset,
    ...Array.from({ length: 20 }, () => [1, 0, 1, 0, 1]), [3579, 0, 1, 0, 0]])
  expect(single.finished).toBe(true)
  expect(repeated.finished).toBe(true)
  if (!single.finished || !repeated.finished) throw Error('Recovery regression stage did not finish.')
  expect(repeated.ticks).toBe(single.ticks)
  expect(repeated.timeMicros).toBe(single.timeMicros)
  expect(repeated.frames).toEqual(single.frames)
  const cuts = single.frames.filter(frame => frame.cut)
  expect(cuts).toHaveLength(1)
  expect(cuts[0]?.t).toBeCloseTo(60 / 60, 9)
  const resetIndex = single.frames.findIndex(frame => frame.cut)
  expect(single.frames[resetIndex - 1]?.t).toBeCloseTo(1 - 0.000001, 9)
})


it('binds official Cup settings and attempt identity while preserving the legacy proof hash', async () => {
  const { createRaceProofSession, raceProofHash, verifyRaceProof } = await import(compiled)
  const { simulateReplay } = await import(engine) as { simulateReplay(c: string, s: ReplaySetup, inputs: unknown): Promise<ReplayOutcome> }
  const source = JSON.parse(track).track
  const content = JSON.stringify({ ...source, id: `official-event-${'a'.repeat(64)}`, origin: 'seeded', lighting: 'day' })
  const cup = { attemptId: 'b21e4d60-4cb9-4da5-9dcb-2bd776086e55', revision: digest('cup'), roundIndex: 0, lighting: 'night' as const, weather: 'snowstorm' as const }
  const session = await createRaceProofSession('111', digest('track'), digest(content), { car: 'blue', laps: 1, cup }, now)
  const result = await simulateReplay(content, session.setup, [[3600, 0, 1, 0, 0]])
  expect(result.finished).toBe(true)
  if (!result.finished) throw new Error(result.reason)
  const controls = [[result.ticks, 0, 1, 0, 0]] as const
  const raw = JSON.stringify({ version: 1, sessionId: session.sessionId, controls })
  const verified = await verifyRaceProof(session, '111', content, raw, now + 60_000)
  expect(verified.frames).toEqual(result.frames)
  expect(verified.proofHash).toBe(raceProofHash(session, controls))
  for (const change of [{ roundIndex: 1 }, { lighting: 'day' as const }, { weather: 'clear' as const }, { revision: digest('other cup') }, { attemptId: 'a21e4d60-4cb9-4da5-9dcb-2bd776086e55' }]) {
    expect(raceProofHash({ ...session, setup: { ...session.setup, cup: { ...cup, ...change } } }, controls)).not.toBe(verified.proofHash)
  }
  const legacy = { ...session, setup: { car: session.setup.car, laps: 1, seed: session.setup.seed } }
  expect(raceProofHash(legacy, controls)).toBe(digest(JSON.stringify([1, legacy.sessionId, legacy.userId, legacy.trackId,
    legacy.physicsVersion, legacy.revision, legacy.setup.car, legacy.setup.laps, legacy.setup.seed, controls])))
  await expect(createRaceProofSession('111', digest('track'), digest(content), { car: 'blue', laps: 6, cup }, now)).rejects.toThrow('Invalid race session')
})

it('binds immutable Cup tuning to server proof identity and simulates its actual physics', async () => {
  const { createRaceProofSession, replayBuildIdentity, raceProofHash, verifyRaceProof } = await import(compiled)
  const { simulateReplay } = await import(engine) as { simulateReplay(c: string, s: ReplaySetup, inputs: unknown): Promise<ReplayOutcome> }
  const content = JSON.stringify({ ...JSON.parse(track).track, id: `official-event-${'a'.repeat(64)}`, origin: 'seeded', lighting: 'day' })
  const cup = { attemptId: 'b21e4d60-4cb9-4da5-9dcb-2bd776086e55', revision: digest('tuned cup'), roundIndex: 0, lighting: 'day' as const, weather: 'clear' as const }
  const playerTuning = { revision: PLAYER_TUNING_REVISION, allocation: { speed: 8, acceleration: 8, handling: 3, braking: 3, offroad: 3 } }
  const session = await createRaceProofSession('111', digest('track'), digest(content), { car: 'blue', laps: 1, cup, playerTuning }, now)
  const stock = { ...session, setup: { car: session.setup.car, laps: 1, seed: session.setup.seed, cup } }
  const tunedResult = await simulateReplay(content, session.setup, [[3600, 0, 1, 0, 0]])
  const stockResult = await simulateReplay(content, stock.setup, [[3600, 0, 1, 0, 0]])
  expect(tunedResult.finished && stockResult.finished).toBe(true)
  if (!tunedResult.finished || !stockResult.finished) throw new Error('Cup stage did not finish.')
  expect(tunedResult.ticks).toBeLessThan(stockResult.ticks)
  const controls = [[tunedResult.ticks, 0, 1, 0, 0]] as const
  const raw = JSON.stringify({ version: 1, sessionId: session.sessionId, controls })
  const verified = await verifyRaceProof(session, '111', content, raw, now + 60_000)
  expect(verified.category.build).toBe(replayBuildIdentity(session.setup))
  expect(verified.category.build).not.toBe('stock')
  expect(verified.frames).toEqual(tunedResult.frames)
  expect(verified.proofHash).not.toBe(raceProofHash(stock, controls))
  expect(raceProofHash(stock, controls)).toBe(digest(JSON.stringify([1, stock.sessionId, stock.userId, stock.trackId,
    stock.physicsVersion, stock.revision, stock.setup.car, stock.setup.laps, stock.setup.seed, 'weekly-cup-v1',
    cup.attemptId, cup.revision, cup.roundIndex, cup.lighting, cup.weather, controls])))
  const changed = { ...session.setup, playerTuning: { ...playerTuning, allocation: { ...playerTuning.allocation, speed: 7, braking: 4 } } }
  expect(raceProofHash({ ...session, setup: changed }, controls)).not.toBe(verified.proofHash)
  const { cup: _cup, ...ranked } = session.setup
  expect(decodeReplaySetup(ranked)).toBeUndefined()
  for (const invalid of [null, { ...playerTuning, extra: 1 }, { ...playerTuning, allocation: { ...playerTuning.allocation, speed: 10 } },
    { ...playerTuning, revision: 'future' }, { ...playerTuning, allocation: { ...playerTuning.allocation, speed: 1.5 } }]) {
    expect(decodeReplaySetup({ ...session.setup, playerTuning: invalid })).toBeUndefined()
  }
  await expect(verifyRaceProof(session, '111', content, JSON.stringify({ version: 1, sessionId: session.sessionId, controls, playerTuning }), now + 60_000)).rejects.toThrow('envelope')
})

it('runs the exact archived Cup verifier while ranked sessions remain on the live build', async () => {
  const { createRaceProofSession, physicsVersion, verifyRaceProof } = await import(compiled)
  const directory = new URL('./cup-verifiers/', engine)
  const source = 'export function simulateReplay() { return { finished: true, ticks: 1, timeMicros: 123456, frames: [], routeKind: "circuit", direction: "forward" } }'
  const pinned = digest(source)
  const path = new URL(`${pinned}.mjs`, directory)
  const created = await mkdir(directory, { recursive: true })
  const cup = { attemptId: 'b21e4d60-4cb9-4da5-9dcb-2bd776086e55', revision: digest('cup'), roundIndex: 0, lighting: 'day', weather: 'clear' }
  const setup = { car: 'blue', laps: 1, cupPhysicsVersion: pinned }
  const issue = () => createRaceProofSession('111', digest('track'), digest(track), { ...setup, cup }, now)
  try {
    await expect(issue()).rejects.toMatchObject({ code: 'ENOENT' })
    await writeFile(path, 'throw new Error("Must never import modified code")', { flag: 'wx' })
    await expect(issue()).rejects.toThrow('does not match its original build')
    await writeFile(path, source)
    const session = await issue()
    expect(session.physicsVersion).toBe(pinned)
    expect(session.setup).not.toHaveProperty('cupPhysicsVersion')
    const proof = JSON.stringify({ version: 1, sessionId: session.sessionId, controls: [[1, 0, 1, 0, 0]] })
    await expect(verifyRaceProof(session, '111', track, proof, now + 1000)).resolves.toMatchObject({
      timeMicros: 123456, category: { physicsVersion: pinned },
    })
    const ranked = await createRaceProofSession('111', digest('track'), digest(track), setup, now)
    const liveDigest = createHash('sha256').update(await readFile(new URL(engine))).digest('hex')
    expect(await physicsVersion()).toBe(liveDigest)
    expect(ranked.physicsVersion).toBe(liveDigest)
    await expect(verifyRaceProof({ ...ranked, physicsVersion: pinned }, '111', track, proof, now + 1000))
      .rejects.toThrow('Race physics version changed')
  } finally {
    await rm(path, { force: true })
    if (created) await rmdir(directory)
  }
})

it('compiles a paired road in the packaged verifier and rejects a shortcut across a gate', async () => {
  const { simulateReplay } = await import(engine)
  const { splitStage } = await import('../../../../tests/fixtures/splitStage.js')
  const { serializeTrack } = await import('../../../../src/infrastructure/export/trackExport.js')
  const stage = splitStage()
  const setup: ReplaySetup = { car: 'blue', laps: 1, seed: 123 }
  const inputs = [[3600, 0, 1, 0, 0]]
  const { content } = serializeTrack(stage)
  const first = await simulateReplay(content, setup, inputs)
  expect(first).toMatchObject({ finished: true })
  expect(await simulateReplay(content, setup, inputs)).toEqual(first)
  // Recorded once from a real solo run steering onto the alternate every 12 ticks.
  const steering = [0.52, 0.4, 0.15, -0.06, -0.16, -0.16, -0.1, -0.02, -0.11, -0.37, -0.44, -0.24,
    0.13, 0.25, 0.12, 0.01, 0.15, 0.34, 0.38, 0.21, -0.06, -0.1, 0.07, 0.05, -0.23, -0.51, -0.37,
    0.12, 0.37, 0.12, -0.3, -0.29, 0.15]
  const alternate = await simulateReplay(content, setup, steering.map(turn => [12, turn, 1, 0, 0]))
  expect(alternate).toMatchObject({ finished: true, ticks: 393 })
  expect(alternate.frames.some((frame: { y: number }) => frame.y < -140)).toBe(true)
  const invalid = serializeTrack({ ...stage, recoveryCheckpoints: [0.5] })
  expect(await simulateReplay(invalid.content, setup, inputs)).toMatchObject({ finished: false })
})

it('keeps cosmetic paint and editor brush presets out of the packaged physics verifier', async () => {
  const verifier = await readFile(new URL(engine), 'utf8')
  const { GRASS_MATERIALS, TEXTURE_SIZES } = await import('../../../../src/domain/track/texturePaint.js')
  expect(verifier).not.toMatch(/texturePaint|textureBrush|textureExpansion/)
  for (const { label } of GRASS_MATERIALS) expect(verifier).not.toContain(JSON.stringify(label))
  for (const { radius, label } of TEXTURE_SIZES) {
    expect(verifier).not.toMatch(new RegExp(`radius:\\s*${radius},\\s*label:\\s*"${label}"`))
  }
})
