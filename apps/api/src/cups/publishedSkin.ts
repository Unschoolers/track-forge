import type { StudioRecord } from '../../../../src/domain/contentStudio/catalog.js'
import { parseStudioSkinId } from '../../../../src/domain/progression/vehicleSkinId.js'
import { readStudio } from '../admin/contentStudioStore.js'
import { HttpError } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'

/** The reference pins a content digest. readStudio also verifies the stored bytes against it. */
export async function requirePublishedSkin(skinId: unknown): Promise<StudioRecord> {
  const ref = parseStudioSkinId(skinId)
  if (!ref) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid vehicle skin reference.')
  const record = await readStudio(ref.id, ref.revision)
  const { content } = record
  if (record.state !== 'published' || content.kind !== 'vehicle-skin' || content.artwork.type !== 'upload' || content.car !== ref.car)
    throw new HttpError(HTTP_STATUS.notFound, 'Published vehicle skin not found.')
  return record
}

/** Bundled skins need no catalog lookup. Rank and car compatibility are checked by validCupReward. */
export async function checkPublishedPrize(reward: unknown): Promise<void> {
  if (reward && typeof reward === 'object' && 'skinId' in reward && parseStudioSkinId(reward.skinId))
    await requirePublishedSkin(reward.skinId)
}
