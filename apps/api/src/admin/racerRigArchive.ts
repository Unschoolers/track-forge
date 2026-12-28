import { createHash } from 'node:crypto'
import { CAR_IDS } from '../../../../src/domain/carId.js'
import type { StudioLifecycle } from '../../../../src/domain/contentStudio/catalogLifecycle.js'
import { decodeWheelRig, MAX_LAYERED_RIG_BYTES, validLayeredRigSourceKey } from '../../../../src/presentation/racerMotion/layeredRigFormat.js'
import { createStoredZip, type ZipEntry } from '../../../../src/infrastructure/export/storedZip.js'
import { HttpError } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { readStudio } from './contentStudioStore.js'

const BASE64_BYTES_PER_GROUP = 3
const BASE64_CHARS_PER_GROUP = 4
const MAX_ARCHIVE_CHARS = Math.ceil(MAX_LAYERED_RIG_BYTES / BASE64_BYTES_PER_GROUP) * BASE64_CHARS_PER_GROUP
export const MAX_RIG_BODY_CHARS = MAX_ARCHIVE_CHARS + 4096

export interface RigIdentity { readonly key: string; readonly sourceSha256: string }
export interface RigRecord extends RigIdentity {
  readonly revision: string
  readonly state: 'draft' | 'published'
  readonly updatedAt: number
  readonly publishedRevision?: string
  readonly lifecycle?: StudioLifecycle
  readonly artworkLifecycle?: StudioLifecycle
}

export const hashRigBytes = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')
export const validRigRevision = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)

// The same current Cup and Winter Legends artwork paths offered by the rig gallery.
const bundledKeys = new Set(CAR_IDS.flatMap(car => [
  `src/assets/avatars/s1-${car}.webp`, `src/assets/avatars/s1-${car}-legendary.webp`,
  `src/assets/seasonal/winter-legends-2026/cards/common/${car}.webp`,
  `src/assets/seasonal/winter-legends-2026/cards/legendary/${car}.webp`,
]))

export function validRigArtworkKey(key: unknown): key is string {
  return validLayeredRigSourceKey(key) && (key.startsWith('upload:') || bundledKeys.has(key))
}

export function rigIdentity(key: unknown, sourceSha256: unknown): RigIdentity {
  if (!validRigArtworkKey(key) || !validRigRevision(sourceSha256)) {
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid rig artwork identity.')
  }
  return { key, sourceSha256 }
}

function archiveBytes(input: unknown): Buffer {
  if (typeof input !== 'string' || !input) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid rig archive.')
  if (input.length > MAX_ARCHIVE_CHARS) throw new HttpError(HTTP_STATUS.contentTooLarge, 'Rig archive exceeds 32 MiB.')
  const bytes = Buffer.from(input, 'base64')
  if (bytes.length > MAX_LAYERED_RIG_BYTES) throw new HttpError(HTTP_STATUS.contentTooLarge, 'Rig archive exceeds 32 MiB.')
  if (!bytes.length || bytes.toString('base64') !== input) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid rig archive encoding.')
  return bytes
}

export function uploadedRigArtwork(key: string) {
  const upload = /^upload:(.+)@([a-f0-9]{64})$/.exec(key)
  return upload?.[1] && upload[2] ? { id: upload[1], revision: upload[2] } : undefined
}

export async function readRigArtwork(identity: RigIdentity) {
  const ref = uploadedRigArtwork(identity.key)
  if (!ref) return undefined
  const record = await readStudio(ref.id, ref.revision)
  const { content } = record
  if (content.kind !== 'racer-card' || content.artwork.type !== 'upload') {
    throw new HttpError(HTTP_STATUS.badRequest, 'Rig must match an uploaded racer-card revision.')
  }
  const original = content.artwork.dataUrl.split(',')[1]
  if (!original || hashRigBytes(Buffer.from(original, 'base64')) !== identity.sourceSha256) {
    throw new HttpError(HTTP_STATUS.badRequest, 'Rig original does not match the saved artwork revision.')
  }
  return record
}

export async function requireActiveRigArtwork(identity: RigIdentity) {
  if ((await readRigArtwork(identity))?.lifecycle)
    throw new HttpError(HTTP_STATUS.conflict, 'Restore this artwork before changing the rig.')
}

/** The client submits the canonical stored ZIP produced by encodeWheelRig.
 * Keeping entries independently allows edits to reuse immutable original/layer image blobs. */
export async function decodeRigArchive(identity: RigIdentity, input: unknown) {
  const bytes = archiveBytes(input)
  let entries: ZipEntry[]
  try {
    const pkg = await decodeWheelRig(bytes)
    if (pkg.manifest.source.key !== identity.key || pkg.manifest.source.sha256 !== identity.sourceSha256) {
      throw new Error('Rig source does not match selected artwork.')
    }
    entries = [{ name: 'rig.json', bytes: new TextEncoder().encode(JSON.stringify(pkg.manifest)) }, ...pkg.files]
    if (!Buffer.from(createStoredZip(entries)).equals(bytes)) throw new Error('Re-export this rig before saving.')
  } catch (error) {
    throw new HttpError(HTTP_STATUS.badRequest, error instanceof Error ? error.message : 'Invalid rig archive.')
  }
  await requireActiveRigArtwork(identity)
  return { revision: hashRigBytes(bytes), entries }
}
