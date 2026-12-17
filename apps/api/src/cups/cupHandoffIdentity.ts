import { isWeeklyCupId } from '../../../../src/domain/race/cupLeaderboard.js'
import { isDigest } from '../tracks/trackBackup.js'

const DAY_MS = 86_400_000
export interface CupHandoff {
  readonly week: number
  readonly revision: string
  readonly nextRevision: string
  readonly cutoff: number
  readonly originalEnd: number
  readonly cascade?: true
  readonly immediate?: true
  /** Origin of a propagated (not root) handoff. */
  readonly cascadeOrigin?: number
}

/** Immutable predecessor authorization. The successor can move its start
 * earlier only after this exact identity is durable in the previous gate. */
export function decodeCupHandoff(value: unknown): CupHandoff | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return
  const { week, revision, nextRevision, cutoff, originalEnd, cascade, cascadeOrigin, immediate } = value as Record<string, unknown>
  if (!isWeeklyCupId(week) || !isDigest(revision) || !isDigest(nextRevision) ||
      !positiveTimestamp(cutoff) || !positiveTimestamp(originalEnd) ||
      !validCutoff(cutoff, originalEnd, cascade === true)) return
  if (cascade !== undefined && cascade !== true) return
  if (!validImmediate(immediate, cascade, cascadeOrigin)) return
  if (cascadeOrigin !== undefined && !validCascadeOrigin(cascadeOrigin, cascade, week)) return
  return { week, revision, nextRevision, cutoff, originalEnd, ...(cascade ? { cascade: true as const } : {}),
    ...(cascadeOrigin === undefined ? {} : { cascadeOrigin }), ...(immediate === true ? { immediate: true as const } : {}) }
}

function positiveTimestamp(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
}

function validCascadeOrigin(origin: unknown, cascade: unknown, week: number): origin is number {
  return cascade === true && isWeeklyCupId(origin) && origin < week
}

function validImmediate(immediate: unknown, cascade: unknown, origin: unknown): boolean {
  return immediate === undefined || (immediate === true && cascade === true && origin === undefined)
}

function validCutoff(cutoff: number, originalEnd: number, cascade: boolean): boolean {
  return (cascade || (cutoff % DAY_MS === 0 && originalEnd % DAY_MS === 0)) && cutoff < originalEnd && originalEnd - cutoff < 7 * DAY_MS
}

export function sameCupHandoff(left: CupHandoff | undefined, right: CupHandoff): boolean {
  return left?.week === right.week && left.revision === right.revision && left.nextRevision === right.nextRevision &&
    left.cutoff === right.cutoff && left.originalEnd === right.originalEnd && left.cascade === right.cascade && left.cascadeOrigin === right.cascadeOrigin && left.immediate === right.immediate
}
