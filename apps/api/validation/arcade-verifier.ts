import { parentPort, workerData } from 'node:worker_threads'
import { preparePlayground } from '@/application/playground/prepare'
import { TERRAIN_LIMITS } from '@/domain/config'
import { normalizeRouteKind, type Track, type Vector2 } from '@/domain/model'
import { MAX_ARCADE_LEVEL_BYTES, type ArcadeScore } from '@/domain/playground/arcade'
import { isPlaygroundRules } from '@/domain/playground/levels'
import type { PlaygroundLevel, PlaygroundProgress, PlaygroundRules } from '@/domain/playground/model'
import { ARCADE_BUILD, ARCADE_PROOF_VERSION, scoreableArcadeRun } from '@/domain/playground/proof'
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
import { ARCADE_WORKER, type ArcadeWorkerJob, type ArcadeWorkerReply, type ValidatedArcadeLevel } from '../src/arcade/arcadeWorker'

const MAX_TREES = 5_000
const MAX_WORLD_COORDINATE = 10_000_000
const MILLISECONDS_PER_SECOND = 1_000
const PROOF_FIELDS = 2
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
  switch (rules.kind) {
    case 'coin-rush': return { kind: rules.kind, coins: rules.coins.map(({ x, y }) => ({ x, y })) }
    case 'precision-jump': return { kind: rules.kind, target: { x: rules.target.x, y: rules.target.y } }
    case 'time-bomb': return { kind: rules.kind, seconds: rules.seconds, bonus: rules.bonus }
  }
}

function decodeLevel(value: unknown): PlaygroundLevel | undefined {
  if (!record(value) || !isPlaygroundRules(value.rules)) return
  const rules = cleanRules(value.rules)
  const track = decodedArcadeTrack(value.track, rules.kind)
  if (track) return { track, rules }
}

function spawn(level: PlaygroundLevel): RaceState | undefined {
  const geometry = new TrackGeometryService()
  const prepared = preparePlayground(level, ARCADE_BUILD, geometry)
  if ('error' in prepared) return
  const { track, setup } = prepared
  const routeKind = normalizeRouteKind(track.routeKind)
  const created = createRace({ path: geometry.get(track).path, routeKind, startRatio: track.start?.ratio,
    reversed: routeKind === 'point-to-point' ? false : track.start?.reversed,
    recoveryCheckpoints: track.recoveryCheckpoints, playerCar: setup.car, difficulty: setup.difficulty, laps: setup.laps })
  return { ...created, vehicles: created.vehicles.filter(vehicle => vehicle.player), phase: 'running', countdown: 0 }
}

function withinRunBudget(rules: PlaygroundRules, state: RaceState): boolean {
  if (rules.kind !== 'time-bomb') return true
  const longestFuse = rules.seconds + rules.bonus * (state.timingGates?.length ?? 0)
  return longestFuse <= MAX_REPLAY_TICKS * RACE_TICK_SECONDS
}

export function validateArcadeLevel(value: unknown): ValidatedArcadeLevel | null {
  const level = decodeLevel(value)
  if (!level) return null
  const encoded = { track: encodeStoredCourse(level.track), rules: level.rules }
  if (Buffer.byteLength(JSON.stringify(encoded), 'utf8') > MAX_ARCADE_LEVEL_BYTES) return null
  const state = spawn(level)
  if (!state || !withinRunBudget(level.rules, state)) return null
  return { kind: level.rules.kind, level: encoded }
}

function arcadeControls(value: unknown): ReturnType<typeof decodeControls> | undefined {
  if (!record(value) || value.version !== ARCADE_PROOF_VERSION || Object.keys(value).length !== PROOF_FIELDS) return
  try {
    const tape = decodeControls(value.controls)
    if (tape.controls.every(([, , , , recover]) => recover === 0)) return tape
  } catch (error) {
    if (!(error instanceof Error)) throw error
    // The shared controls decoder rejects malformed shape, values and tick budgets.
    return undefined
  }
}

function toMilliseconds(seconds: number): number {
  return Math.round(seconds * MILLISECONDS_PER_SECOND)
}

function score(rules: PlaygroundRules, progress: PlaygroundProgress, state: RaceState, lastPickup: number): ArcadeScore | null {
  if (!scoreableArcadeRun(rules, progress)) return null
  switch (rules.kind) {
    case 'coin-rush': return { count: progress.count, timeMs: toMilliseconds(lastPickup), distance: 0 }
    case 'precision-jump': return progress.distance === undefined ? null
      : { count: 0, timeMs: toMilliseconds(state.elapsed), distance: progress.distance }
    case 'time-bomb': {
      const finishedAt = state.vehicles[0]?.finishedAt
      return typeof finishedAt === 'number' && Number.isFinite(finishedAt)
        ? { count: 0, timeMs: toMilliseconds(finishedAt), distance: 0 } : null
    }
  }
}

function replay(level: PlaygroundLevel, initial: RaceState, { controls, ticks }: ReturnType<typeof decodeControls>): ArcadeScore | null {
  const game = createPlaygroundRun(level.rules)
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
      if (progress.outcome) return state.tick === ticks ? score(level.rules, progress, state, lastPickup) : null
    }
  }
  return null
}

export function verifyArcadeProof(value: unknown, proof: unknown): ArcadeScore | null {
  const tape = arcadeControls(proof)
  if (!tape) return null
  const level = decodeLevel(value)
  if (!level) return null
  const state = spawn(level)
  return state && withinRunBudget(level.rules, state) ? replay(level, state, tape) : null
}

function perform(job: ArcadeWorkerJob): ArcadeWorkerReply {
  return job.kind === 'validate'
    ? { kind: 'validate', result: validateArcadeLevel(job.level) }
    : { kind: 'verify', result: verifyArcadeProof(job.level, job.proof) }
}

if (parentPort && workerData === ARCADE_WORKER) {
  const port = parentPort
  port.once('message', (job: ArcadeWorkerJob) => port.postMessage(perform(job)))
}
