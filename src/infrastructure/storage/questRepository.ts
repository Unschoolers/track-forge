import { createPaintInventory, decodePaintInventory, decodePaintGarage, paintTotal } from '@/domain/progression/carPaint'
import type { KeyValueStore } from '@/application/ports/storage'
import type { QuestStore } from '@/application/progression/questService'
import { validFeaturedProgress } from '@/domain/progression/featuredQuests'
import { isRewardComplete, QUEST_KINDS, LEGACY_REWARDS, QUEST_RULES, type QuestLedger, type QuestPeriod, type QuestProgress } from '@/domain/progression/quests'
import { STORAGE_KEYS } from '@/infrastructure/storage/storageKeys'

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

type StoredProgress = Omit<QuestProgress, 'claimed'>
function validPeriod(value: unknown, period: QuestPeriod): value is StoredProgress {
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

function isLegacyReward(value: unknown): value is typeof LEGACY_REWARDS[number] {
  return LEGACY_REWARDS.some(reward => reward === value)
}

function decodePeriod(value: unknown, period: QuestPeriod, version: 1 | 2 | 3): QuestProgress {
  if (!validPeriod(value, period)) throw new Error('Invalid quest period')
  // Version 1 paid automatically. Every completed reward is already in the wallet
  // (or spent); never pay those rewards again.
  const completed = LEGACY_REWARDS.filter(reward => isRewardComplete(value, period, reward))
  if (version === 1) return { id: value.id, counts: value.counts, builtTracks: value.builtTracks, claimed: completed }
  const claimed: unknown = 'claimed' in value ? value.claimed : undefined
  if (!Array.isArray(claimed) || !claimed.every(isLegacyReward) ||
      new Set(claimed).size !== claimed.length || !claimed.every(reward => completed.includes(reward))) {
    throw new Error('Invalid claimed quest rewards')
  }
  if (!validFeaturedProgress(value.featured, period, value.id)) throw new Error('Invalid featured quest progress')
  return { id: value.id, counts: value.counts, builtTracks: value.builtTracks, claimed,
    ...(value.featured ? { featured: value.featured } : {}) }
}

export class BrowserQuestRepository implements QuestStore {
  constructor(private readonly storage: KeyValueStore) {}

  load(): QuestLedger | null {
    const raw = this.storage.get(STORAGE_KEYS.quests)
    if (raw === null) return null
    if (raw.length > 8192) throw new Error('Quest ledger exceeds size limit')
    const value: unknown = JSON.parse(raw)
    if (!object(value) || (value.version !== 1 && value.version !== 2 && value.version !== 3) || typeof value.balance !== 'number' ||
        !Number.isSafeInteger(value.balance) || value.balance < 0) throw new Error('Invalid quest ledger')
    const paintGarage = value.paintGarage === undefined ? undefined : decodePaintGarage(value.paintGarage)
    if (paintGarage === null) throw new Error('Invalid car paint garage')
    const inventory = value.version === 3 ? decodePaintInventory(value.inventory) : createPaintInventory(value.balance > 0 ? 10 : 0)
    if (!inventory || (value.version === 3 && paintTotal(inventory) !== value.balance)) throw new Error('Invalid paint inventory')
    const ledger: QuestLedger = { version: 3, inventory, balance: paintTotal(inventory), daily: decodePeriod(value.daily, 'daily', value.version),
      weekly: decodePeriod(value.weekly, 'weekly', value.version), ...(paintGarage ? { paintGarage } : {}) }
    // Persist the replacement once, before exposing the grant to the player.
    if (value.version !== 3 && !this.save(ledger)) throw new Error('Could not persist paint inventory migration')
    return ledger
  }

  save(ledger: QuestLedger): boolean {
    return this.storage.set(STORAGE_KEYS.quests, JSON.stringify(ledger))
  }
}
