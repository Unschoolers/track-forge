import { beforeEach, expect, it, vi } from 'vitest'
import type { ApiConfig } from '../../src/infrastructure/config.js'
const memory = vi.hoisted(() => ({ rows: new Map<string, Record<string, unknown>>(), revision: 0, failBind: false }))
vi.mock('../../src/infrastructure/partitionSessionFence.js', () => ({
  readCurrentPartitionItem: (container: { item: (id: string, partition: string) => { read: () => Promise<unknown> } }, _field: string, partition: string, id: string) => container.item(id, partition).read(),
}))
vi.mock('../../src/infrastructure/cloudCosmos.js', () => ({
  cosmosContainer: () => ({
    item: (id: string, partition: string) => ({
      read: async () => {
        const row = memory.rows.get(`${partition}/${id}`)
        if (!row) throw { code: 404 }
        return { resource: { ...row } }
      },
      replace: async (row: Record<string, unknown>, options: { accessCondition: { condition: string } }) => {
        const key = `${partition}/${id}`, previous = memory.rows.get(key)
        if (!previous || previous._etag !== options.accessCondition.condition) throw { code: 412 }
        if (row.state === 'bound' && memory.failBind) { memory.failBind = false; throw new Error('offline') }
        memory.rows.set(key, { ...row, _etag: String(++memory.revision) })
      },
      delete: async (options: { accessCondition: { condition: string } }) => {
        const key = `${partition}/${id}`
        if (memory.rows.get(key)?._etag !== options.accessCondition.condition) throw { code: 412 }
        memory.rows.delete(key)
      },
    }),
    items: { create: async (row: Record<string, unknown>) => {
      const key = `${row.userId}/${row.id}`
      if (memory.rows.has(key)) throw { code: 409 }
      memory.rows.set(key, { ...row, _etag: String(++memory.revision) })
    } },
  }),
}))
import { existingEmailOwner, linkGuestEmailIdentity, resolveEmailPlayerId } from '../../src/auth/emailIdentity.js'
import { retireEmailBinding } from '../../src/auth/emailBinding.js'
import { resolveAccountKind } from '../../src/auth/identityStore.js'
const config: ApiConfig = { cosmosEndpoint: 'https://example.test/', databaseId: 'test', googleClientId: 'test' }
const guest = `guest_${'a'.repeat(32)}`
const other = `guest_${'b'.repeat(32)}`
const subject = `email_${'c'.repeat(64)}`
const guestKey = `${guest}/guest-identity`
const bindingKey = `${subject}/email-identity`
const admit = vi.fn(async (_subject: string) => {})
beforeEach(() => {
  memory.rows.clear()
  memory.revision = 0
  memory.failBind = false
  admit.mockClear()
  memory.rows.set(guestKey, { id: 'guest-identity', userId: guest, kind: 'guest', state: 'active', lastActiveAt: 1, _etag: '0', recoveryVerifier: 'retained' })
})
it('allocates one opaque registered owner for concurrent sign-ins', async () => {
  const owners = await Promise.all([resolveEmailPlayerId(config, subject, admit), resolveEmailPlayerId(config, subject, admit)])
  expect(owners[0]).toBe(owners[1])
  expect(owners[0]).toMatch(/^guest_[a-f0-9]{32}$/)
  await expect(resolveAccountKind(config, owners[0])).resolves.toBe('registered')
  const count = admit.mock.calls.length
  await expect(resolveEmailPlayerId(config, subject, admit)).resolves.toBe(owners[0])
  expect(admit).toHaveBeenCalledTimes(count)
})
it('upgrades the exact guest and refuses another owner', async () => {
  await expect(existingEmailOwner(config, subject, guest)).resolves.toBeUndefined()
  await expect(linkGuestEmailIdentity(config, guest, subject)).resolves.toEqual({ userId: guest, kind: 'registered' })
  expect(memory.rows.get(guestKey)).toMatchObject({ kind: 'registered', linkProvider: 'email', linkSubject: subject, recoveryVerifier: 'retained' })
  await expect(resolveAccountKind(config, guest)).resolves.toBe('registered')
  await expect(existingEmailOwner(config, subject, other)).resolves.toBe(guest)
  await expect(linkGuestEmailIdentity(config, other, subject)).rejects.toMatchObject({ status: 409 })
})
it('resumes interrupted linking through verified email', async () => {
  memory.failBind = true
  await expect(linkGuestEmailIdentity(config, guest, subject)).rejects.toThrow('offline')
  await expect(resolveAccountKind(config, guest)).rejects.toMatchObject({ status: 401 })
  await expect(resolveEmailPlayerId(config, subject, admit)).resolves.toBe(guest)
  expect(admit).not.toHaveBeenCalled()
})
it('recovers an interrupted link before claiming the guest', async () => {
  memory.rows.set(bindingKey, { id: 'email-identity', userId: subject, playerId: guest, state: 'pending', _etag: '1' })
  await expect(resolveEmailPlayerId(config, subject, admit)).resolves.toBe(guest)
  expect(admit).not.toHaveBeenCalled()
})
it('releases an interrupted link only after its target becomes unavailable', async () => {
  memory.rows.set(bindingKey, { id: 'email-identity', userId: subject, playerId: guest, state: 'pending', _etag: '1' })
  memory.rows.set(guestKey, { id: 'guest-identity', userId: guest, kind: 'guest', state: 'purging', lastActiveAt: 1, _etag: '2' })
  expect(await resolveEmailPlayerId(config, subject, admit)).not.toBe(guest)
  expect(admit).toHaveBeenCalledWith(subject)
})
it('never recreates retired accounts', async () => {
  await linkGuestEmailIdentity(config, guest, subject)
  await retireEmailBinding(config, subject, guest)
  await expect(resolveEmailPlayerId(config, subject, admit)).rejects.toMatchObject({ status: 409 })
  await expect(resolveAccountKind(config, guest)).rejects.toMatchObject({ status: 401 })
  expect(admit).not.toHaveBeenCalled()
})
it('rejects malformed subjects and corrupted bindings', async () => {
  await expect(resolveEmailPlayerId(config, '123', admit)).rejects.toMatchObject({ status: 401 })
  memory.rows.set(bindingKey, { id: 'email-identity', userId: subject, playerId: '123', state: 'bound', _etag: '1' })
  await expect(resolveEmailPlayerId(config, subject, admit)).rejects.toThrow('Invalid email identity binding.')
})
