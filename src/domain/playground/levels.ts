import { FUSE, MAX_COINS, OBJECTIVE_SCALE, PLAYGROUND_TIME_LIMIT, type ObjectivePoint, type PlaygroundLevel, type PlaygroundRules } from './model'
import { asTrackId, type TrackPoint } from '@/domain/model'
import type { TrackEnvironmentId } from '@/domain/track/trackEnvironment'
import { MAX_RECOVERY_CHECKPOINTS } from '@/domain/track/recoveryCheckpoints'
import { EMPTY_TERRAIN } from '@/domain/terrain/terrainField'

const MAX_OBJECTIVE_COORDINATE = 10_000_000
const LEVEL_TIME = 1

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isCoordinate(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= MAX_OBJECTIVE_COORDINATE
}

function isObjectivePoint(value: unknown): value is ObjectivePoint {
  if (!isRecord(value) || !isCoordinate(value.x) || !isCoordinate(value.y)) return false
  return value.scale === undefined || (typeof value.scale === 'number' && Number.isFinite(value.scale) &&
    value.scale >= OBJECTIVE_SCALE.min && value.scale <= OBJECTIVE_SCALE.max)
}

function boundedInteger(value: unknown, minimum: number, maximum: number): boolean {
  return typeof value === 'number' && Number.isInteger(value) && value >= minimum && value <= maximum
}

function validFuse(rules: Record<string, unknown>): boolean {
  if (!boundedInteger(rules.bonus, 1, FUSE.maxBonus)) return false
  const grants = rules.gateSeconds
  if (grants === undefined) return boundedInteger(rules.seconds, FUSE.min, FUSE.max)
  return boundedInteger(rules.seconds, PLAYGROUND_TIME_LIMIT.min, PLAYGROUND_TIME_LIMIT.max) &&
    Array.isArray(grants) && grants.length > 0 && grants.length <= MAX_RECOVERY_CHECKPOINTS &&
    Array.from(grants).every(seconds => boundedInteger(seconds, PLAYGROUND_TIME_LIMIT.min, PLAYGROUND_TIME_LIMIT.max))
}

export function isPlaygroundRules(value: unknown): value is PlaygroundRules {
  if (!isRecord(value)) return false
  const rules = value
  if ('unplaced' in rules) return false
  if (rules.kind === 'time-bomb') return validFuse(rules)
  if (rules.seconds !== undefined && !boundedInteger(rules.seconds, PLAYGROUND_TIME_LIMIT.min, PLAYGROUND_TIME_LIMIT.max)) return false
  if (rules.kind === 'precision-jump') return isObjectivePoint(rules.target)
  if (rules.kind !== 'coin-rush' || !Array.isArray(rules.coins) || rules.coins.length < 1 || rules.coins.length > MAX_COINS) return false
  return Array.from(rules.coins).every(isObjectivePoint)
}

export function isDraftRules(value: unknown): value is PlaygroundRules {
  if (isPlaygroundRules(value)) return true
  if (!isRecord(value)) return false
  const rules = value
  if (rules.seconds !== undefined && !boundedInteger(rules.seconds, PLAYGROUND_TIME_LIMIT.min, PLAYGROUND_TIME_LIMIT.max)) return false
  if (rules.kind === 'coin-rush') return !('unplaced' in rules) && Array.isArray(rules.coins) && rules.coins.length === 0
  return rules.kind === 'precision-jump' && rules.unplaced === true && isObjectivePoint(rules.target)
}

export function objectivePoints(rules: PlaygroundRules): readonly ObjectivePoint[] {
  switch (rules.kind) {
    case 'time-bomb': return []
    case 'coin-rush': return rules.coins
    case 'precision-jump': return [rules.target]
  }
}

const GATE = { early: .24, middle: .5, late: .76, straight: .45 }
type CourseCatalog = {
  [Kind in PlaygroundRules['kind']]: {
    points: readonly Omit<TrackPoint, 'surface'>[]
    recoveryCheckpoints: readonly number[]
    rules: Extract<PlaygroundRules, { kind: Kind }>
  }
}

const STARTERS = {
  'time-bomb': {
    points: [{ x: 0, y: 0 }, { x: 230, y: 0 }, { x: 420, y: 90 }, { x: 610, y: 90 }, { x: 800, y: 0 }, { x: 1080, y: 0 }],
    recoveryCheckpoints: [GATE.early, GATE.middle, GATE.late],
    rules: { kind: 'time-bomb', seconds: FUSE.initial, bonus: FUSE.bonus },
  },
  'coin-rush': {
    points: [{ x: 0, y: 150 }, { x: 360, y: 150 }, { x: 720, y: 150 }, { x: 1080, y: 150 }],
    recoveryCheckpoints: [GATE.straight],
    rules: { kind: 'coin-rush', coins: [
      { x: 140, y: 150 }, { x: 330, y: 158 }, { x: 520, y: 144 }, { x: 860, y: 250 }, { x: 1040, y: 280 },
    ] },
  },
  'precision-jump': {
    points: [
      { x: 0, y: 0 }, { x: 280, y: 0 }, { x: 520, y: 0 }, { x: 820, y: 0, structure: 'jump' }, { x: 1100, y: 0 }, { x: 1400, y: 0 },
    ],
    recoveryCheckpoints: [GATE.straight],
    rules: { kind: 'precision-jump', target: { x: 1290, y: -24 } },
  },
} satisfies CourseCatalog

export function starterLevel(kind: PlaygroundRules['kind'], environmentId: TrackEnvironmentId): PlaygroundLevel {
  const course = STARTERS[kind]
  const points = course.points.map((point): TrackPoint => ({ ...point, surface: 'street' }))
  return {
    track: {
      id: asTrackId(`playground-${kind}`), name: 'Playground', version: 8, points, routeKind: 'point-to-point',
      trees: [], terrain: EMPTY_TERRAIN, recoveryCheckpoints: course.recoveryCheckpoints, autoCheckpoints: false,
      start: { ratio: 0, reversed: false }, lighting: 'day', environmentId, scenery: [],
      createdAt: LEVEL_TIME, updatedAt: LEVEL_TIME,
    },
    rules: course.rules,
  }
}
