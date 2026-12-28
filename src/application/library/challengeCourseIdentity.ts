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

function withoutAppearance<T extends SceneryTransform>(
  { variant: _variant, facing: _facing, ...item }: T,
): Omit<T, 'variant' | 'facing'> {
  return item
}

// Preserve the established course ID across clients that do and don't store
// scenery appearance. All prior layout fields, including scale and rotation, still count.
export function challengeCourseLayout(track: Track): string | undefined {
  const normalized = decodeTrack(track, 0)
  if (!normalized) return undefined
  const { points, routeKind, trees, terrain, start, recoveryCheckpoints, autoCheckpoints, lighting, environmentId, scenery, splits } = normalized
  return JSON.stringify([points, routeKind, trees.map(withoutAppearance), terrain, start, recoveryCheckpoints ?? [],
    autoCheckpoints ?? null, lighting, environmentId, scenery?.map(withoutAppearance),
    ...(splits?.length ? [splits] : [])])
}

function signedCourseIdentity(source: string, original: Track, layout: string): AuthoredCourse | undefined {
  const envelope = object(JSON.parse(source) as unknown)
  const authored = object(envelope?.track)
  const signature = object(envelope?.signature)
  if (typeof authored?.id !== 'string' || !authored.id.trim() || typeof signature?.publicKey !== 'string') return undefined
  return { signer: signature.publicKey, authoredId: authored.id, creatorId: original.creator?.id, layout }
}

// Old readers can lose optional appearance fields. An explicit choice must match
// the signed source, which supplies the session artwork in either case.
function appearanceMatches(items: readonly SceneryTransform[], signed: readonly SceneryTransform[]): boolean {
  return items.every((item, index) =>
    (item.variant === undefined || item.variant === signed[index]?.variant) &&
    (item.facing === undefined || item.facing === signed[index]?.facing))
}

function verifiedLayout(track: Track, signed: Track): string | undefined {
  if (!appearanceMatches(track.trees, signed.trees) || !appearanceMatches(track.scenery ?? [], signed.scenery ?? [])) return undefined
  const layout = challengeCourseLayout(signed)
  return layout === challengeCourseLayout(track) ? layout : undefined
}

/** Verify both the signed original and any reply before using authored identity. */
export async function verifiedChallengeCourse(track: Track): Promise<AuthoredCourse | undefined> {
  const source = track.signedSource
  if (!source) return undefined
  const parsed = await parseSharedTrackImport(track.signedChallengeSource ?? source)
  if (!parsed.ok || parsed.signedSource !== source) return undefined
  if (track.inboxChallengeOrigin && (!track.creatorChallenge || JSON.stringify(parsed.track.creatorChallenge) !== JSON.stringify(track.creatorChallenge))) return undefined
  const layout = verifiedLayout(track, parsed.track)
  return layout ? signedCourseIdentity(source, parsed.track, layout) : undefined
}

export function sameSignedChallengeCourse(left: AuthoredCourse, right: AuthoredCourse): boolean {
  return left.signer === right.signer && left.authoredId === right.authoredId && left.layout === right.layout
}

/** Local ownership must be independently established by the installation's signing key.
 * Creator credit alone is not an authorization or ownership proof. */
export function matchesLocalChallengeCourse(course: AuthoredCourse, track: Track, localSigner: string | undefined): boolean {
  return Boolean(localSigner && localSigner === course.signer && track.origin !== 'imported' &&
    track.id === course.authoredId && course.creatorId === track.creator?.id &&
    challengeCourseLayout(track) === course.layout)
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
