import type { KeyValueStore } from '@/application/ports/storage'
import { isRacerPersonalityId } from '@/domain/contentStudio/racerPersonality'
import { decodeMemories, mergeMemories, MEMORY_LIMIT, type DialogueMemory } from '@/domain/dialogue/memory'
import { STORAGE_KEYS } from '@/infrastructure/storage/storageKeys'

const MAX_OWNER_LENGTH = 128
const STORE_VERSION = 1
const MAX_RACERS = 64
const MAX_STORE_LENGTH = 1_048_576

type RacerCache = { memories: readonly DialogueMemory[]; pending: readonly string[] }
type AccountCache = ReadonlyMap<string, RacerCache>

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function validOwner(owner: string): boolean {
  if (owner.length === 0 || owner.length > MAX_OWNER_LENGTH) return false
  try {
    encodeURIComponent(owner)
    return true
  } catch {
    return false
  }
}

function decodeRacerCache(raw: unknown): RacerCache {
  if (!object(raw) || !Array.isArray(raw.pending)) throw new Error('Invalid dialogue cache.')
  const memories = decodeMemories(raw.memories)
  const ids = new Set(memories.map(entry => entry.id))
  if (raw.pending.length > MEMORY_LIMIT || !raw.pending.every(id => typeof id === 'string' && ids.has(id)) ||
      new Set(raw.pending).size !== raw.pending.length) throw new Error('Invalid dialogue cache.')
  return { memories, pending: raw.pending }
}

function decodeAccount(raw: unknown): AccountCache {
  if (!object(raw) || raw.version !== STORE_VERSION || !object(raw.racers) || Object.keys(raw.racers).length > MAX_RACERS) {
    throw new Error('Invalid dialogue cache.')
  }
  const racers = new Map<string, RacerCache>()
  for (const [id, value] of Object.entries(raw.racers)) {
    if (!isRacerPersonalityId(id)) throw new Error('Invalid dialogue cache.')
    racers.set(id, decodeRacerCache(value))
  }
  return racers
}

function encodeAccount(racers: AccountCache): string {
  return JSON.stringify({ version: STORE_VERSION, racers: Object.fromEntries(racers) })
}

function copyWith(racers: AccountCache, racer: string, value: RacerCache): AccountCache {
  const result = new Map(racers)
  result.set(racer, value)
  return result
}

export class BrowserDialogueRepository {
  private readonly accounts = new Map<string, AccountCache>()

  constructor(private readonly storage: KeyValueStore) {}

  load(owner: string, racer: string): readonly DialogueMemory[] {
    return this.readRacer(owner, racer).memories
  }

  append(owner: string, racer: string, entry: DialogueMemory): void {
    const [validated] = decodeMemories([entry])
    if (!validated) throw new Error('Invalid dialogue memory.')
    const current = this.readRacer(owner, racer)
    const memories = mergeMemories(current.memories, [validated])
    const retainedIds = new Set(memories.map(memory => memory.id))
    const pending = [...new Set([...current.pending, validated.id])].filter(id => retainedIds.has(id))
    this.writeRacer(owner, racer, { memories, pending })
  }

  pending(owner: string, racer: string): readonly DialogueMemory[] {
    const current = this.readRacer(owner, racer)
    const pendingIds = new Set(current.pending)
    return current.memories.filter(memory => pendingIds.has(memory.id))
  }

  pendingRacers(owner: string): readonly string[] {
    return [...this.readAccount(owner)]
      .filter(([, racer]) => racer.pending.length > 0)
      .map(([id]) => id)
      .sort()
  }

  reconcile(owner: string, racer: string, sent: readonly DialogueMemory[], server: readonly DialogueMemory[]): void {
    const sentIds = new Set(decodeMemories([...sent]).map(entry => entry.id))
    const authoritative = decodeMemories([...server])
    const serverIds = new Set(authoritative.map(entry => entry.id))
    const current = this.readRacer(owner, racer)
    const concurrent = current.pending
      .filter(id => !sentIds.has(id) && !serverIds.has(id))
      .map(id => current.memories.find(entry => entry.id === id))
      .filter((entry): entry is DialogueMemory => entry !== undefined)
    const memories = mergeMemories(authoritative, concurrent)
    const retainedIds = new Set(memories.map(entry => entry.id))
    const pending = concurrent.map(entry => entry.id).filter(id => retainedIds.has(id))
    this.writeRacer(owner, racer, { memories, pending })
  }

  private readRacer(owner: string, racer: string): RacerCache {
    if (!validOwner(owner) || !isRacerPersonalityId(racer)) return { memories: [], pending: [] }
    return this.readAccount(owner).get(racer) ?? { memories: [], pending: [] }
  }

  private readAccount(owner: string): AccountCache {
    if (!validOwner(owner)) return new Map()
    const cached = this.accounts.get(owner)
    if (cached) return cached
    const key = this.key(owner)
    try {
      const raw = this.storage.get(key)
      if (raw === null) {
        const empty = new Map<string, RacerCache>()
        this.accounts.set(owner, empty)
        return empty
      }
      if (raw.length > MAX_STORE_LENGTH) throw new Error('Dialogue cache exceeds size limit.')
      const decoded = decodeAccount(JSON.parse(raw))
      this.accounts.set(owner, decoded)
      return decoded
    } catch {
      console.warn('Could not read dialogue cache.')
      const empty = new Map<string, RacerCache>()
      this.accounts.set(owner, empty)
      return empty
    }
  }

  private writeRacer(owner: string, racer: string, value: RacerCache): void {
    if (!validOwner(owner) || !isRacerPersonalityId(racer)) return
    const current = this.readAccount(owner)
    const bounded = new Map(current)
    if (!bounded.has(racer) && bounded.size >= MAX_RACERS) {
      const oldestSynced = [...bounded].find(([id, cached]) => id !== racer && cached.pending.length === 0)
      if (!oldestSynced) {
        console.warn('Dialogue cache reached its pending racer limit.')
        return
      }
      bounded.delete(oldestSynced[0])
    }
    const next = copyWith(bounded, racer, value)
    this.accounts.set(owner, next)
    try {
      const encoded = encodeAccount(next)
      if (encoded.length > MAX_STORE_LENGTH || !this.storage.set(this.key(owner), encoded)) {
        console.warn('Could not write dialogue cache.')
      }
    } catch {
      console.warn('Could not write dialogue cache.')
    }
  }

  private key(owner: string): string {
    return `${STORAGE_KEYS.dialogue}:${encodeURIComponent(owner)}`
  }
}
