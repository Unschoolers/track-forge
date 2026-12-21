import { beforeEach, expect, it, vi } from 'vitest'
import type { ApiConfig } from '../../src/infrastructure/config.js'
import { HttpError } from '../../src/http/http.js'
import { FIRST_PARTITIONED_CUP_WEEK } from '../../src/cups/cupStorageLocation.js'
import { displacedCupParticipation } from '../../src/cups/cupAccountChoice.js'

vi.mock('../../src/infrastructure/partitionSessionFence.js', async importOriginal => ({
  ...await importOriginal<typeof import('../../src/infrastructure/partitionSessionFence.js')>(),
  readCurrentPartitionItem: (container: { item: (id: string, partition: string) => { read: () => Promise<unknown> } }, _field: string, partition: string, id: string) => container.item(id, partition).read(),
}))

const memory = vi.hoisted(() => ({ rows: new Map<string, Record<string, unknown>>(), revision: 0, failBind: false, failRelease: false }))
vi.mock('../../src/infrastructure/cloudCosmos.js', () => ({
  cosmosContainer: () => ({
    read: async () => ({ resource: { id: 'players' } }),
    item: (id: string, partition: string) => ({
      read: async () => {
        const resource = memory.rows.get(`${partition}/${id}`)
        if (!resource) throw { code: 404 }
        return { resource: { ...resource } }
      },
      replace: async (row: Record<string, unknown>, options: { accessCondition: { condition: string } }) => {
        const key = `${partition}/${id}`, previous = memory.rows.get(key)
        if (!previous || previous._etag !== options.accessCondition.condition) throw { code: 412 }
        if (row.kind === 'guest' && row.state === 'active' && previous.state === 'linking' && memory.failRelease) { memory.failRelease = false; throw new Error('release interrupted') }
        if (row.state === 'bound' && memory.failBind) { memory.failBind = false; throw new Error('connection lost') }
        memory.rows.set(key, { ...row, _etag: String(++memory.revision) })
      },
    }),
    items: { create: async (row: Record<string, unknown>) => {
      const key = `${row.userId}/${row.id}`
      if (memory.rows.has(key)) throw { code: 409 }
      memory.rows.set(key, { ...row, _etag: String(++memory.revision) })
    } },
  }),
}))
vi.mock('../../src/account/accountDeletionStore.js', () => ({ requireAccountNotDeleting: vi.fn(async () => {}) }))
const batch = vi.hoisted(() => ({ run: vi.fn() }))
vi.mock('../../src/infrastructure/playerOwnerBatch.js', () => ({ writePlayerOwnerBatch: batch.run }))
const archive = vi.hoisted(() => ({ run: vi.fn() }))
vi.mock('../../src/auth/accountArchive.js', () => ({ archiveReplacedOwner: archive.run, ArchiveOwnerDeleting: class extends Error {} }))
vi.mock('../../src/cups/cupAccountChoice.js', () => ({ displacedCupParticipation: vi.fn() }))
vi.mock('../../src/auth/legacyFootprintAudit.js', () => ({ auditLegacyFootprint: vi.fn(async () => 'noEvidence') }))
import { ArchiveOwnerDeleting } from '../../src/auth/accountArchive.js'
import { auditLegacyFootprint } from '../../src/auth/legacyFootprintAudit.js'
import { admitGoogleCupParticipation, admitLegacyGoogleSession, existingGoogleOwner, linkGuestGoogleIdentity, replaceGoogleOwner, reserveLegacyGoogleOwner, retireGoogleBinding } from '../../src/auth/guestLink.js'

const config: ApiConfig = { cosmosEndpoint: 'https://example.test/', databaseId: 'test', googleClientId: 'test' }
const guest = `guest_${'a'.repeat(32)}`
const guestKey = `${guest}/guest-identity`
beforeEach(() => {
  vi.mocked(auditLegacyFootprint).mockReset().mockResolvedValue('noEvidence')
  vi.mocked(displacedCupParticipation).mockReset().mockResolvedValue(undefined)
  archive.run.mockReset().mockResolvedValue(undefined)
  batch.run.mockReset().mockImplementation(async (_config: unknown, owner: string, operations: { id?: string; ifMatch?: string; resourceBody?: Record<string, unknown> }[]) => {
    const replace = operations.at(-1)
    const key = `${owner}/google-identity`, previous = memory.rows.get(key)
    if (!replace?.resourceBody || previous?._etag !== replace.ifMatch) return false
    memory.rows.set(key, { ...replace.resourceBody, _etag: String(++memory.revision) })
    return true
  })
  memory.rows.clear()
  memory.revision = 0
  memory.failBind = false
  memory.failRelease = false
  memory.rows.set(guestKey, { id: 'guest-identity', userId: guest, kind: 'guest', state: 'active', lastActiveAt: 10, _etag: '0' })
})

