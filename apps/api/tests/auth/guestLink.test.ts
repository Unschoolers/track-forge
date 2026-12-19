import { beforeEach, expect, it, vi } from 'vitest'
import type { ApiConfig } from '../../src/infrastructure/config.js'
import { HttpError } from '../../src/http/http.js'

vi.mock('../../src/infrastructure/partitionSessionFence.js', () => ({
  readCurrentPartitionItem: (container: { item: (id: string, partition: string) => { read: () => Promise<unknown> } }, _field: string, partition: string, id: string) => container.item(id, partition).read(),
}))

const memory = vi.hoisted(() => ({ rows: new Map<string, Record<string, unknown>>(), revision: 0, failBind: false }))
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
vi.mock('../../src/auth/legacyFootprintAudit.js', () => ({ auditLegacyFootprint: vi.fn(async () => 'noEvidence') }))
import { auditLegacyFootprint } from '../../src/auth/legacyFootprintAudit.js'
import { admitLegacyGoogleSession, linkGuestGoogleIdentity, reserveLegacyGoogleOwner, retireGoogleBinding } from '../../src/auth/guestLink.js'

const config: ApiConfig = { cosmosEndpoint: 'https://example.test/', databaseId: 'test', googleClientId: 'test' }
const guest = `guest_${'a'.repeat(32)}`
const guestKey = `${guest}/guest-identity`
beforeEach(() => {
  vi.mocked(auditLegacyFootprint).mockReset().mockResolvedValue('noEvidence')
  memory.rows.clear()
  memory.revision = 0
  memory.failBind = false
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
