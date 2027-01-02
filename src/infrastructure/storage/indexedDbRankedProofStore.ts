import { holdUpdateUntilSaved } from '@/application/updates/updatePersistenceGate'
import type { PendingRankedProof, RankedProofStore } from '@/application/ports/rankedProofStore'
import { decodeRankedSession, encodeRankedProof, rankedRequest, type RankedRaceSession } from '@/application/progression/rankedRaceTransport'
import { isCarId } from '@/domain/carId'
import { isPlayerId } from '@/domain/progression/playerIdentity'
import { decodeControls } from '@/domain/race/replayContract'

const DATABASE = 'trackforge-ranked-proofs'
const VERSION = 1
const STORE = 'proofs'
const OWNER_INDEX = 'owner'
const PROOF_FIELDS = ['owner', 'scope', 'session', 'controls']
const SESSION_FIELDS = ['sessionId', 'trackId', 'revision', 'physicsVersion', 'setup', 'issuedAt', 'expiresAt']
const SETUP_FIELDS = ['car', 'laps', 'seed']

function hasFields(value: unknown, fields: readonly string[]): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) &&
    Object.keys(value).length === fields.length && fields.every(field => Object.hasOwn(value, field))
}

function decodeSession(value: unknown): RankedRaceSession {
  if (!hasFields(value, SESSION_FIELDS) || !hasFields(value.setup, SETUP_FIELDS) ||
      typeof value.trackId !== 'string' || typeof value.revision !== 'string' || !isCarId(value.setup.car)) {
    throw new Error('Invalid stored ranked race session.')
  }
  const request = rankedRequest({ trackId: value.trackId, revision: value.revision, car: value.setup.car })
  return decodeRankedSession(value, request)
}

function decodeProof(value: unknown): PendingRankedProof {
  if (!hasFields(value, PROOF_FIELDS) || !isPlayerId(value.owner) || (value.scope !== 'public' && value.scope !== 'owned')) {
    throw new Error('Invalid stored ranked proof.')
  }
  const session = decodeSession(value.session)
  const { controls } = decodeControls(value.controls)
  encodeRankedProof(session, controls)
  return { owner: value.owner, scope: value.scope, session, controls }
}

function readableProof(value: unknown): PendingRankedProof | undefined {
  try { return decodeProof(value) } catch { return undefined }
}

function openDatabase(factory: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(DATABASE, VERSION)
    let blocked = false
    request.onupgradeneeded = () => {
      request.result.createObjectStore(STORE, { keyPath: ['owner', 'session.sessionId'] }).createIndex(OWNER_INDEX, 'owner')
    }
    request.onblocked = () => {
      blocked = true
      reject(new Error('Ranked proof storage is blocked by another game window.'))
    }
    request.onerror = () => reject(request.error ?? new Error('Could not open ranked proof storage.'))
    request.onsuccess = () => {
      const database = request.result
      if (blocked) database.close()
      else {
        database.onversionchange = () => database.close()
        resolve(database)
      }
    }
  })
}

function writeMatchingProof(store: IDBObjectStore, proof: PendingRankedProof, change: 'save' | 'remove', abort: (error: unknown) => void): IDBRequest<unknown> {
  const key = [proof.owner, proof.session.sessionId]
  const request: IDBRequest<unknown> = store.get(key)
  request.onsuccess = () => {
    try {
      const row = request.result
      if (row === undefined) {
        if (change === 'save') store.add(proof)
        return
      }
      const saved = readableProof(row)
      if (saved && JSON.stringify(saved) === JSON.stringify(proof)) {
        if (change === 'remove') store.delete(key)
      } else if (change === 'save') {
        throw new Error('A different ranked proof is already saved for this race.')
      }
    } catch (error) {
      abort(error)
    }
  }
  return request
}

export class IndexedDbRankedProofStore implements RankedProofStore {
  constructor(private readonly factory: IDBFactory) {}

  async list(owner: string): Promise<readonly PendingRankedProof[]> {
    if (!isPlayerId(owner)) throw new Error('Invalid ranked proof owner.')
    const rows = await this.transact<unknown[]>('readonly', store => store.index(OWNER_INDEX).getAll(owner))
    const proofs: PendingRankedProof[] = []
    for (const row of rows) {
      const proof = readableProof(row)
      if (proof?.owner === owner) proofs.push(proof)
    }
    return proofs
  }

  async save(proof: PendingRankedProof): Promise<void> {
    const release = holdUpdateUntilSaved()
    try { await this.change(proof, 'save') }
    finally { release() }
  }

  async remove(proof: PendingRankedProof): Promise<void> {
    await this.change(proof, 'remove')
  }

  private async change(proof: PendingRankedProof, change: 'save' | 'remove'): Promise<void> {
    const candidate = decodeProof(proof)
    await this.transact('readwrite', (store, abort) => writeMatchingProof(store, candidate, change, abort))
  }

  private async transact<T>(
    mode: 'readonly' | 'readwrite',
    enqueue: (store: IDBObjectStore, abort: (error: unknown) => void) => IDBRequest<T>,
  ): Promise<T> {
    const database = await openDatabase(this.factory)
    try {
      return await new Promise((resolve, reject) => {
        const transaction = database.transaction(STORE, mode, { durability: mode === 'readwrite' ? 'strict' : 'default' })
        let failure: unknown
        const abort = (error: unknown) => {
          failure = error
          transaction.abort()
        }
        transaction.onabort = () => reject(failure ?? transaction.error ?? new Error('Ranked proof storage transaction aborted.'))
        try {
          const request = enqueue(transaction.objectStore(STORE), abort)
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
