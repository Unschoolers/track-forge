import type { KeyValueStore } from '@/application/ports/storage'
import { STORAGE_KEYS } from './storageKeys'

const HIDDEN = 'hidden'
const unsaved = new Map<string, string>()
let store: KeyValueStore | undefined

export function configurePromotionHistory(storage: KeyValueStore): void {
  store = storage
  unsaved.clear()
}

/** The preference is local to this installation, player and campaign. */
export function promotionHistory(campaign: string, owner: string, today: number) {
  const key = `${STORAGE_KEYS.promotions}:${JSON.stringify([campaign, owner])}`
  const raw = unsaved.get(key) ?? store?.get(key)
  const day = Number(raw)
  return {
    hidden: raw === HIDDEN,
    eligible: raw !== HIDDEN && (!Number.isSafeInteger(day) || !raw || day < today),
    save(hidden: boolean) {
      const value = hidden ? HIDDEN : String(today)
      if (store?.set(key, value)) unsaved.delete(key)
      else {
        unsaved.set(key, value)
        console.warn('Could not save the promotion preference. It applies only to this session.')
      }
    },
  }
}
