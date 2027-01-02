import { ARCADE_KINDS, inArcadeScheduleWindow, isArcadeRevision, isArcadeStart, validArcadeBuild, isArcadeKind, MAX_ARCADE_LABEL, MAX_ARCADE_SCHEDULE_PER_GAME, MAX_BOARD_ENTRIES, type ArcadeBoard, type ArcadeCard, type ArcadeCatalog, type ArcadeDraft, type ArcadeEntry, type ArcadeScore, type ArcadeScheduled, type ArcadeStudio } from './arcade'
import type { PlaygroundLevel } from './model'
import { isPlaygroundRules } from './levels'
import { decodeTrack } from '../track/trackCodec'

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function label(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= MAX_ARCADE_LABEL
}

function card(value: unknown): value is ArcadeCard {
  return record(value) && isArcadeKind(value.kind) && label(value.name) &&
    typeof value.revision === 'string' && /^[\w.-]{1,160}$/.test(value.revision)
}

function draft(value: unknown): value is ArcadeDraft {
  return card(value) && 'createdAt' in value && typeof value.createdAt === 'number' && Number.isSafeInteger(value.createdAt)
}

export function decodeArcadeDraft(value: unknown): ArcadeDraft {
  if (!draft(value)) throw new Error('Invalid Arcade draft.')
  return value
}

export function decodeArcadeCatalog(value: unknown): readonly ArcadeCard[] {
  if (!record(value) || !Array.isArray(value.live) || value.live.length > ARCADE_KINDS.length ||
      !value.live.every(card) || new Set(value.live.map(item => item.kind)).size !== value.live.length) {
    throw new Error('Invalid Arcade catalog.')
  }
  return value.live
}

export function decodeArcadeDiscovery(value: unknown): ArcadeCatalog {
  const live = decodeArcadeCatalog(value)
  const refreshAfterMs = record(value) ? value.refreshAfterMs : undefined
  if (typeof refreshAfterMs === 'number' && Number.isSafeInteger(refreshAfterMs) && inArcadeScheduleWindow(refreshAfterMs, 0))
    return { live, refreshAfterMs }
  return { live }
}

function scheduled(value: unknown): value is ArcadeScheduled {
  return card(value) && 'startsAt' in value && isArcadeStart(value.startsAt)
}

export function decodeArcadeStudio(value: unknown): ArcadeStudio {
  if (!record(value) || !Array.isArray(value.drafts) || !value.drafts.every(draft)) throw new Error('Invalid Arcade library.')
  const { catalogRevision, scheduled: rotations } = value
  if ((catalogRevision !== null && !isArcadeRevision(catalogRevision)) ||
      !Array.isArray(rotations) || rotations.length > ARCADE_KINDS.length * MAX_ARCADE_SCHEDULE_PER_GAME ||
      !rotations.every(scheduled)) throw new Error('Invalid Arcade schedule.')
  return { live: decodeArcadeCatalog(value), drafts: value.drafts, scheduled: rotations, catalogRevision }
}

export function decodeArcadeLevel(value: unknown, expected: ArcadeCard): PlaygroundLevel {
  if (!card(value) || value.revision !== expected.revision || value.kind !== expected.kind ||
      !('level' in value) || !record(value.level)) throw new Error('The course has changed.')
  const { rules } = value.level
  const track = decodeTrack(value.level.track, Date.now())
  if (!track || !isPlaygroundRules(rules) || rules.kind !== expected.kind) throw new Error('Invalid Arcade course.')
  return { track, rules }
}

function score(value: unknown): value is ArcadeScore {
  return record(value) && validArcadeBuild(value) && typeof value.count === 'number' && Number.isSafeInteger(value.count) && value.count >= 0 &&
    typeof value.timeMs === 'number' && Number.isSafeInteger(value.timeMs) && value.timeMs >= 0 &&
    typeof value.distance === 'number' && Number.isFinite(value.distance) && value.distance >= 0
}

function entry(value: unknown): value is ArcadeEntry {
  return score(value) && 'name' in value && label(value.name) && 'mine' in value && typeof value.mine === 'boolean'
}

export function decodeArcadeBoard(value: unknown, revision: string): ArcadeBoard {
  if (!record(value) || value.revision !== revision || !Array.isArray(value.entries) ||
      value.entries.length > MAX_BOARD_ENTRIES || !value.entries.every(entry) || (value.best !== undefined && !score(value.best))) {
    throw new Error('Invalid Arcade leaderboard.')
  }
  return { revision, entries: value.entries, ...(value.best ? { best: value.best } : {}) }
}

export function decodeArcadeOpening(value: unknown, expected: ArcadeCard) {
  if (!record(value) || !('board' in value)) throw new Error('Invalid Arcade opening.')
  const level = decodeArcadeLevel(value.course, expected)
  try {
    return { level, board: value.board === null ? null : decodeArcadeBoard(value.board, expected.revision) }
  } catch {
    return { level, board: null }
  }
}
