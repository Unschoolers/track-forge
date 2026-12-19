import type { KeyValueStore } from '@/application/ports/storage'

export class BrowserStorage implements KeyValueStore {
  constructor(private readonly storage: Storage = window.localStorage) {}

  get(key: string): string | null {
    const result = this.getChecked(key)
    return result.ok ? result.value : null
  }

  getChecked(key: string): { readonly ok: true; readonly value: string | null } | { readonly ok: false } {
    try { return { ok: true, value: this.storage.getItem(key) } }
    catch { return { ok: false } }
  }

  set(key: string, value: string): boolean {
    try {
      this.storage.setItem(key, value)
      return true
    } catch {
      return false
    }
  }

  remove(key: string): boolean {
    try {
      this.storage.removeItem(key)
      return true
    } catch {
      return false
    }
  }
}
