import type { StudioRecord } from '../../../../src/domain/contentStudio/catalog.js'
import type { StudioArtworkUsage, StudioLifecycleAction, StudioRacerUsage, StudioRigUsage } from '../../../../src/domain/contentStudio/catalogLifecycle.js'
import { HttpError } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { isManagedArtwork, readStudio, setStudioArtworkLifecycle } from './contentStudioStore.js'
import { readRacerArtworkUsage } from './racerArtworkUsage.js'
import { hashRigBytes, uploadedRigArtwork, type RigIdentity } from './racerRigArchive.js'
import { readRacerRigMetadata, setRacerRigLifecycle } from './racerRigStore.js'

function describeUsage(racers: StudioRacerUsage[], rigs: StudioRigUsage[], canTrash: boolean): StudioArtworkUsage {
  const racerDrafts = racers.filter(racer => racer.state === 'draft').length
  return {
    racers, rigs, canTrash,
    racerDrafts, racerPublications: racers.length - racerDrafts,
    rigDrafts: rigs.filter(rig => rig.state === 'draft').length,
    rigPublications: rigs.filter(rig => rig.publishedRevision !== undefined).length,
  }
}

async function associatedRig(record: StudioRecord): Promise<StudioRigUsage[]> {
  const { artwork, kind, id } = record.content
  if (kind !== 'racer-card' || artwork.type !== 'upload') return []
  const encoded = artwork.dataUrl.split(',')[1]
  if (!encoded) throw new Error('Invalid stored rig artwork.')
  const source = { key: `upload:${id}@${record.revision}`, sourceSha256: hashRigBytes(Buffer.from(encoded, 'base64')) }
  const rig = await readRacerRigMetadata(source)
  return rig ? [rig] : []
}

export async function studioArtworkUsage(id: unknown, revision: unknown): Promise<StudioArtworkUsage> {
  const record = await readStudio(id, revision)
  if (!isManagedArtwork(record)) throw new HttpError(HTTP_STATUS.badRequest, 'Only uploaded racer artwork supports usage checks.')
  const [racers, rigs] = await Promise.all([readRacerArtworkUsage({ id: record.content.id, revision: record.revision }), associatedRig(record)])
  return describeUsage(racers, rigs, racers.length === 0)
}

export function changeArtworkLifecycle(id: unknown, revision: unknown, action: StudioLifecycleAction): Promise<StudioRecord> {
  return setStudioArtworkLifecycle(id, revision, action, async record => {
    const racers = await readRacerArtworkUsage({ id: record.content.id, revision: record.revision })
    if (racers.length) throw new HttpError(HTTP_STATUS.conflict, 'Artwork is used by a saved racer or Cup. Archive it to keep those references.')
  })
}

async function rigUsage(source: RigIdentity, rig: StudioRigUsage): Promise<StudioArtworkUsage> {
  const ref = uploadedRigArtwork(source.key)
  const racers = ref ? await readRacerArtworkUsage(ref) : []
  const canTrash = !rig.publishedRevision || (!!ref && racers.every(racer => racer.state !== 'published'))
  return describeUsage(racers, [rig], canTrash)
}

export async function studioRigUsage(source: RigIdentity): Promise<StudioArtworkUsage> {
  const rig = await readRacerRigMetadata(source)
  if (!rig) throw new HttpError(HTTP_STATUS.notFound, 'Racer rig not found.')
  return rigUsage(source, rig)
}

export function changeRigLifecycle(source: RigIdentity, revision: unknown, action: StudioLifecycleAction) {
  return setRacerRigLifecycle(source, revision, action, async rig => {
    if (!(await rigUsage(source, rig)).canTrash)
      throw new HttpError(HTTP_STATUS.conflict, 'This published rig is available to players. Archive it to keep its publication.')
  })
}
