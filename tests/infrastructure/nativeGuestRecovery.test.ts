import { beforeEach, describe, expect, it, vi } from 'vitest'

const native = vi.hoisted(() => ({
  platform: 'android',
  read: vi.fn(),
  create: vi.fn(),
  clear: vi.fn(),
}))
vi.mock('@capacitor/core', () => ({
  Capacitor: { getPlatform: () => native.platform },
  registerPlugin: () => ({ readGuestRecovery: native.read, createGuestRecovery: native.create, clearGuestRecovery: native.clear }),
}))
import { createNativeGuestRecoveryStorage } from '@/infrastructure/auth/nativeGuestRecovery'

describe('native guest recovery storage', () => {
  beforeEach(() => {
    native.platform = 'android'
    native.read.mockReset()
    native.create.mockReset()
    native.clear.mockReset()
  })

  it('passes through the native slot and its atomic creation result', async () => {
    const store = createNativeGuestRecoveryStorage()
    if (!store) throw new Error('Android guest storage unavailable')
    native.read.mockResolvedValueOnce({}).mockResolvedValueOnce({ data: 'saved' })
    native.create.mockResolvedValueOnce({ created: true }).mockResolvedValueOnce({ created: false })
    expect(await store.read()).toBeUndefined()
    expect(await store.createIfAbsent('saved')).toBe(true)
    expect(await store.createIfAbsent('other')).toBe(false)
    expect(native.create).toHaveBeenNthCalledWith(1, { data: 'saved' })
    expect(await store.read()).toBe('saved')
    native.clear.mockResolvedValueOnce({ cleared: false }).mockResolvedValueOnce({ cleared: true })
    expect(await store.clearIfMatches('other')).toBe(false)
    expect(await store.clearIfMatches('saved')).toBe(true)
    expect(native.clear).toHaveBeenLastCalledWith({ data: 'saved' })
  })

  it('propagates storage failures and does not offer insecure fallback', async () => {
    const store = createNativeGuestRecoveryStorage()
    if (!store) throw new Error('Android guest storage unavailable')
    native.create.mockRejectedValueOnce(new Error('unavailable'))
    await expect(store.createIfAbsent('credential')).rejects.toThrow('unavailable')
    for (const platform of ['web', 'windows']) {
      native.platform = platform
      expect(createNativeGuestRecoveryStorage()).toBeUndefined()
    }
  })
})
