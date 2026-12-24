import { describe, expect, it, vi } from 'vitest'
import { PushNotificationPreferences, type PushDeviceState, type PushNotificationDevice } from '@/application/progression/pushNotificationPreferences'

function fixture(platform: PushNotificationDevice['platform'] = 'android') {
  let state: PushDeviceState = { available: true, permitted: false }
  let account: { owner: string; epoch: number } | undefined = { owner: 'player-one', epoch: 1 }
  let token = 'device-one'
  const device: PushNotificationDevice = {
    platform,
    state: vi.fn(async () => state),
    requestNotificationPermission: vi.fn(async () => { state = { ...state, permitted: true }; return { permitted: true } }),
    markAutoPrompted: vi.fn(async () => { state = { ...state, autoPrompted: true } }),
    getToken: vi.fn(async () => ({ token })),
    activate: vi.fn(async registration => { state = { ...state, ...registration } }),
    deactivate: vi.fn(async () => {
      const previous = state
      state = { available: state.available, permitted: state.permitted, ...(state.autoPrompted ? { autoPrompted: true } : {}) }
      return previous
    }),
  }
  const mutate = vi.fn(async (_token: string, _enabled: boolean) => undefined)
  const preferences = new PushNotificationPreferences(device, () => account, mutate)
  return { preferences, device, mutate,
    setAccount: (value: typeof account) => { account = value },
    setToken: (value: string) => { token = value },
  }
}

describe('installation push consent', () => {
  it('never asks for permission on startup; explicit opt-in registers then enables the device', async () => {
    const { preferences, device, mutate } = fixture()
    await preferences.refresh()
    expect(device.requestNotificationPermission).not.toHaveBeenCalled()
    expect(mutate).not.toHaveBeenCalled()
    expect(await preferences.status()).toBe('off')
    await preferences.enable()
    expect(mutate).toHaveBeenCalledWith('device-one', true)
    expect(vi.mocked(device.activate).mock.invocationCallOrder[0]).toBeGreaterThan(mutate.mock.invocationCallOrder[0] ?? 0)
    expect(await preferences.status()).toBe('on')
  })

  it('requests browser permission from the explicit gesture before yielding to asynchronous work', async () => {
    const { preferences, device } = fixture('web')
    const pending = preferences.enable()
    expect(device.requestNotificationPermission).toHaveBeenCalledOnce()
    await pending
    expect(await preferences.status()).toBe('on')
  })

  it('does not send a registration when the OS permission is denied', async () => {
    const { preferences, device, mutate } = fixture()
    vi.mocked(device.requestNotificationPermission).mockResolvedValue({ permitted: false })
    await expect(preferences.enable()).rejects.toThrow('Allow notifications')
    expect(mutate).not.toHaveBeenCalled()
    expect(device.activate).not.toHaveBeenCalled()
  })

  it('rotates a token and removes the older registration on resume', async () => {
    const { preferences, setToken, mutate, device } = fixture()
    await preferences.enable()
    mutate.mockClear()
    setToken('device-two')
    await preferences.refresh()
    expect(mutate.mock.calls).toEqual([['device-two', true], ['device-one', false]])
    expect(await device.state()).toMatchObject({ owner: 'player-one', token: 'device-two' })
    expect(device.requestNotificationPermission).toHaveBeenCalledOnce()
  })

  it('revokes local display before unregistering, even when the network is offline', async () => {
    const { preferences, mutate } = fixture()
    await preferences.enable()
    mutate.mockRejectedValueOnce(new Error('Offline'))
    await expect(preferences.disable()).rejects.toThrow('Notifications are off on this device')
    expect(await preferences.status()).toBe('off')
  })

  it('allows a reopened browser without a session to revoke existing consent', async () => {
    const { preferences, setAccount, mutate } = fixture('web')
    await preferences.enable()
    mutate.mockClear()
    setAccount(undefined)
    expect(await preferences.status()).toBe('on')
    await preferences.disable()
    expect(await preferences.status()).toBe('signed-out')
    expect(mutate).not.toHaveBeenCalled()
  })

  it('does not carry consent to another account', async () => {
    const { preferences, setAccount, mutate, device } = fixture()
    await preferences.enable()
    mutate.mockClear()
    setAccount({ owner: 'player-two', epoch: 2 })
    await preferences.refresh()
    expect(device.deactivate).toHaveBeenCalledOnce()
    expect(mutate).not.toHaveBeenCalled()
    expect(await preferences.status()).toBe('off')
  })

  it('removes an accepted registration using the captured old owner when logout races with opt-in', async () => {
    const { preferences, mutate, setAccount, device } = fixture()
    let release: () => void = () => undefined
    let started: () => void = () => undefined
    const registered = new Promise<void>(resolve => { release = resolve })
    const sent = new Promise<void>(resolve => { started = resolve })
    mutate.mockImplementationOnce(async () => { started(); await registered; return undefined })
    const enabling = preferences.enable()
    await sent
    const cleanup = vi.fn(async (_token: string, _enabled: boolean) => undefined)
    const signingOut = preferences.disconnect('player-one', cleanup)
    setAccount(undefined)
    release()
    await expect(enabling).rejects.toThrow('Account changed')
    await signingOut
    expect(cleanup).toHaveBeenCalledWith('device-one', false)
    expect(device.activate).not.toHaveBeenCalled()
    expect(await preferences.status()).toBe('signed-out')
  })
})

it('automatically registers Android once on home entry after permission is granted', async () => {
  const { preferences, device, mutate } = fixture()
  await preferences.promptOnHome()
  await preferences.promptOnHome()
  expect(device.requestNotificationPermission).toHaveBeenCalledOnce()
  expect(mutate).toHaveBeenCalledExactlyOnceWith('device-one', true)
  await preferences.disable()
  await preferences.promptOnHome()
  expect(await preferences.status()).toBe('off')
})

it('does not repeat a denied Android permission prompt', async () => {
  const { preferences, device, mutate } = fixture()
  vi.mocked(device.requestNotificationPermission).mockResolvedValue({ permitted: false })
  await preferences.promptOnHome()
  await preferences.promptOnHome()
  expect(device.requestNotificationPermission).toHaveBeenCalledOnce()
  expect(mutate).not.toHaveBeenCalled()
})

it('does not automatically prompt browsers', async () => {
  const { preferences, device, mutate } = fixture('web')
  await preferences.promptOnHome()
  expect(device.requestNotificationPermission).not.toHaveBeenCalled()
  expect(mutate).not.toHaveBeenCalled()
})