it('preserves an existing legacy owner and restores guest access on conflict', async () => {
  await expect(reserveLegacyGoogleOwner(config, '123')).resolves.toBe('123')
  await expect(linkGuestGoogleIdentity(config, guest, '123', async () => {})).rejects.toMatchObject({ status: 409 })
  expect(memory.rows.get(guestKey)).toMatchObject({ kind: 'guest', state: 'active' })
  await expect(reserveLegacyGoogleOwner(config, '123')).resolves.toBe('123')
})

it('recovers a lost response after identity registration and resolves the same player', async () => {
  memory.failBind = true
  await expect(linkGuestGoogleIdentity(config, guest, '456', async () => {})).rejects.toThrow('connection lost')
  expect(memory.rows.get(guestKey)).toMatchObject({ kind: 'registered', state: 'active', linkSubject: '456' })
  await expect(reserveLegacyGoogleOwner(config, '456')).resolves.toBe(guest)
  await expect(linkGuestGoogleIdentity(config, guest, '456', async () => {})).resolves.toEqual({ userId: guest, kind: 'registered' })
  await expect(reserveLegacyGoogleOwner(config, '456')).resolves.toBe(guest)
})

it('fails closed when eligibility is uncertain', async () => {
  await expect(linkGuestGoogleIdentity(config, guest, '789', async () => { throw new Error('unprovable') })).rejects.toThrow('unprovable')
  expect(memory.rows.get(guestKey)).toMatchObject({ kind: 'guest', state: 'active' })
  expect(memory.rows.get('789/google-identity')).toMatchObject({ state: 'pending', playerId: guest })
})


it('rejects old numeric sessions after a subject binds and permanently retires deleted bindings', async () => {
  await linkGuestGoogleIdentity(config, guest, '456', async () => {})
  await expect(admitLegacyGoogleSession(config, '456')).rejects.toMatchObject({ status: 409 })
  await retireGoogleBinding(config, '456', guest)
  await retireGoogleBinding(config, '456', guest)
  await expect(reserveLegacyGoogleOwner(config, '456')).rejects.toMatchObject({ status: 409 })
})

it('fails closed if late numeric data appears after a completed link', async () => {
  await linkGuestGoogleIdentity(config, guest, '456', async () => {})
  vi.mocked(auditLegacyFootprint).mockResolvedValueOnce('existing')
  await expect(reserveLegacyGoogleOwner(config, '456')).rejects.toMatchObject({ status: 409 })
  expect(memory.rows.get(guestKey)).toMatchObject({ kind: 'registered', linkSubject: '456' })
  expect(memory.rows.get('456/google-identity')).toMatchObject({ state: 'bound', playerId: guest })
})

it('allows only one guest to reserve the same new subject concurrently', async () => {
  const other = `guest_${'b'.repeat(32)}`
  memory.rows.set(`${other}/guest-identity`, { id: 'guest-identity', userId: other, kind: 'guest', state: 'active', lastActiveAt: 10, _etag: 'other' })
  const outcomes = await Promise.allSettled([
    linkGuestGoogleIdentity(config, guest, '456', async () => {}),
    linkGuestGoogleIdentity(config, other, '456', async () => {}),
  ])
  expect(outcomes.filter(result => result.status === 'fulfilled')).toHaveLength(1)
  expect(outcomes.filter(result => result.status === 'rejected')).toHaveLength(1)
  const binding = memory.rows.get('456/google-identity')
  const loser = binding?.playerId === guest ? other : guest
  expect(memory.rows.get(`${loser}/guest-identity`)).toMatchObject({ kind: 'guest', state: 'active' })
})

it('preserves both owners if numeric data appears after the subject enters committing', async () => {
  let audits = 0
  await expect(linkGuestGoogleIdentity(config, guest, '456', async () => {
    if (++audits === 2) throw new HttpError(409, 'Existing account data.')
  })).rejects.toMatchObject({ status: 409 })
  expect(memory.rows.get(guestKey)).toMatchObject({ kind: 'guest', state: 'active' })
  expect(memory.rows.get('456/google-identity')).toMatchObject({ state: 'committing', playerId: guest })
  await expect(admitLegacyGoogleSession(config, '456')).rejects.toMatchObject({ status: 409 })
  await expect(reserveLegacyGoogleOwner(config, '456')).rejects.toMatchObject({ status: 409 })
})

