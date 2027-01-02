import { readStorageValue, type KeyValueStore } from '@/application/ports/storage'

const MAX_RECOVERY_BACKUPS = 8

export function readPendingFinishValue(storage: KeyValueStore, key: string): string | null | undefined {
  try { return readStorageValue(storage, key) }
  catch { return undefined }
}

export function backupPendingFinish(storage: KeyValueStore, prefix: string, raw: string, current: () => boolean): boolean {
  try {
    for (let slot = 1; slot <= MAX_RECOVERY_BACKUPS; slot++) {
      const key = `${prefix}:${slot}`
      const saved = readStorageValue(storage, key)
      if (saved === undefined) return false
      if (saved === raw) return true
      if (saved === null) return writeBackup(storage, key, raw, current)
    }
  } catch {
    return false
  }
  return false
}

function writeBackup(storage: KeyValueStore, key: string, raw: string, current: () => boolean): boolean {
  if (!current()) return false
  const saved = readStorageValue(storage, key)
  return saved === raw || (saved === null && storage.set(key, raw) === true && readStorageValue(storage, key) === raw)
}

export function removePendingFinish(storage: KeyValueStore, key: string): boolean {
  try { return storage.remove(key) === true }
  catch { return false }
}
