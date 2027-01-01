import type { TrackCatalogPreview } from '../../../../src/domain/track/catalogPreview.js'
import type { DriftPublicationLayout } from '../../../../src/domain/race/driftPublicationProof.js'
import type { DriftRules, RouteKind } from '../../../../src/domain/model.js'
interface ValidatedTrackMetadata {
  readonly id: string
  readonly name: string
  readonly creator?: { readonly name: string }
  readonly environmentId?: string
  readonly creatorChallenge?: { readonly time: number }
  readonly tags?: readonly string[]
}
import { digest } from './trackBackup.js'

export type PublicationValidation =
  | { readonly valid: false; readonly reason: string }
  | { readonly valid: true; readonly track: ValidatedTrackMetadata; readonly name: string; readonly routeKind: RouteKind; readonly signatureVerified: boolean; readonly signedReply: boolean; readonly creatorGhostVerified: boolean; readonly preview?: TrackCatalogPreview; readonly course: string; readonly length: number; readonly driftLayout?: DriftPublicationLayout }

export interface InboxRetirementProof {
  readonly owner: string
  readonly canonicalId: string
  readonly fingerprint: string
  readonly layoutHash: string
  readonly ghostKeys: Readonly<Record<string, string>>
}

export type RetiredReplayExtraction = { readonly valid: false } | { readonly valid: true; readonly proof: InboxRetirementProof; readonly replay?: { readonly messageId: string; readonly content: string } }

export interface PrivateTrackInspection {
  readonly imported: boolean
  readonly inbox: 'canonical' | 'legacy' | 'none'
  readonly numbered: boolean
  readonly layoutHash: string
  readonly signedFingerprint?: string
  readonly authoredId?: string
  readonly creatorId?: string
  readonly shortCode?: string
  readonly foreignInbox?: boolean
}

interface ValidatorModule {
  frozenDriftMasteryCourse(content: string, id: string, laps: number, seconds: number): string
  preparePublishedDrift(content: string): Promise<OwnedCupTrack | undefined>
  officialCupCourseExport(id: string): string | undefined
  previewFrozenCupCourse(content: string, id: string): { name: string; preview: TrackCatalogPreview }
  prepareOwnedCupTrack(content: string, key: string): Promise<OwnedCupTrack | undefined>
  prepareCupCourse(content: string, id: string): Promise<{ valid: true; content: string } | { valid: false; reason: string }>
  extractRetiredReplay(source: string, target: string, owner: string, sourceKey: string, targetKey: string): Promise<RetiredReplayExtraction>
  verifyPrivateTrackRetirement(source: string, target: string, owner: string, sourceKey: string, targetKey: string): Promise<InboxRetirementProof | undefined>
  resolvePrivateRetirements(entries: Readonly<Record<string, unknown>>): Record<string, InboxRetirementProof>
  inspectPrivateTrack(content: string, key: string, owner: string): Promise<PrivateTrackInspection | undefined>
  validateTrack(content: string): Promise<PublicationValidation>
}

export interface OwnedCupTrack {
  readonly drift?: DriftRules
  readonly content: string
  readonly name: string
  readonly preview: TrackCatalogPreview
}

export async function prepareOwnedCupTrack(content: string, key: string): Promise<OwnedCupTrack | undefined> {
  return (await validator()).prepareOwnedCupTrack(content, key)
}

/** Lazy-load the server bundle only for the allowlisted validation route.
 * This preflight never creates a publication or verifies creator ownership. */
export async function validatePublication(content: string) {
  const module = await validator()
  const result = await module.validateTrack(content)
  if (!result.valid) return { ...result, revision: digest(content), publishable: false as const }
  const { course: _course, length: _length, ...metadata } = result
  return { ...metadata, revision: digest(content), publishable: false as const }
}


export async function validateCareerTrack(content: string) {
  const result = await (await validator()).validateTrack(content)
  if (result.valid && result.driftLayout) return { valid: false as const, reason: 'Career challenges require a Race course.' }
  return result.valid ? { valid: true as const, course: result.course, length: result.length, routeKind: result.routeKind }
    : result
}

export async function inspectPrivateTrack(content: string, key: string, owner: string) {
  const module = await validator()
  return module.inspectPrivateTrack(content, key, owner)
}

function validator(): Promise<ValidatorModule> {
  return import(new URL('../track-validator.mjs', import.meta.url).href) as Promise<ValidatorModule>
}
export async function verifyPrivateTrackRetirement(source: string, target: string, owner: string, sourceKey: string, targetKey: string) {
  return (await validator()).verifyPrivateTrackRetirement(source, target, owner, sourceKey, targetKey)
}
export async function resolvePrivateRetirements(entries: Readonly<Record<string, unknown>>) {
  return (await validator()).resolvePrivateRetirements(entries)
}

export async function extractRetiredReplay(source: string, target: string, owner: string, sourceKey: string, targetKey: string) {
  return (await validator()).extractRetiredReplay(source, target, owner, sourceKey, targetKey)
}

export async function prepareCupCourse(content: string, id: string) {
  return (await validator()).prepareCupCourse(content, id)
}

export async function officialCupCourseExport(id: string) {
  return (await validator()).officialCupCourseExport(id)
}

export async function previewFrozenCupCourse(content: string, id: string) {
  return (await validator()).previewFrozenCupCourse(content, id)
}

export async function preparePublishedDrift(content: string) {
  return (await validator()).preparePublishedDrift(content)
}


export async function frozenDriftMasteryCourse(content: string, id: string, laps: number, seconds: number): Promise<string> {
  return (await validator()).frozenDriftMasteryCourse(content, id, laps, seconds)
}
