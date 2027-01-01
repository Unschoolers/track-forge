import type { KeyValueStore } from '@/application/ports/storage'

export function memoryStorage(values = new Map<string, string>()): KeyValueStore {
  return {
    get: key => values.get(key) ?? null,
    set: (key, value) => {
      values.set(key, value)
      return true
    },
    remove: key => values.delete(key),
  }
}

export class CheckedMemoryStorage implements KeyValueStore {
  readonly values = new Map<string, string>()
  failRead = false
  failWrite = false

  get(key: string): string | null {
    return this.values.get(key) ?? null
  }

  getChecked(key: string) {
    return this.failRead ? { ok: false as const } : { ok: true as const, value: this.get(key) }
  }

  set(key: string, value: string): boolean {
    if (this.failWrite) return false
    this.values.set(key, value)
    return true
  }

  remove(key: string): boolean {
    return this.values.delete(key)
  }
}
