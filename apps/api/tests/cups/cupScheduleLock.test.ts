import { beforeEach, expect, it, vi } from 'vitest'
import type { ApiConfig } from '../../src/infrastructure/config.js'
import { createCupRepository, type CupRepository } from '../../src/cups/cupPartitionRepository.js'
import { CUP_SCHEDULE_LOCK_ID, withCupScheduleLock } from '../../src/cups/cupScheduleLock.js'
import { FIRST_PARTITIONED_CUP_WEEK } from '../../src/cups/cupStorageLocation.js'

vi.mock('../../src/cups/cupPartitionRepository.js', () => ({ createCupRepository: vi.fn() }))
const config = {} as ApiConfig
const operation = { week: FIRST_PARTITIONED_CUP_WEEK, action: 'publish' as const }
type Document = { readonly id: string; readonly kind: string }
let saved: Document | undefined
let version = 0

function fixture(): CupRepository {
  return {
    async read<T extends Document>(id: string) {
      return saved?.id === id ? { document: saved as T, etag: String(version), sessionToken: 'session' } : undefined
    },
    queryIterator: vi.fn(),
    query: vi.fn(),
    async commit(writes) {
      const write = writes[0]
      if (write?.kind === 'create' && !saved) {
        saved = write.document
        version++
        return true
      }
      if (write?.kind === 'replace' && saved?.id === write.document.id && write.etag === String(version)) {
        saved = write.document
        version++
        return true
      }
      if (write?.kind === 'delete' && saved?.id === write.id && write.etag === String(version)) {
        saved = undefined
        version++
        return true
      }
      return false
    },
  }
}
beforeEach(() => {
  vi.resetAllMocks()
  saved = undefined
  version = 0
  vi.mocked(createCupRepository).mockReturnValue(fixture())
})

it('rejects a second scheduling operation while the first is running and releases after success', async () => {
  await withCupScheduleLock(config, operation, async mark => {
    mark()
    expect(saved).toMatchObject({ id: CUP_SCHEDULE_LOCK_ID, ttl: -1, action: 'publish' })
    await expect(withCupScheduleLock(config, { ...operation, action: 'end-edit' }, async () => {}))
      .rejects.toMatchObject({ status: 409 })
  })
  expect(saved).toBeUndefined()
  await expect(withCupScheduleLock(config, operation, async () => 'done')).resolves.toBe('done')
})

it('releases on preflight failure but preserves an uncertain live write for operator recovery', async () => {
  await expect(withCupScheduleLock(config, operation, async () => { throw new Error('invalid date') })).rejects.toThrow('invalid date')
  expect(saved).toBeUndefined()
  await expect(withCupScheduleLock(config, operation, async mark => {
    mark()
    throw new Error('lost acknowledgement')
  })).rejects.toThrow('lost acknowledgement')
  expect(saved).toMatchObject({ id: CUP_SCHEDULE_LOCK_ID, action: 'publish', ttl: -1 })
  await expect(withCupScheduleLock(config, { ...operation, action: 'recover' }, async () => {})).rejects.toMatchObject({ status: 409 })
})

it('persists the latest published boundary atomically when releasing the guard', async () => {
  const tail = { week: operation.week, endsAt: Date.UTC(2026, 11, 28) }
  await withCupScheduleLock(config, operation, async (mark, guard) => {
    mark()
    guard.setTail(tail)
  })
  expect(saved).toMatchObject({ id: CUP_SCHEDULE_LOCK_ID, tail })
  expect(saved).not.toHaveProperty('token')
  await withCupScheduleLock(config, { ...operation, action: 'end-edit' }, async (_mark, guard) => {
    expect(guard.tail).toEqual(tail)
  })
  expect(saved).toMatchObject({ tail })
})
