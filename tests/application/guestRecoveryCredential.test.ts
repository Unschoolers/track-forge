import { createHash } from 'node:crypto'
import { expect, it, vi } from 'vitest'
import { readExistingGuestRecovery, prepareGuestRecovery, type GuestRecoveryStorage } from '@/application/progression/guestRecoveryCredential'

function fixture(initial?: string) {
  let raw = initial
  const write = vi.fn(async (value: string) => { if (raw !== undefined) return false; raw = value; return true })
  const storage: GuestRecoveryStorage = { read: async () => raw, createIfAbsent: write }
  return { storage, write, value: () => raw }
}

it('persists one credential before returning and reuses it after restart', async () => {
  const f = fixture()
  const first = await prepareGuestRecovery(f.storage, null)
  expect(JSON.parse(f.value() ?? '{}')).toEqual(first)
  const expected = createHash('sha256').update('trackforge:guest-owner:v1').update('\0').update(first.secret).digest('hex').slice(0, 32)
  expect(first.expectedUserId).toBe(`guest_${expected}`)
  expect(first.secret).toMatch(/^[A-Za-z0-9_-]{43}$/)
  expect(await prepareGuestRecovery(f.storage, 'guest')).toEqual(first)
  expect(f.write).toHaveBeenCalledTimes(1)
})

it('never prepares guest credentials while a registered session is selected', async () => {
  const f = fixture()
  await expect(prepareGuestRecovery(f.storage, 'registered')).rejects.toThrow('registered')
  expect(f.write).not.toHaveBeenCalled()
  expect(f.value()).toBeUndefined()
})

it.each(['{', '{}', JSON.stringify({ secret: 'bad', expectedUserId: 'guest_bad' }), JSON.stringify({ secret: 'A'.repeat(43), expectedUserId: `guest_${'f'.repeat(32)}` })])('rejects malformed or inconsistent stored credential without overwriting', async raw => {
  const f = fixture(raw)
  await expect(prepareGuestRecovery(f.storage, null)).rejects.toThrow()
  expect(f.value()).toBe(raw)
  expect(f.write).not.toHaveBeenCalled()
})

it('concurrent attempts converge on the credential atomically stored first', async () => {
  const f = fixture()
  const [a, b] = await Promise.all([prepareGuestRecovery(f.storage, null), prepareGuestRecovery(f.storage, null)])
  expect(a).toEqual(b)
  expect(JSON.parse(f.value() ?? '{}')).toEqual(a)
})

it('propagates secure storage failures before returning credentials', async () => {
  const f = fixture()
  f.write.mockRejectedValueOnce(new Error('secure storage unavailable'))
  await expect(prepareGuestRecovery(f.storage, null)).rejects.toThrow('secure storage unavailable')
  expect(f.value()).toBeUndefined()
})

it('does not access browser localStorage', async () => {
  const getItem = vi.fn(() => { throw new Error('browser storage is forbidden') })
  const setItem = vi.fn(() => { throw new Error('browser storage is forbidden') })
  vi.stubGlobal('localStorage', { getItem, setItem })
  try {
    await prepareGuestRecovery(fixture().storage, null)
    expect(getItem).not.toHaveBeenCalled()
    expect(setItem).not.toHaveBeenCalled()
  } finally { vi.unstubAllGlobals() }
})

it('reads only matching existing recovery credentials without creating a new one', async () => {
  const f = fixture()
  expect(await readExistingGuestRecovery(f.storage, 'guest_missing')).toBeUndefined()
  const credential = await prepareGuestRecovery(f.storage, null)
  expect(await readExistingGuestRecovery(f.storage, 'guest_other')).toBeUndefined()
  expect(await readExistingGuestRecovery(f.storage, credential.expectedUserId)).toEqual(credential)
})
