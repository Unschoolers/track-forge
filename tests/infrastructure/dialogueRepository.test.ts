import { describe, expect, it, vi } from 'vitest'
import type { KeyValueStore } from '@/application/ports/storage'
import type { DialogueMemory } from '@/domain/dialogue/memory'
import { BrowserDialogueRepository } from '@/infrastructure/storage/dialogueRepository'
import { STORAGE_KEYS } from '@/infrastructure/storage/storageKeys'

function memoryStore(): KeyValueStore {
  const values = new Map<string, string>()
  return {
    get: key => values.get(key) ?? null,
    set: (key, value) => { values.set(key, value); return true },
    remove: key => values.delete(key),
  }
}

function memory(id: number, story = 'snacks'): DialogueMemory {
  return {
    id: `00000000-0000-4000-8000-${String(id).padStart(12, '0')}`,
    at: id,
    story,
    tone: 'optimistic',
    voice: 'cool',
  }
}

describe('BrowserDialogueRepository', () => {
  it('keeps each owner and racer isolated in one account store', () => {
    const storage = memoryStore()
    const repository = new BrowserDialogueRepository(storage)
    repository.append('owner-a', 'blue', memory(1))
    repository.append('owner-a', 'red', memory(2, 'paint-name'))
    repository.append('owner-b', 'blue', memory(3, 'garage-radio'))

    expect(repository.load('owner-a', 'blue')).toEqual([memory(1)])
    expect(repository.load('owner-a', 'red')).toEqual([memory(2, 'paint-name')])
    expect(repository.load('owner-b', 'blue')).toEqual([memory(3, 'garage-radio')])
    expect([...storageKeys(storage)]).toHaveLength(2)
  })

  it('marks appended entries pending and lists only racers with pending entries', () => {
    const repository = new BrowserDialogueRepository(memoryStore())
    repository.append('owner-a', 'blue', memory(1))
    repository.append('owner-a', 'red', memory(2, 'paint-name'))

    expect(repository.pending('owner-a', 'blue')).toEqual([memory(1)])
    expect(repository.pendingRacers('owner-a')).toEqual(['blue', 'red'])
    expect(repository.pendingRacers('owner-b')).toEqual([])
  })

  it('keeps unsent concurrent appends and makes server records authoritative', () => {
    const repository = new BrowserDialogueRepository(memoryStore())
    const sent = memory(1)
    const concurrent = memory(2, 'paint-name')
    repository.append('owner-a', 'blue', sent)
    const serverVersion = { ...sent, recalled: 'sarcastic' as const }
    repository.append('owner-a', 'blue', concurrent)

    repository.reconcile('owner-a', 'blue', [serverVersion])

    expect(repository.load('owner-a', 'blue')).toEqual([serverVersion, concurrent])
    expect(repository.pending('owner-a', 'blue')).toEqual([concurrent])
  })

  it('retains the newest combined history and requeues previously synced entries absent from the server', () => {
    const storage = memoryStore()
    const repository = new BrowserDialogueRepository(storage)
    const synced = [memory(1), memory(51, 'paint-name')]
    repository.reconcile('owner-a', 'blue', synced)
    const server = Array.from({ length: 49 }, (_, index) => memory(index + 2))

    repository.reconcile('owner-a', 'blue', server)

    const restarted = new BrowserDialogueRepository(storage)
    expect(restarted.load('owner-a', 'blue')).toEqual([...server, synced[1]])
    expect(restarted.pending('owner-a', 'blue')).toEqual([synced[1]])
  })

  it('keeps only the latest 50 memories and their matching pending markers', () => {
    const repository = new BrowserDialogueRepository(memoryStore())
    for (let id = 1; id <= 51; id++) repository.append('owner-a', 'blue', memory(id))

    expect(repository.load('owner-a', 'blue')).toHaveLength(50)
    expect(repository.load('owner-a', 'blue')[0]).toEqual(memory(2))
    expect(repository.pending('owner-a', 'blue')).toHaveLength(50)
  })

  it('evicts an older synced racer when the bounded account store fills', () => {
    const repository = new BrowserDialogueRepository(memoryStore())
    for (let index = 0; index < 64; index++) {
      const racer = `racer-${index}`
      const entry = memory(index + 1)
      repository.append('owner-a', racer, entry)
      repository.reconcile('owner-a', racer, [entry])
    }
    repository.append('owner-a', 'new-racer', memory(65, 'paint-name'))

    expect(repository.load('owner-a', 'racer-0')).toEqual([])
    expect(repository.load('owner-a', 'new-racer')).toEqual([memory(65, 'paint-name')])
    expect(repository.pending('owner-a', 'new-racer')).toEqual([memory(65, 'paint-name')])
  })

  it('warns and recovers from malformed persisted data', () => {
    const storage = memoryStore()
    storage.set(`${STORAGE_KEYS.dialogue}:owner-a`, '{bad json')
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const repository = new BrowserDialogueRepository(storage)

    expect(repository.load('owner-a', 'blue')).toEqual([])
    expect(warning).toHaveBeenCalledWith('Could not read dialogue cache.')
    repository.append('owner-a', 'blue', memory(1))
    expect(repository.pending('owner-a', 'blue')).toEqual([memory(1)])
    warning.mockRestore()
  })

  it('keeps the last durable history when an append fails and permits retry', () => {
    const storage = memoryStore()
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const repository = new BrowserDialogueRepository(storage)
    expect(repository.append('owner-a', 'blue', memory(1))).toBe(true)
    vi.spyOn(storage, 'set').mockReturnValueOnce(false)
    expect(repository.append('owner-a', 'blue', memory(2))).toBe(false)
    expect(repository.load('owner-a', 'blue')).toEqual([memory(1)])
    expect(repository.pending('owner-a', 'blue')).toEqual([memory(1)])
    expect(warning).toHaveBeenCalledWith('Could not write dialogue cache.')

    expect(repository.append('owner-a', 'blue', memory(2))).toBe(true)
    const restarted = new BrowserDialogueRepository(storage)
    expect(restarted.load('owner-a', 'blue')).toEqual([memory(1), memory(2)])
    expect(restarted.pending('owner-a', 'blue')).toEqual([memory(1), memory(2)])
    warning.mockRestore()
  })

  it('does not expose dialogue memory through account storage keys', () => {
    const storage = memoryStore()
    const repository = new BrowserDialogueRepository(storage)
    repository.append('owner-a', 'blue', memory(1))

    const raw = storage.get(`${STORAGE_KEYS.dialogue}:owner-a`)
    expect(raw).not.toBeNull()
    expect(raw).not.toContain('Remember')
    expect(raw).toContain('snacks')
    expect(raw).toContain('optimistic')
  })
})

function* storageKeys(storage: KeyValueStore): Iterable<string> {
  for (const owner of ['owner-a', 'owner-b']) {
    if (storage.get(`${STORAGE_KEYS.dialogue}:${owner}`) !== null) yield owner
  }
}
