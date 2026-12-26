import { racerModel } from './dialogue/racerModel'
import { createHomeDialogue } from '@/application/homeDialogue'
import { playerDialogueMemory } from '@/application/playerDialogueMemory'
import type { AppSnapshot } from '@/application/appState'
import type { CloudProgressPort, CloudSyncInfo } from '@/application/progression/cloudProgress'
import type { KeyValueStore } from '@/application/ports/storage'
import { BrowserDialogueRepository } from './storage/dialogueRepository'
import { createPersonalityReader } from './racerPersonality'

const UINT32_RANGE = 0x1_0000_0000

export function browserHomeDialogue(cloud: CloudProgressPort | undefined, storage: KeyValueStore,
  snapshot: () => AppSnapshot, syncInfo: () => CloudSyncInfo) {
  return createHomeDialogue({
    model: racerModel,
    owner() {
      const account = cloud?.snapshot()
      return account?.accountKind === 'registered' && !account.rehearsal ? account.userId : undefined
    },
    readMemory(owner) {
      const account = cloud?.snapshot()
      if (!account || account.userId !== owner || account.accountKind !== 'registered' || account.rehearsal) return
      return playerDialogueMemory(account, snapshot(), syncInfo().careerRaceDiagnostics ?? null)
    },
    online: () => !!cloud?.syncRacerDialogue && navigator.onLine,
    readProfile: createPersonalityReader(storage),
    sync: (id, entries) => cloud?.syncRacerDialogue?.(id, entries) ?? Promise.reject(new Error('Account unavailable.')),
    store: new BrowserDialogueRepository(storage),
    draw: () => (crypto.getRandomValues(new Uint32Array(1))[0] ?? 0) / UINT32_RANGE,
    uuid: () => crypto.randomUUID(),
    now: Date.now,
  })
}
