import type { Track } from '@/domain/model'
import type { SceneryTransform } from '@/domain/track/sceneryTransform'
import { decodeTrack } from '@/domain/track/trackCodec'
import { parseSharedTrackImport } from './trackImport'

export interface AuthoredCourse {
  readonly signer: string
  readonly authoredId: string
  readonly creatorId: string | undefined
  readonly layout: string
}

function object(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}

function withoutVariant<T extends SceneryTransform>({ variant: _variant, ...item }: T): Omit<T, 'variant'> {
  return item
}

function courseLayout(track: Track, includeVariants: boolean): string | undefined {
  const normalized = decodeTrack(track, 0)
  if (!normalized) return undefined
  const { points, routeKind, trees, terrain, start, recoveryCheckpoints, autoCheckpoints, lighting, environmentId, scenery, splits } = normalized
  return JSON.stringify([points, routeKind, includeVariants ? trees : trees.map(withoutVariant), terrain, start,
    recoveryCheckpoints ?? [], autoCheckpoints ?? null, lighting, environmentId, includeVariants ? scenery : scenery?.map(withoutVariant),
    ...(splits?.length ? [splits] : [])])
}

/** Exact normalized authored content, not a display name or a score hash. */
export function challengeCourseLayout(track: Track): string | undefined {
  return courseLayout(track, true)
}

function signedCourseIdentity(source: string, original: Track, layout: string): AuthoredCourse | undefined {
  const envelope = object(JSON.parse(source) as unknown)
  const authored = object(envelope?.track)
  const signature = object(envelope?.signature)
  if (typeof authored?.id !== 'string' || !authored.id.trim() || typeof signature?.publicKey !== 'string') return undefined
  return { signer: signature.publicKey, authoredId: authored.id, creatorId: original.creator?.id, layout }
}

async function verifiedChallengeSource(track: Track): Promise<{ readonly course: AuthoredCourse; readonly original: Track } | undefined> {
  const source = track.signedSource
  if (!source) return undefined
  const parsed = await parseSharedTrackImport(track.signedChallengeSource ?? source)
  if (!parsed.ok || parsed.signedSource !== source) return undefined
  if (track.inboxChallengeOrigin && (!track.creatorChallenge || JSON.stringify(parsed.track.creatorChallenge) !== JSON.stringify(track.creatorChallenge))) return undefined
  const layout = challengeCourseLayout(parsed.track)
  const course = layout && signedCourseIdentity(source, parsed.track, layout)
  return course ? { course, original: parsed.track } : undefined
}

/** Verify both the signed original and any reply before using authored identity. */
export async function verifiedChallengeCourse(track: Track): Promise<AuthoredCourse | undefined> {
  const verified = await verifiedChallengeSource(track)
  return verified && verified.course.layout === challengeCourseLayout(track) ? verified.course : undefined
}

function restoreMissingVariants<T extends SceneryTransform>(items: readonly T[], original: readonly SceneryTransform[]): readonly T[] {
  let restored: T[] | undefined
  for (const [index, item] of items.entries()) {
    const variant = original[index]?.variant
    if (item.variant !== undefined || variant === undefined) continue
    restored ??= [...items]
    restored[index] = { ...item, variant }
  }
  return restored ?? items
}

/** Older readers can retain the signed bytes while dropping variants. Only
 * fill missing variants and require the complete layout to match afterward. */
export async function restoreVerifiedChallengeAppearance(track: Track): Promise<{ readonly course: AuthoredCourse; readonly track: Track } | undefined> {
  if (track.origin !== 'imported') return undefined
  const verified = await verifiedChallengeSource(track)
  if (!verified) return undefined
  const trees = restoreMissingVariants(track.trees, verified.original.trees)
  const scenery = track.scenery && restoreMissingVariants(track.scenery, verified.original.scenery ?? [])
  const restored = trees === track.trees && scenery === track.scenery ? track : { ...track, trees, ...(scenery ? { scenery } : {}) }
  return challengeCourseLayout(restored) === verified.course.layout ? { course: verified.course, track: restored } : undefined
}

export function sameSignedChallengeCourse(left: AuthoredCourse, right: AuthoredCourse): boolean {
  return left.signer === right.signer && left.authoredId === right.authoredId && left.layout === right.layout
}

/** Local ownership must be independently established by the installation's signing key.
 * Creator credit alone is not an authorization or ownership proof. */
export function matchesLocalChallengeCourse(course: AuthoredCourse, track: Track, localSigner: string | undefined): boolean {
  return ownsChallengeCourse(course, track, localSigner) && challengeCourseLayout(track) === course.layout
}

function ownsChallengeCourse(course: AuthoredCourse, track: Track, localSigner: string | undefined): boolean {
  return Boolean(localSigner && localSigner === course.signer && track.origin !== 'imported' &&
    track.id === course.authoredId && course.creatorId === track.creator?.id)
}

/** An owned track's chosen sprite frame can change after a replay was sent. */
export function matchesLocalChallengeReplay(course: AuthoredCourse, source: Track, track: Track, localSigner: string | undefined): boolean {
  if (!ownsChallengeCourse(course, track, localSigner)) return false
  const signedLayout = courseLayout(source, false)
  return signedLayout !== undefined && courseLayout(track, false) === signedLayout
}

export async function hashCourseLayout(layout: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(layout))
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
}

export function signedCourseFingerprint(course: AuthoredCourse): Promise<string> {
  return hashCourseLayout(JSON.stringify([course.signer, course.authoredId, course.layout]))
}

/** Match a verified source to a signed imported or authored destination.
 * Ownership of local originals must already have been established by the caller. */
export async function matchingChallengeCourse(source: Track, target: Track): Promise<AuthoredCourse | undefined> {
  const identity = await verifiedChallengeCourse(source)
  if (!identity) return undefined
  if (target.origin !== 'imported') return matchesLocalChallengeCourse(identity, target, identity.signer) ? identity : undefined
  const candidate = await verifiedChallengeCourse(target)
  return candidate && sameSignedChallengeCourse(identity, candidate) ? identity : undefined
}
