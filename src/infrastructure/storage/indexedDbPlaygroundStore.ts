import { PLAYGROUND_NAME_LIMIT, type PlaygroundStore, type SavedPlayground } from '@/application/ports/playgroundStore'
import { isPlaygroundRules } from '@/domain/playground/levels'
import type { PlaygroundLevel } from '@/domain/playground/model'
import { encodeStoredCourse } from '@/domain/track/splitStorage'
import { decodeTrack } from '@/domain/track/trackCodec'

const DATABASE = 'wheeligans-playground'
const STORE = 'levels'
const VERSION = 1

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function validName(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= PLAYGROUND_NAME_LIMIT && value === value.trim()
}

function validKey(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
}

function decodeLevel(value: unknown, now: number): PlaygroundLevel | undefined {
  if (!isRecord(value)) return
  const { rules } = value
  if (!isPlaygroundRules(rules)) return
  const track = decodeTrack(value.track, now)
  if (track) return { track, rules }
}

function decodeSave(value: unknown): SavedPlayground | undefined {
  if (!isRecord(value) || value.version !== VERSION) return
  const { id, name, createdAt } = value
  if (!validKey(id) || !validName(name) || typeof createdAt !== 'number' || !Number.isFinite(createdAt)) return
  const level = decodeLevel(value.level, createdAt)
  if (level) return { id: String(id), name, createdAt, level }
}

function openDatabase(factory: IDBFactory | undefined): Promise<IDBDatabase> {
  if (!factory) return Promise.reject(new Error('Device-local Playground storage is unavailable.'))
  return new Promise((resolve, reject) => {
    const request = factory.open(DATABASE, VERSION)
    let blocked = false
    request.onupgradeneeded = () => {
      request.result.createObjectStore(STORE, { keyPath: 'id', autoIncrement: true })
    }
    request.onblocked = () => {
      blocked = true
      reject(new Error('Playground storage is blocked by another game window.'))
    }
    request.onerror = () => reject(request.error ?? new Error('Could not open Playground storage.'))
    request.onsuccess = () => {
      const database = request.result
      if (blocked) database.close()
      else resolve(database)
    }
  })
}

export class IndexedDbPlaygroundStore implements PlaygroundStore {
  async list(): Promise<readonly SavedPlayground[]> {
    const rows = await this.transact<unknown[]>('readonly', store => store.getAll())
    const saves: SavedPlayground[] = []
    // The generated key records creation order across windows and equal timestamps.
    for (let index = rows.length - 1; index >= 0; index--) {
      const save = decodeSave(rows[index])
      if (save) saves.push(save)
    }
    return saves
  }

  async create(name: string, level: PlaygroundLevel): Promise<SavedPlayground> {
    const trimmed = name.trim()
    if (!validName(trimmed)) throw new Error(`Enter a Playground name of 1 to ${PLAYGROUND_NAME_LIMIT} characters.`)
    const createdAt = Date.now()
    const decoded = decodeLevel(level, createdAt)
    if (!decoded) throw new Error('Invalid Playground level.')
    const snapshot = { track: decoded.track, rules: structuredClone(decoded.rules) }
    const stored = { track: encodeStoredCourse(snapshot.track), rules: snapshot.rules }
    const id = await this.transact('readwrite', store => store.add({ version: VERSION, name: trimmed, createdAt, level: stored }))
    return { id: String(id), name: trimmed, createdAt, level: snapshot }
  }

  async remove(id: string): Promise<void> {
    const key = Number(id)
    if (!validKey(key) || id !== String(key)) throw new Error('Invalid saved Playground ID.')
    await this.transact('readwrite', (store, abort) => {
      const request: IDBRequest<unknown> = store.get(key)
      request.onsuccess = () => {
        try {
          if (request.result === undefined) return
          if (!decodeSave(request.result)) throw new Error('This saved Playground could not be read.')
          store.delete(key)
        } catch (error) {
          abort(error)
        }
      }
      return request
    })
  }

  private async transact<T>(
    mode: IDBTransactionMode,
    queue: (store: IDBObjectStore, abort: (error: unknown) => void) => IDBRequest<T>,
  ): Promise<T> {
    const database = await openDatabase(globalThis.indexedDB)
    try {
      return await new Promise((resolve, reject) => {
        const transaction = database.transaction(STORE, mode)
        let failure: unknown
        const abort = (error: unknown) => {
          failure = error
          transaction.abort()
        }
        transaction.onabort = () => reject(failure ?? transaction.error ?? new Error('Playground storage transaction aborted.'))
        try {
          const request = queue(transaction.objectStore(STORE), abort)
          transaction.oncomplete = () => resolve(request.result)
        } catch (error) {
          abort(error)
        }
      })
    } finally {
      database.close()
    }
  }
}
