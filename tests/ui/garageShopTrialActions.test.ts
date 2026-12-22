// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import type { AppSnapshot } from '@/application/appState'
import type { CloudAccount } from '@/application/progression/cloudProgress'
import { DEFAULT_PLAYER_BUILDS } from '@/domain/race/playerStatAllocation'
import { garageShopTrialActions } from '@/ui/garageShopTrialActions'
import { createPauseModal } from '@/ui/modals/pauseModal'

const appearance = { car: 'blue', paint: 'factory', finish: 'metallic' } as const

function fixture() {
  const state = { mode: 'home', overlay: { type: 'garage', returnTo: 'home' } } as AppSnapshot
  const controller = { snapshot: () => state, dispatch: vi.fn() }
  const account: CloudAccount = { userId: 'guest_trial', progress: null }
  let epoch = 1
  const cloud = { snapshot: () => account, accountEpoch: () => epoch }
  const lifetime = new AbortController()
  return { state, controller, cloud, lifetime, switchProfile: () => { epoch++ } }
}

it('opens a public factory test from the Garage without requesting owner privileges or saving the draft', async () => {
  const { controller, cloud, state, lifetime } = fixture()
  const actions = garageShopTrialActions(state, controller, cloud, lifetime.signal)
  await actions.shopTestDrive?.(appearance, DEFAULT_PLAYER_BUILDS, new AbortController().signal)
  expect(controller.dispatch).toHaveBeenCalledExactlyOnceWith({
    type: 'test-drive-shop', appearance, draft: DEFAULT_PLAYER_BUILDS, accountEpoch: 1,
  })
})

it('rejects a closed Garage, a cancelled selection or a profile change before dispatch', async () => {
  for (const action of ['close', 'cancel', 'switch']) {
    const { controller, cloud, state, lifetime, switchProfile } = fixture()
    const request = new AbortController()
    const actions = garageShopTrialActions(state, controller, cloud, lifetime.signal)
    if (action === 'close') lifetime.abort()
    if (action === 'cancel') request.abort()
    if (action === 'switch') switchProfile()
    await expect(actions.shopTestDrive?.(appearance, DEFAULT_PLAYER_BUILDS, request.signal)).rejects.toThrow()
    expect(controller.dispatch).not.toHaveBeenCalled()
  }
})

it('keeps active races out of the trial and offers a route back to Garage instead of abandoning a race', () => {
  const { controller, cloud, state, lifetime } = fixture()
  const blocked = garageShopTrialActions({ ...state, overlay: { type: 'garage', returnTo: 'pause' } }, controller, cloud, lifetime.signal)
  expect(blocked.shopTestDrive).toBeUndefined()
  expect(blocked.shopTrialUnavailable).toBeTruthy()
  const abandon = vi.fn()
  const pause = createPauseModal({ shopTrial: true, resume: vi.fn(), restart: vi.fn(), abandon, options: vi.fn() })
  const buttons = [...pause.querySelectorAll('button')]
  expect(buttons.map(button => button.textContent)).toContain('RETURN TO GARAGE')
  expect(pause.textContent).not.toMatch(/ABANDON RACE|OPTIONS/)
  buttons.find(button => button.textContent === 'RETURN TO GARAGE')?.click()
  expect(abandon).toHaveBeenCalledTimes(1)
})