it('does not allocate a binding for an unclaimed Google identity', async () => {
  await expect(existingGoogleOwner(config, '123', guest)).resolves.toBeUndefined()
  expect(memory.rows.has('123/google-identity')).toBe(false)
})

it.each(['pending', 'committing', 'bound'])('preserves a same-owner ordinary link retry in %s', async state => {
  memory.rows.set('123/google-identity', { id: 'google-identity', userId: '123', playerId: guest, state, _etag: 'binding' })
  await expect(existingGoogleOwner(config, '123', guest)).resolves.toBeUndefined()
})

it('reserves an unbound legacy footprint before explicit replacement', async () => {
  vi.mocked(auditLegacyFootprint).mockResolvedValue('existing')
  await expect(existingGoogleOwner(config, '123', guest)).resolves.toBe('123')
  await expect(replaceGoogleOwner(config, '123', guest, '123')).resolves.toBe(guest)
  expect(archive.run).toHaveBeenCalledWith(config, '123', '123', guest)
  expect(memory.rows.get('123/google-identity')).toMatchObject({
    state: 'bound', playerId: guest, replacement: { previousOwner: '123', retainedLegacyOwner: '123' },
  })
  await expect(reserveLegacyGoogleOwner(config, '123')).resolves.toBe(guest)
  await expect(admitLegacyGoogleSession(config, '123')).rejects.toMatchObject({ status: 409 })
  await expect(replaceGoogleOwner(config, '123', guest, '123')).resolves.toBe(guest)
})

it('resumes an uncertain archive only for the confirmed target', async () => {
  await reserveLegacyGoogleOwner(config, '123')
  archive.run.mockRejectedValueOnce(new Error('unknown outcome'))
  await expect(replaceGoogleOwner(config, '123', guest, '123')).rejects.toThrow('unknown outcome')
  expect(memory.rows.get('123/google-identity')).toMatchObject({ state: 'replacementReserved', playerId: guest })
  expect(memory.rows.get(guestKey)).toMatchObject({ state: 'linking', linkSubject: '123' })
  await expect(admitLegacyGoogleSession(config, '123')).rejects.toMatchObject({ status: 409 })
  await expect(existingGoogleOwner(config, '123', guest)).resolves.toBe('123')
  await expect(replaceGoogleOwner(config, '123', `guest_${'b'.repeat(32)}`, '123')).rejects.toMatchObject({ status: 409 })
  await expect(reserveLegacyGoogleOwner(config, '123')).resolves.toBe(guest)
  expect(archive.run).toHaveBeenCalledTimes(2)
})

it('replaces a bound guest owner without accepting unexpected numeric data', async () => {
  await linkGuestGoogleIdentity(config, guest, '123', async () => {})
  const other = `guest_${'b'.repeat(32)}`
  memory.rows.set(`${other}/guest-identity`, { id: 'guest-identity', userId: other, kind: 'guest', state: 'active', lastActiveAt: 10, _etag: 'other' })
  await expect(existingGoogleOwner(config, '123', other)).resolves.toBe(guest)
  await expect(replaceGoogleOwner(config, '123', other, guest)).resolves.toBe(other)
  expect(archive.run).toHaveBeenCalledWith(config, guest, '123', other)
  vi.mocked(auditLegacyFootprint).mockResolvedValue('existing')
  await expect(reserveLegacyGoogleOwner(config, '123')).rejects.toMatchObject({ status: 409 })
})

it('restores the previous binding when the target cannot be reserved', async () => {
  await reserveLegacyGoogleOwner(config, '123')
  memory.rows.set(guestKey, { id: 'guest-identity', userId: guest, kind: 'guest', state: 'purging', lastActiveAt: 10, _etag: '0' })
  await expect(replaceGoogleOwner(config, '123', guest, '123')).rejects.toMatchObject({ status: 409 })
  expect(memory.rows.get('123/google-identity')).toMatchObject({ state: 'legacy', playerId: '123' })
  expect(archive.run).not.toHaveBeenCalled()
})

