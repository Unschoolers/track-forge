import { describe, expect, it, vi } from 'vitest'
import { PlayerIdentityCoordinator } from '@/application/progression/playerIdentityCoordinator'
import { profileAvatarContext } from '@/application/progression/profileAvatarContext'
import type { AppSnapshot } from '@/application/appState'
import type { CloudProgressPort } from '@/application/progression/cloudProgress'

function fixture(id: string | null, progress: Record<string, unknown> = {}) {
  let state = { preferences: { profileAvatarId: id }, overlay: { type: 'none' } } as unknown as AppSnapshot
  let owner = 'one'
  let epoch = 1
  let rehearsing = false
  let accountKind: 'guest' | 'registered' = 'registered'
  let operation: ((service: CloudProgressPort) => Promise<void>) | undefined
  const equip = vi.fn(async () => ({ userId: owner, progress }))
  const cloud = { snapshot: () => ({ userId: owner, progress, accountKind,
    ...(rehearsing ? { rehearsal: { runId: 'preview' } } : {}) }), accountEpoch: () => epoch, equipProfileAvatar: equip } as unknown as CloudProgressPort
  const save = vi.fn(() => true)
  const identity = new PlayerIdentityCoordinator({ cloudProgress: cloud, preferencesStore: { save, load: vi.fn() },
    nearby: undefined, library: {} as never, createCreatorId: undefined, isOnline: () => true,
    snapshot: () => state, update: next => { state = next }, isDestroyed: () => false,
    cloudBusy: () => false, persistencePending: () => false, canRegister: () => true,
    cloudOwner: () => owner, isEditorDirty: () => false, persist: () => {},
    runCloudMutation: work => { operation = work; return true },
  })
  return { identity, cloud, equip, save, setRehearsal: (active: boolean) => { rehearsing = active; epoch++ }, state: () => state, run: () => operation?.(cloud), switchOwner: () => { owner = 'two'; epoch++ }, setGuest: () => { accountKind = 'guest' } }
}

describe('account-bound starter import', () => {
  it('serializes an explicit none and consumes the pending choice', async () => {
    const f = fixture(null)
    f.identity.registerLocalPlayerName()
    expect(f.equip).not.toHaveBeenCalled()
    expect(f.state().preferences.profileAvatarPendingOwner).toBe('one')
    await f.run()
    expect(f.equip).toHaveBeenCalledWith(null)
    expect(f.state().preferences.profileAvatarId).toBeUndefined()
    expect(f.state().preferences.profileAvatarPendingOwner).toBeUndefined()
  })
  it('does not import after account switches while queued', async () => {
    const f = fixture('starter:rebel')
    f.identity.registerLocalPlayerName()
    f.switchOwner()
    await f.run()
    expect(f.equip).not.toHaveBeenCalled()
    f.identity.registerLocalPlayerName()
    expect(f.state().preferences.profileAvatarPendingOwner).toBe('one')
  })
  it('consumes a pending choice when the server has explicit none or a legacy outfit', async () => {
    for (const progress of [{ profileAvatarId: null }, { ownedOutfits: ['blue:s1-legendary'], equippedOutfits: { blue: 'blue:s1-legendary' } }]) {
      const f = fixture('starter:rebel', progress)
      f.identity.registerLocalPlayerName()
      await f.run()
      expect(f.equip).not.toHaveBeenCalled()
      expect(f.state().preferences.profileAvatarId).toBeUndefined()
    }
  })
  it('does not display a different account pending portrait while offline', () => {
    const state = { preferences: { profileAvatarId: 'starter:rebel', profileAvatarPendingOwner: 'one' }, profileAvatarAccount: 'two' } as unknown as AppSnapshot & { profileAvatarAccount: string }
    expect(profileAvatarContext(state)).toEqual({})
  })
})

it('never imports a starter portrait for a guest, including a queued mutation', async () => {
  const guest = fixture('starter:rebel')
  guest.setGuest()
  guest.identity.registerLocalPlayerName()
  await guest.run()
  expect(guest.equip).not.toHaveBeenCalled()
  expect(guest.save).not.toHaveBeenCalled()
  const pending = fixture('starter:rebel')
  pending.identity.registerLocalPlayerName()
  pending.setGuest()
  await pending.run()
  expect(pending.equip).not.toHaveBeenCalled()
})

it('preserves the pending starter avatar for the live account across rehearsal', async () => {
  const f = fixture('starter:rebel')
  f.setRehearsal(true)
  f.identity.registerLocalPlayerName()
  await f.run()
  expect(f.save).not.toHaveBeenCalled()
  expect(f.equip).not.toHaveBeenCalled()
  expect(f.state().preferences.profileAvatarId).toBe('starter:rebel')
  f.setRehearsal(false)
  f.identity.registerLocalPlayerName()
  await f.run()
  expect(f.equip).toHaveBeenCalledExactlyOnceWith('starter:rebel')
  expect(f.state().preferences.profileAvatarId).toBeUndefined()
})
