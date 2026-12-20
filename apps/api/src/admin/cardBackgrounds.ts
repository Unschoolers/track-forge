import { decodeAssetRef, type CardBackground } from '../../../../src/domain/contentStudio/cardBackground.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { HttpError } from '../http/http.js'
import { readStudio } from './contentStudioStore.js'

/** Published immutable uploads and the two bundled scenes are the only usable backgrounds. */
export async function requirePublishedBackground(background: CardBackground): Promise<void> {
  if (typeof background === 'string') return
  await readPublishedBackground(background.id, background.revision)
}

export async function readPublishedBackground(id: string, revision: string): Promise<string> {
  if (!decodeAssetRef({ id, revision })) throw new HttpError(HTTP_STATUS.notFound, 'Card background not found.')
  const asset = await readStudio(id, revision)
  if (asset.state !== 'published' || asset.content.kind !== 'card-background' || asset.content.artwork.type !== 'upload')
    throw new HttpError(HTTP_STATUS.notFound, 'Card background not found.')
  return asset.content.artwork.dataUrl
}
