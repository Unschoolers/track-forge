import { decodePaintGarage } from '@/domain/progression/carPaint'
import type { KeyValueStore } from '@/application/ports/storage'
import type { QuestStore } from '@/application/progression/questService'
import { QUEST_KINDS, QUEST_RULES, type QuestLedger, type QuestPeriod, type QuestProgress } from '@/domain/progression/quests'
import { STORAGE_KEYS } from '@/infrastructure/storage/storageKeys'

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function validPeriod(value: unknown, period: QuestPeriod): value is QuestProgress {
  if (!object(value) || typeof value.id !== 'number' || !Number.isSafeInteger(value.id) ||
      !object(value.counts) || !Array.isArray(value.builtTracks)) return false
  const counts = value.counts
  if (!QUEST_KINDS.every(kind => {
    const count = counts[kind]
    return typeof count === 'number' && Number.isInteger(count) && count >= 0 && count <= QUEST_RULES[kind][period].target
  })) return false
  return value.builtTracks.length === counts.build &&
    value.builtTracks.every(id => typeof id === 'string' && id.length > 0 && id.length <= 128) &&
    new Set(value.builtTracks).size === value.builtTracks.length
}

export class BrowserQuestRepository implements QuestStore {
  constructor(private readonly storage: KeyValueStore) {}

  load(): QuestLedger | null {
    const raw = this.storage.get(STORAGE_KEYS.quests)
    if (raw === null) return null
    if (raw.length > 8192) throw new Error('Quest ledger exceeds size limit')
    const value: unknown = JSON.parse(raw)
    if (!object(value) || value.version !== 1 || typeof value.balance !== 'number' ||
        !Number.isSafeInteger(value.balance) || value.balance < 0 ||
        !validPeriod(value.daily, 'daily') || !validPeriod(value.weekly, 'weekly')) {
      throw new Error('Invalid quest ledger')
    }
    const paintGarage = value.paintGarage === undefined ? undefined : decodePaintGarage(value.paintGarage)
    if (paintGarage === null) throw new Error('Invalid car paint garage')
    return { version: 1, balance: value.balance, daily: value.daily, weekly: value.weekly,
      ...(paintGarage ? { paintGarage } : {}) }
  }

  save(ledger: QuestLedger): boolean {
    return this.storage.set(STORAGE_KEYS.quests, JSON.stringify(ledger))
  }
}
