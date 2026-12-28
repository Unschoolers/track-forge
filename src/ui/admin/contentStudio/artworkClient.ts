import { decodeStudioArtworkUsage, nextStudioLifecycle, type StudioLifecycleAction, type StudioRigUsage } from '@/domain/contentStudio/catalogLifecycle'
import type { AssetRef } from '@/domain/contentStudio/racers'
import type { StudioRecord } from '@/domain/contentStudio/catalog'
import { requiredMetadata } from './racerRigCloudClient'

type Request = (body?: Record<string, unknown>, route?: string) => Promise<unknown>
type Target = AssetRef | StudioRigUsage


export function artworkActions(request: Request, responseRecord: (value: unknown) => StudioRecord) {
  return {
    async usage(item: Target) {
      const value = 'sourceSha256' in item
        ? await request({ action: 'usage', key: item.key, sourceSha256: item.sourceSha256 }, 'racer-rigs')
        : await request({ action: 'usage', id: item.id, revision: item.revision }, 'content-studio')
      if (!value || typeof value !== 'object' || !('usage' in value)) throw new Error('Could not check usage.')
      return decodeStudioArtworkUsage(value.usage)
    },
    async change(item: Target, action: StudioLifecycleAction) {
      if ('sourceSha256' in item) {
        const { key, sourceSha256, revision } = item
        const result = await request({ action, key, sourceSha256, expectedRevision: revision }, 'racer-rigs')
        const verified = requiredMetadata(result, key, sourceSha256)
        if (verified.revision === revision && verified.lifecycle === nextStudioLifecycle(action)) return
      } else {
        const { id, revision } = item
        const result = responseRecord(await request({ action, id, revision }, 'content-studio'))
        if (result.content.id === id && result.revision === revision && result.lifecycle === nextStudioLifecycle(action)) return
      }
      throw new Error('Change could not be verified. Refresh the artwork list.')
    },
  }
}
