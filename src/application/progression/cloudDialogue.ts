import type { CloudAccountRequest } from './cloudAccountAccess'
import type { CloudAccount } from './cloudProgressWire'
import { isRacerPersonalityId } from '@/domain/contentStudio/racerPersonality'
import { decodeMemories, type DialogueMemory } from '@/domain/dialogue/memory'

export async function syncDialogue(request: CloudAccountRequest, account: CloudAccount | undefined, racerId: string, entries: readonly DialogueMemory[]): Promise<readonly DialogueMemory[]> {
  if (account?.accountKind !== 'registered' || account.rehearsal || !isRacerPersonalityId(racerId)) {
    throw new Error('Racer dialogue sync unavailable.')
  }
  const decodedEntries = decodeMemories(entries)
  const path = `racer-dialogue-memory/${encodeURIComponent(racerId)}`
  const init: RequestInit = decodedEntries.length === 0 ? { method: 'GET' } : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ entries: decodedEntries }),
  }
  return request(path, init, async response => {
    const value: unknown = await response.json()
    if (typeof value !== 'object' || !value || !('entries' in value)) throw new Error('Invalid racer dialogue response.')
    return decodeMemories(value.entries)
  })
}
