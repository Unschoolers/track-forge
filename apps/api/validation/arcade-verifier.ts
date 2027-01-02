import { parentPort, workerData } from 'node:worker_threads'
import { preparePlayground } from '@/application/playground/prepare'
import { TERRAIN_LIMITS } from '@/domain/config'
import { normalizeRouteKind, type Track, type Vector2 } from '@/domain/model'
import { resolvePlayerTuning } from '@/domain/race/playerTuning'
import { MAX_ARCADE_LEVEL_BYTES, validArcadeBuild, type ArcadeBuild, type ArcadeScore } from '@/domain/playground/arcade'
import { isPlaygroundRules } from '@/domain/playground/levels'
import { hasCoinFinish, PLAYGROUND_SECONDS, totalFuse, type PlaygroundLevel, type PlaygroundProgress, type PlaygroundRules } from '@/domain/playground/model'
import { ARCADE_BUILD, BUILD_ARCADE_PROOF_VERSION, COIN_DEADLINE_PROOF_VERSION, COIN_FINISH_PROOF_VERSION,
  LEGACY_ARCADE_PROOF_VERSION, type ArcadeProofVersion, scoreableArcadeRun } from '@/domain/playground/proof'
import { ARCADE_COIN_PERCENT, ARCADE_FUSE_SECONDS } from '@/domain/progression/featuredQuests'
import { createPlaygroundRun } from '@/domain/playground/run'
import { RACE_TICK_SECONDS } from '@/domain/race/raceEngine'
import { createRace } from '@/domain/race/raceFactory'
import type { RaceState } from '@/domain/race/raceState'
import { decodeControls, MAX_REPLAY_TICKS, replayRandom } from '@/domain/race/replayContract'
import { MAX_ROAD_CONTROL_LENGTH, roadControlLength } from '@/domain/track/roadLength'
import { MAX_ROAD_CONTROLS } from '@/domain/track/roadSplitLimits'
import { encodeStoredCourse, unpackStoredCourse } from '@/domain/track/splitStorage'
import { decodeTrack } from '@/domain/track/trackCodec'
import { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { ARCADE_WORKER, type ArcadeWorkerJob, type ArcadeWorkerReply, type ValidatedArcadeLevel, type VerifiedArcadeRun } from '../src/arcade/arcadeWorker'

const MAX_TREES = 5_000
const MAX_WORLD_COORDINATE = 10_000_000
const MILLISECONDS_PER_SECOND = 1_000
const FULL_PERCENT = 100
const LEGACY_FIELDS = 2
const BUILD_FIELDS = 3
const STOCK_BLUE = { car: ARCADE_BUILD.car }
const PRIVATE_TRACK_FIELDS = ['creator', 'creatorChallenge', 'inboxCourse', 'inboxChallengeOrigin',
  'origin', 'raceRevision', 'shortCode', 'signedChallengeSource', 'signedSource', 'tags'] as const

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function worldPosition({ x, y }: Vector2): boolean {
  return Math.abs(x) <= MAX_WORLD_COORDINATE && Math.abs(y) <= MAX_WORLD_COORDINATE
}

function boundedTrackArrays(track: Record<string, unknown>): boolean {
  return Array.isArray(track.points) && track.points.length <= MAX_ROAD_CONTROLS &&
    Array.isArray(track.trees) && track.trees.length <= MAX_TREES &&
    record(track.terrain) && Array.isArray(track.terrain.cells) && track.terrain.cells.length <= TERRAIN_LIMITS.maximumCells
}

function decodedArcadeTrack(value: unknown, kind: PlaygroundRules['kind']): Track | undefined {
  const unpacked = unpackStoredCourse(value)
  if (!record(unpacked) || !boundedTrackArrays(unpacked)) return
  const input: Record<string, unknown> = { ...unpacked, id: `arcade-${kind}`, createdAt: 0, updatedAt: 0 }
  for (const key of PRIVATE_TRACK_FIELDS) delete input[key]
  const track = decodeTrack(input, 0)
  if (!track?.points.every(worldPosition) || !track.trees.every(worldPosition)) return
  if (roadControlLength(track) <= MAX_ROAD_CONTROL_LENGTH) return track
}

function cleanRules(rules: PlaygroundRules): PlaygroundRules {
  const time = rules.seconds === undefined ? {} : { seconds: rules.seconds }
  switch (rules.kind) {
    case 'coin-rush': return { kind: rules.kind, ...time, coins: rules.coins.map(({ x, y, scale }) => ({ x, y, ...(scale === undefined ? {} : { scale }) })) }
    case 'precision-jump': return { kind: rules.kind, ...time, target: { x: rules.target.x, y: rules.target.y,
      ...(rules.target.scale === undefined ? {} : { scale: rules.target.scale }) } }
    case 'time-bomb': return { kind: rules.kind, seconds: rules.seconds, bonus: rules.bonus,
      ...(rules.gateSeconds ? { gateSeconds: [...rules.gateSeconds] } : {}) }
  }
}

function decodeLevel(value: unknown): PlaygroundLevel | undefined {
  if (!record(value) || !isPlaygroundRules(value.rules)) return
  const rules = cleanRules(value.rules)
  const track = decodedArcadeTrack(value.track, rules.kind)
  if (track) return { track, rules }
}

function spawn(level: PlaygroundLevel, build: ArcadeBuild): RaceState | undefined {
  const geometry = new TrackGeometryService()
  const prepared = preparePlayground(level, { car: build.car, difficulty: ARCADE_BUILD.difficulty }, geometry)
  if ('error' in prepared) return
  const { track, setup } = prepared
  const routeKind = normalizeRouteKind(track.routeKind)
  const created = createRace({ path: geometry.get(track).path, routeKind, startRatio: track.start?.ratio,
    reversed: routeKind === 'point-to-point' ? false : track.start?.reversed,
    ...(build.playerTuning ? { playerPhysics: resolvePlayerTuning(build.car, build.playerTuning) } : {}),
    recoveryCheckpoints: track.recoveryCheckpoints, playerCar: setup.car, difficulty: setup.difficulty, laps: setup.laps })
  return { ...created, vehicles: created.vehicles.filter(vehicle => vehicle.player), phase: 'running', countdown: 0 }
}

function withinRunBudget(rules: PlaygroundRules, state: RaceState): boolean {
  const limit = rules.kind === 'time-bomb'
    ? totalFuse(rules, state.timingGates?.length ?? 0)
    : rules.seconds ?? PLAYGROUND_SECONDS
  return limit <= MAX_REPLAY_TICKS * RACE_TICK_SECONDS
}

export function validateArcadeLevel(value: unknown): ValidatedArcadeLevel | null {
  const level = decodeLevel(value)
  if (!level) return null
  const encoded = { track: encodeStoredCourse(level.track), rules: level.rules }
  if (Buffer.byteLength(JSON.stringify(encoded), 'utf8') > MAX_ARCADE_LEVEL_BYTES) return null
  const state = spawn(level, STOCK_BLUE)
  if (!state || !withinRunBudget(level.rules, state)) return null
  return { kind: level.rules.kind, level: encoded }
}

type ArcadeTape = ReturnType<typeof decodeControls> & { version: ArcadeProofVersion; build: ArcadeBuild }

function replayBuild(value: Record<string, unknown>): ArcadeBuild | undefined {
  const fields = Object.keys(value).length
  if (value.version === LEGACY_ARCADE_PROOF_VERSION) return fields === LEGACY_FIELDS ? STOCK_BLUE : undefined
  const build = value.build
  if (fields !== BUILD_FIELDS || !validArcadeBuild(build)) return
  if (Object.keys(build).some(key => key !== 'car' && key !== 'playerTuning')) return
  return { car: build.car, ...(build.playerTuning ? { playerTuning: build.playerTuning } : {}) }
}

function arcadeControls(value: unknown): ArcadeTape | undefined {
  if (!record(value)) return
  const build = replayBuild(value)
  if (!build) return
  const version = value.version
  if (version !== LEGACY_ARCADE_PROOF_VERSION && version !== BUILD_ARCADE_PROOF_VERSION &&
      version !== COIN_FINISH_PROOF_VERSION && version !== COIN_DEADLINE_PROOF_VERSION) return
  try {
    const tape = decodeControls(value.controls)
    if (tape.controls.every(([, , , , recover]) => recover === 0)) return { ...tape, version, build }
  } catch (error) {
    if (!(error instanceof Error)) throw error
    // The shared controls decoder rejects malformed shape, values and tick budgets.
    return undefined
  }
}

function toMilliseconds(seconds: number): number {
  return Math.round(seconds * MILLISECONDS_PER_SECOND)
}

function score(rules: PlaygroundRules, progress: PlaygroundProgress, state: RaceState, lastPickup: number, build: ArcadeBuild): ArcadeScore | null {
  if (!scoreableArcadeRun(rules, progress)) return null
  switch (rules.kind) {
    case 'coin-rush': return { ...build, count: progress.count, timeMs: toMilliseconds(lastPickup), distance: 0 }
    case 'precision-jump': return progress.distance === undefined ? null
      : { ...build, count: 0, timeMs: toMilliseconds(state.elapsed), distance: progress.distance }
    case 'time-bomb': {
      const finishedAt = state.vehicles[0]?.finishedAt
      return typeof finishedAt === 'number' && Number.isFinite(finishedAt)
        ? { ...build, count: 0, timeMs: toMilliseconds(finishedAt), distance: 0 } : null
    }
  }
}

function earnedMedal(rules: PlaygroundRules, progress: PlaygroundProgress): boolean {
  switch (rules.kind) {
    case 'coin-rush': return progress.count * FULL_PERCENT >= rules.coins.length * ARCADE_COIN_PERCENT
    case 'precision-jump': return progress.outcome === 'complete'
    case 'time-bomb': return progress.remaining >= ARCADE_FUSE_SECONDS
  }
}

function verifiedScore(rules: PlaygroundRules, progress: PlaygroundProgress, state: RaceState, lastPickup: number, build: ArcadeBuild): VerifiedArcadeRun | null {
  const result = score(rules, progress, state, lastPickup, build)
  if (!result) return null
  return { score: result, evidence: { kind: rules.kind, medal: earnedMedal(rules, progress) } }
}

function replay(level: PlaygroundLevel, initial: RaceState, { controls, ticks, version, build }: ArcadeTape): VerifiedArcadeRun | null {
  const game = createPlaygroundRun(level.rules, version, hasCoinFinish(level))
  const random = replayRandom(ARCADE_BUILD.seed)
  let state = initial
  let collected = 0
  let lastPickup = 0
  for (const [count, steering, throttle, braking] of controls) {
    const input = { steering, throttle, braking: braking === 1 }
    for (let index = 0; index < count; index++) {
      state = game.step(state, input, RACE_TICK_SECONDS, random).state
      const progress = game.read()
      if (progress.count > collected) {
        lastPickup = state.elapsed
        collected = progress.count
      }
      if (progress.outcome) {
        return state.tick === ticks ? verifiedScore(level.rules, progress, state, lastPickup, build) : null
      }
    }
  }
  return null
}

function legacyClock(rules: PlaygroundRules): boolean {
  if (rules.kind === 'time-bomb') return rules.gateSeconds === undefined
  return (rules.seconds ?? PLAYGROUND_SECONDS) === PLAYGROUND_SECONDS
}

export function verifyArcadeRun(value: unknown, proof: unknown): VerifiedArcadeRun | null {
  const tape = arcadeControls(proof)
  if (!tape) return null
  const level = decodeLevel(value)
  if (!level) return null
  if (tape.version === LEGACY_ARCADE_PROOF_VERSION && !legacyClock(level.rules)) return null
  if (tape.version === COIN_FINISH_PROOF_VERSION && !hasCoinFinish(level)) return null
  if (tape.version === COIN_DEADLINE_PROOF_VERSION && level.rules.kind !== 'coin-rush') return null
  const state = spawn(level, tape.build)
  return state && withinRunBudget(level.rules, state) ? replay(level, state, tape) : null
}

// Keep the packaged score-only verification entry compatible with existing callers.
export function verifyArcadeProof(value: unknown, proof: unknown): ArcadeScore | null {
  return verifyArcadeRun(value, proof)?.score ?? null
}

function perform(job: ArcadeWorkerJob): ArcadeWorkerReply {
  return job.kind === 'validate'
    ? { kind: 'validate', result: validateArcadeLevel(job.level) }
    : { kind: 'verify', result: verifyArcadeRun(job.level, job.proof) }
}

if (parentPort && workerData === ARCADE_WORKER) {
  const port = parentPort
  port.once('message', (job: ArcadeWorkerJob) => port.postMessage(perform(job)))
}
