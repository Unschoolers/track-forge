import { expect, it, vi } from 'vitest'
import type { AppSnapshot } from '@/application/appState'
import type { CloudAccount, CloudProgressPort } from '@/application/progression/cloudProgress'
import { MONSTER_TRUCK_SKIN_ID, VINTAGE_SKIN_ID, studioSkinId } from '@/domain/progression/vehicleSkins'
import { garageSkinTrialActions } from '@/ui/garageSkinTrialActions'
import type { UiControllerPort } from '@/ui/uiHostPorts'

const state = { mode: 'home', overlay: { type: 'garage', returnTo: 'race-setup' }, cupPracticeAllowed: true } as AppSnapshot
const skin = studioSkinId('red:firecrow', 'a'.repeat(64))
function fixture(allowed = true) {
  const account: CloudAccount = { userId: 'owner', cupPracticeAllowed: allowed, progress: null }
  const controller: UiControllerPort = { snapshot: () => state, dispatch: vi.fn(), subscribe: vi.fn() }
  const catalog = vi.fn(async () => [{ id: skin, label: 'FireCrow' }])
  let epoch = 1
  const cloud = { snapshot: () => account, accountEpoch: () => epoch, vehicleSkinCatalog: catalog } as unknown as CloudProgressPort
  const abort = new AbortController()
  const actions = garageSkinTrialActions(state, controller, cloud, abort.signal)
  return { actions, controller, catalog, abort, revoke: () => { epoch++ } }
}

it('only offers an owner the published skin catalog and a temporary test drive', async () => {
  const denied = fixture(false)
  expect(denied.actions.previewCatalog).toBeUndefined()
  expect(denied.actions.testDrive).toBeUndefined()
  expect(denied.catalog).not.toHaveBeenCalled()
  const owner = fixture()
  expect(await owner.actions.previewCatalog?.()).toEqual([{ id: skin, label: 'FireCrow' }])
  await owner.actions.testDrive?.('yellow', VINTAGE_SKIN_ID)
  expect(owner.controller.dispatch).toHaveBeenCalledExactlyOnceWith({ type: 'test-drive-skin', car: 'yellow', skin: VINTAGE_SKIN_ID })
  await expect(owner.actions.testDrive?.('yellow', MONSTER_TRUCK_SKIN_ID)).rejects.toThrow('different car')
})

it('rejects stale catalog results and canceled tests after the garage or account changes', async () => {
  const owner = fixture()
  const pending = owner.actions.previewCatalog?.()
  owner.revoke()
  await expect(pending).rejects.toThrow('owner garage')
  await expect(owner.actions.testDrive?.('yellow', VINTAGE_SKIN_ID)).rejects.toThrow('owner garage')
  expect(owner.controller.dispatch).not.toHaveBeenCalled()
  const reopened = fixture()
  const request = new AbortController()
  const drive = reopened.actions.testDrive?.('yellow', VINTAGE_SKIN_ID, request.signal)
  request.abort()
  await expect(drive).rejects.toThrow('owner garage')
  expect(reopened.controller.dispatch).not.toHaveBeenCalled()
})