it('keeps the incumbent unchanged when deletion already owns its fence', async () => {
  const { requireAccountNotDeleting } = await import('../../src/account/accountDeletionStore.js')
  await reserveLegacyGoogleOwner(config, '123')
  vi.mocked(requireAccountNotDeleting).mockRejectedValueOnce(new HttpError(410, 'Deleting.'))
  await expect(replaceGoogleOwner(config, '123', guest, '123')).rejects.toMatchObject({ status: 410 })
  expect(memory.rows.get('123/google-identity')).toMatchObject({ state: 'legacy', playerId: '123' })
  expect(memory.rows.get(guestKey)).toMatchObject({ state: 'active' })
})

it('serializes concurrent retries for the same confirmed replacement', async () => {
  await reserveLegacyGoogleOwner(config, '123')
  const outcomes = await Promise.allSettled([
    replaceGoogleOwner(config, '123', guest, '123'),
    replaceGoogleOwner(config, '123', guest, '123'),
  ])
  expect(outcomes.some(result => result.status === 'fulfilled' && result.value === guest)).toBe(true)
  expect(memory.rows.get('123/google-identity')).toMatchObject({ state: 'bound', playerId: guest })
  expect(memory.rows.get(guestKey)).toMatchObject({ kind: 'registered', state: 'active' })
})

it('recovers an interrupted abort when a registered incumbent is being deleted', async () => {
  await linkGuestGoogleIdentity(config, guest, '123', async () => {})
  const other = `guest_${'b'.repeat(32)}`
  const otherKey = `${other}/guest-identity`
  memory.rows.set(otherKey, { id: 'guest-identity', userId: other, kind: 'guest', state: 'active', lastActiveAt: 10, _etag: 'other' })
  archive.run.mockImplementationOnce(async () => {
    const previous = memory.rows.get(guestKey)
    if (!previous) throw new Error('Missing incumbent')
    memory.rows.set(guestKey, { ...previous, state: 'purging', _etag: 'purging' })
    throw new ArchiveOwnerDeleting()
  })
  memory.failRelease = true
  await expect(replaceGoogleOwner(config, '123', other, guest)).rejects.toThrow('release interrupted')
  expect(memory.rows.get('123/google-identity')).toMatchObject({ state: 'replacementAborting' })
  await expect(reserveLegacyGoogleOwner(config, '123')).rejects.toMatchObject({ status: 409 })
  expect(memory.rows.get('123/google-identity')).toMatchObject({ state: 'bound', playerId: guest })
  expect(memory.rows.get(otherKey)).toMatchObject({ kind: 'guest', state: 'active' })
  expect(memory.rows.get(otherKey)).not.toHaveProperty('linkSubject')
  expect(archive.run).toHaveBeenCalledTimes(1)
})

it('keeps the incumbent’s Cup claim through repeated replacement and advances it next week', async () => {
  const week = FIRST_PARTITIONED_CUP_WEEK
  const other = `guest_${'b'.repeat(32)}`
  await reserveLegacyGoogleOwner(config, '123')
  await admitGoogleCupParticipation(config, '123', week)
  await replaceGoogleOwner(config, '123', guest, '123')
  await expect(admitGoogleCupParticipation(config, guest, week)).rejects.toMatchObject({ status: 409, message: expect.stringContaining('previous profile') })
  await expect(admitGoogleCupParticipation(config, '123', week)).rejects.toMatchObject({ status: 409 })

  memory.rows.set(`${other}/guest-identity`, { id: 'guest-identity', userId: other, kind: 'guest', state: 'active', lastActiveAt: 10, _etag: 'other' })
  await replaceGoogleOwner(config, '123', other, guest)
  await expect(admitGoogleCupParticipation(config, other, week, false)).rejects.toMatchObject({ status: 409 })
  expect(memory.rows.get('123/google-identity')?.cupParticipation).toEqual({ week, owner: '123' })

  await admitGoogleCupParticipation(config, other, week + 7)
  await expect(admitGoogleCupParticipation(config, other, week)).rejects.toMatchObject({ status: 409 })
  expect(memory.rows.get('123/google-identity')?.cupParticipation).toEqual({ week: week + 7, owner: other })
})

it('seeds a preexisting Cup entry while the old binding is fenced', async () => {
  const week = FIRST_PARTITIONED_CUP_WEEK - 7
  await reserveLegacyGoogleOwner(config, '123')
  vi.mocked(displacedCupParticipation).mockImplementationOnce(async () => {
    expect(memory.rows.get('123/google-identity')).toMatchObject({ state: 'replacementReserved' })
    await expect(admitGoogleCupParticipation(config, '123', week)).rejects.toMatchObject({ status: 409 })
    return week
  })
  await replaceGoogleOwner(config, '123', guest, '123')
  expect(memory.rows.get('123/google-identity')?.cupParticipation).toEqual({ week, owner: '123' })
  await expect(admitGoogleCupParticipation(config, guest, week)).rejects.toMatchObject({ status: 409 })
})

