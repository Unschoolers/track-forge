import { decodeGhostRaceConditions, LEGACY_GHOST_CONDITIONS, type GhostRaceConditions } from '../race/ghostRaceConditions.js'
import { isRaceLapCount, type RaceLapCount } from '../race/raceLaps.js'
import { isCarId, type CarId } from '../carId.js'
import { decodeGhostAppearance, type GhostAppearance } from '../race/ghostAppearance.js'

export interface CreatorGhostChallenge {
  readonly car: CarId
  readonly laps: RaceLapCount
  readonly conditions?: GhostRaceConditions
  readonly appearance?: GhostAppearance
  readonly time: number
  readonly frames: readonly {
    readonly t: number
    readonly x: number
    readonly y: number
    readonly angle: number
    readonly z: number
    readonly structureRunId: string | null
    readonly cut?: boolean
  }[]
  readonly splits?: readonly number[]
}

/** A half-millisecond difference is the existing results tie tolerance. */
export function beatsGhost(time: number, target: number): boolean {
  return Number.isFinite(time) && Number.isFinite(target) && time > 0 && target - time >= 0.0005
}

export const MAX_CREATOR_GHOST_FRAMES = 3_000
export const MAX_CREATOR_GHOST_SPLITS = 1_200
export const MAX_CREATOR_GHOST_SECONDS = 86_400

function object(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined
}

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

/** External challenge data is untrusted and must stay within replay/storage bounds. */
export function decodeCreatorGhostChallenge(value: unknown): CreatorGhostChallenge | undefined {
  const input = object(value)
  if (!input || !validChallengeHeader(input)) return undefined
  const conditions = decodeGhostRaceConditions(input.conditions)
  if (input.conditions !== undefined && !conditions) return undefined
  const appearance = decodeGhostAppearance(input.appearance, input.car)
  if (input.appearance !== undefined && !appearance) return undefined
  const frames = decodeChallengeFrames(input.frames, input.time)
  if (!frames) return undefined
  const splits = decodeChallengeSplits(input.splits, input.time)
  if (splits === null) return undefined
  return { car: input.car, laps: input.laps, time: input.time, frames,
    ...(splits ? { splits } : {}), ...(conditions ? { conditions } : {}), ...(appearance ? { appearance } : {}) }
}

function validChallengeHeader(input: Record<string, unknown>): input is Record<string, unknown> & {
  car: CarId; laps: RaceLapCount; time: number; frames: unknown
} {
  return isCarId(input.car) && isRaceLapCount(input.laps) && finite(input.time) && input.time > 0 &&
    input.time <= MAX_CREATOR_GHOST_SECONDS && Array.isArray(input.frames) && input.frames.length >= 2 &&
    input.frames.length <= MAX_CREATOR_GHOST_FRAMES
}

function decodeChallengeFrames(raw: unknown, time: number): CreatorGhostChallenge['frames'] | undefined {
  if (!Array.isArray(raw)) return undefined
  const frames: CreatorGhostChallenge['frames'][number][] = []
  for (let index = 0; index < raw.length; index++) {
    const frame = object(raw[index])
    const structureRunId = frame?.structureRunId
    if (structureRunId !== null && (typeof structureRunId !== 'string' || structureRunId.length > 96)) return undefined
    if (!validChallengeFrame(frame, index, frames, time)) return undefined
    frames.push({
      t: frame.t, x: frame.x, y: frame.y, angle: frame.angle, z: frame.z,
      structureRunId: structureRunId ?? null,
      ...(frame.cut === true ? { cut: true } : {}),
    })
  }
  return frames.at(-1)?.t === time ? frames : undefined
}

function validChallengeFrame(frame: Record<string, unknown> | undefined, index: number,
  frames: CreatorGhostChallenge['frames'][number][], time: number): frame is Record<string, unknown> & {
    t: number; x: number; y: number; angle: number; z: number
  } {
  if (!frame || !finite(frame.t) || !finite(frame.x) || !finite(frame.y) || !finite(frame.angle) || !finite(frame.z)) return false
  return Math.abs(frame.angle) <= 1_000_000 && Math.abs(frame.z) <= 1_000_000 && frame.t >= 0 && frame.t <= time &&
    Math.abs(frame.x) <= 10_000_000 && Math.abs(frame.y) <= 10_000_000 &&
    (frame.cut === undefined || typeof frame.cut === 'boolean') &&
    (index === 0 ? frame.t === 0 : frame.t > (frames[index - 1]?.t ?? -1))
}

function decodeChallengeSplits(raw: unknown, time: number): number[] | null | undefined {
  if (raw === undefined) return undefined
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_CREATOR_GHOST_SPLITS) return null
  const splits: number[] = []
  for (let index = 0; index < raw.length; index++) {
    const split = raw[index]
    if (!finite(split) || split <= 0 || split > time || (index > 0 && split < (splits[index - 1] ?? 0))) return null
    splits.push(split)
  }
  return splits
}

export function isCreatorGhostChallenge(value: unknown): value is CreatorGhostChallenge {
  return decodeCreatorGhostChallenge(value) !== undefined
}

/** Garage tuning is intentionally excluded. */
export function matchesChallengeSettings(target: CreatorGhostChallenge, reply: CreatorGhostChallenge): boolean {
  if (target.car !== reply.car || target.laps !== reply.laps) return false
  if (target.conditions && !reply.conditions) return false
  const expected = target.conditions ?? LEGACY_GHOST_CONDITIONS
  const actual = reply.conditions ?? LEGACY_GHOST_CONDITIONS
  return expected.difficulty === actual.difficulty && expected.lighting === actual.lighting && expected.weather === actual.weather
}
