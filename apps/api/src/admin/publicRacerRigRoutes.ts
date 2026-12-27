import type { HttpRequest, HttpResponseInit, InvocationContext } from '@azure/functions'
import { registerHttp } from '../infrastructure/monitoredFunctions.js'
import { HttpError, response } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { hashRigBytes, rigIdentity, type RigIdentity } from './racerRigArchive.js'
import { readPublishedRacerRig } from './racerRigStore.js'
import { releasedLegendaryArtwork } from './racerStore.js'

function bundledIdentity(request: HttpRequest): RigIdentity {
  const keys = request.query.getAll('key')
  const hashes = request.query.getAll('sourceSha256')
  if (keys.length !== 1 || hashes.length !== 1) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid rig artwork identity.')
  const source = rigIdentity(keys[0], hashes[0])
  // Uploaded artwork must go through the same release check as the public image route.
  if (source.key.startsWith('upload:') || !(source.key.endsWith('-legendary.webp') || source.key.includes('/legendary/'))) {
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid bundled Legendary artwork.')
  }
  return source
}

async function uploadedIdentity(request: HttpRequest): Promise<RigIdentity> {
  const { ref, dataUrl } = await releasedLegendaryArtwork(request.params.id ?? '', request.params.revision ?? '')
  const original = dataUrl.split(',')[1]
  if (!original) throw new Error('Invalid released artwork encoding.')
  return rigIdentity(`upload:${ref.id}@${ref.revision}`, hashRigBytes(Buffer.from(original, 'base64')))
}

async function publishedRigResponse(
  identity: () => RigIdentity | Promise<RigIdentity>, context: InvocationContext,
): Promise<HttpResponseInit> {
  try {
    const source = await identity()
    const archive = await readPublishedRacerRig(source)
    if (!archive) throw new HttpError(HTTP_STATUS.notFound, 'Racer rig not found.')
    return {
      status: HTTP_STATUS.ok,
      headers: {
        'Cache-Control': 'public, max-age=60',
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Expose-Headers': 'X-Racer-Rig-Source-Key',
        'Content-Type': 'application/zip',
        'X-Racer-Rig-Source-Key': source.key,
      },
      body: Buffer.from(archive, 'base64'),
    }
  } catch (error) {
    if (error instanceof HttpError) return response(error.status, { error: error.message }, '*')
    context.error('Published racer rig unavailable', error)
    return response(HTTP_STATUS.serviceUnavailable, { error: 'Published racer rig unavailable.' }, '*')
  }
}

export function publishedBundledRacerRigHandler(request: HttpRequest, context: InvocationContext) {
  return publishedRigResponse(() => bundledIdentity(request), context)
}

export function publishedUploadedRacerRigHandler(request: HttpRequest, context: InvocationContext) {
  return publishedRigResponse(() => uploadedIdentity(request), context)
}

registerHttp('trackForgeBundledRacerRig', {
  methods: ['GET'], authLevel: 'anonymous', route: 'trackforge/racer-rig', handler: publishedBundledRacerRigHandler,
})
registerHttp('trackForgeUploadedRacerRig', {
  methods: ['GET'], authLevel: 'anonymous', route: 'trackforge/racer-rig/{id}/{revision}/legendary', handler: publishedUploadedRacerRigHandler,
})
