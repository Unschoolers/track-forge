import { GAME_NAME } from '@/domain/gameBrand'
import type { AppSnapshot } from '@/application/appState'
import { createCloudProgressPanel } from '@/ui/components/cloudProgressPanel'
import { button, element } from '@/ui/dom'
import { createModalFrame } from '@/ui/modals/modalFrame'
import type { OptionsActions, OptionsNavigation, OptionsTab } from './optionsContracts'
import { captureOptionsTab, mountOptionsTabs } from './optionsTabs'
import { appendProfileOptions, appendRaceOptions, appendAudioOptions, appendDisplayOptions, appendControlOptions } from './optionsPreferences'
import { appendUpdateOptions } from './optionsUpdates'

export function createOptionsModal(
  state: AppSnapshot,
  actions: OptionsActions,
  navigation: OptionsNavigation = {},
): HTMLElement {
  const inRace = state.overlay.type === 'options' && state.overlay.returnTo === 'race'
  const frame = createModalFrame(
    navigation.requiredUpdate ? 'Update required' : 'Options',
    navigation.requiredUpdate ? 'Install the latest version to continue online. Your saved data stays on this device.'
      : inRace ? 'Comfort and feedback settings.' : 'Race, comfort, and feedback settings.',
    navigation.requiredUpdate ? undefined : actions.close,
    'options-modal',
  )
  const tabSections = new Map<OptionsTab, HTMLElement>()
  const capture = (tab: OptionsTab, render: () => boolean | undefined) => captureOptionsTab(frame, tabSections, tab, render)
  if (navigation.requiredUpdate && navigation.availableUpdate) {
    frame.overlay.dataset.requiredUpdate = navigation.availableUpdate.version
    capture('updates', () => appendUpdateOptions(frame, navigation))
    const panel = tabSections.get('updates')
    if (panel) frame.body.append(panel)
    else frame.body.append(element('p', 'modal-subtitle', `Install the latest official ${GAME_NAME} release.`))
    return frame.overlay
  }
  capture('profile', () => { appendProfileOptions(frame, state, actions, navigation.cloudProgress?.snapshot()?.accountKind === 'guest'); return undefined })
  if (!inRace) capture('race', () => { appendRaceOptions(frame, state, actions); return undefined })
  capture('audio', () => { appendAudioOptions(frame, state, actions); return undefined })
  capture('display', () => { appendDisplayOptions(frame, state, actions); return undefined })
  capture('controls', () => { appendControlOptions(frame, state, actions); return undefined })
  capture('updates', () => appendUpdateOptions(frame, navigation))
  let cloudPanelMounted = false
  mountOptionsTabs(frame, tabSections, navigation.initialTab, (tab) => {
    if (tab === 'profile' && !cloudPanelMounted && navigation.cloudProgress && state.overlay.type === 'options' && state.overlay.returnTo === 'home') {
      cloudPanelMounted = true
      tabSections.get('profile')?.prepend(createCloudProgressPanel(navigation.cloudProgress, undefined, navigation.syncDevice, { secureAccount: () => actions.editAvatar?.(), disableDeviceSync: navigation.disableDeviceSync, syncInfo: navigation.cloudSyncInfo, subscribeSync: navigation.subscribeCloudSync, registerCleanup: navigation.registerCloudPanelCleanup, enableDeviceSync: navigation.enableDeviceSync, careerAccountReady: navigation.careerAccountReady }))
    }
  })
  frame.footer.append(button('DONE', 'options-done', actions.close, 'button button-primary'))
  return frame.overlay
}