it('lets the replacement enter when the incumbent did not enter and preserves a read-only check', async () => {
  const week = FIRST_PARTITIONED_CUP_WEEK
  await reserveLegacyGoogleOwner(config, '123')
  await replaceGoogleOwner(config, '123', guest, '123')
  await admitGoogleCupParticipation(config, guest, week, false)
  expect(memory.rows.get('123/google-identity')?.cupParticipation).toBeUndefined()
  await admitGoogleCupParticipation(config, guest, week)
  expect(memory.rows.get('123/google-identity')?.cupParticipation).toEqual({ week, owner: guest })
})

it('rejects a new Google owner before writing a binding when creation is denied', async () => {
  const beforeCreate = vi.fn(async () => { throw new Error('creation denied') })
  await expect(reserveLegacyGoogleOwner(config, '123', beforeCreate)).rejects.toThrow('creation denied')
  expect(beforeCreate).toHaveBeenCalledWith('123')
  expect(memory.rows.has('123/google-identity')).toBe(false)
})

it('resolves an existing legacy or linked Google owner without charging creation', async () => {
  await reserveLegacyGoogleOwner(config, '123')
  await linkGuestGoogleIdentity(config, guest, '456', async () => {})
  const beforeCreate = vi.fn(async () => { throw new Error('creation denied') })
  await expect(reserveLegacyGoogleOwner(config, '123', beforeCreate)).resolves.toBe('123')
  await expect(reserveLegacyGoogleOwner(config, '456', beforeCreate)).resolves.toBe(guest)
  expect(beforeCreate).not.toHaveBeenCalled()
})

it('keeps a pending link intact when claiming a new legacy owner is denied', async () => {
  await expect(linkGuestGoogleIdentity(config, guest, '456', async () => { throw new Error('audit unavailable') }))
    .rejects.toThrow('audit unavailable')
  const beforeCreate = vi.fn(async () => { throw new Error('creation denied') })
  await expect(reserveLegacyGoogleOwner(config, '456', beforeCreate)).rejects.toThrow('creation denied')
  expect(beforeCreate).toHaveBeenCalledWith('456')
  expect(memory.rows.get('456/google-identity')).toMatchObject({ state: 'pending', playerId: guest })
  expect(memory.rows.get(guestKey)).toMatchObject({ kind: 'guest', state: 'active' })
})

it('resumes a confirmed replacement under a denied new-account policy without allowing a competing owner', async () => {
  await reserveLegacyGoogleOwner(config, '123')
  archive.run.mockRejectedValueOnce(new Error('unknown archive outcome'))
  await expect(replaceGoogleOwner(config, '123', guest, '123')).rejects.toThrow('unknown archive outcome')
  const beforeCreate = vi.fn(async () => { throw new Error('creation denied') })

  await expect(reserveLegacyGoogleOwner(config, '123', beforeCreate)).resolves.toBe(guest)
  await expect(reserveLegacyGoogleOwner(config, '789', beforeCreate)).rejects.toThrow('creation denied')

  expect(beforeCreate).toHaveBeenCalledExactlyOnceWith('789')
  expect(memory.rows.get('123/google-identity')).toMatchObject({ state: 'bound', playerId: guest })
  expect(memory.rows.has('789/google-identity')).toBe(false)
})

it('dispatches email Cup admission through the bound email record', async () => {
  const subject = `email_${'b'.repeat(64)}`
  const key = `${subject}/email-identity`
  const week = FIRST_PARTITIONED_CUP_WEEK
  memory.rows.set(guestKey, { id: 'guest-identity', userId: guest, kind: 'registered', state: 'active',
    linkSubject: subject, linkProvider: 'email', lastActiveAt: 10, _etag: 'identity' })
  memory.rows.set(key, { id: 'email-identity', userId: subject, playerId: guest, state: 'bound', _etag: 'binding' })
  await admitGoogleCupParticipation(config, guest, week, false)
  expect(memory.rows.get(key)?.cupParticipation).toBeUndefined()
  await admitGoogleCupParticipation(config, guest, week)
  expect(memory.rows.get(key)?.cupParticipation).toEqual({ week, owner: guest })
  memory.rows.set(key, { ...memory.rows.get(key), state: 'retired' })
  await expect(admitGoogleCupParticipation(config, guest, week)).rejects.toMatchObject({ status: 409 })
})
