import type { DriverBindings } from '@/application/controls/driverBindings'
import type { UpdateInfo } from '@/application/updates/updateProvider'
import type { CloudProgressPort, CloudSyncInfo } from '@/application/progression/cloudProgress'
import type { AppSnapshot } from '@/application/appState'
import type { AudioVolumeSetting } from '@/application/audioVolume'

export type OptionsTab = 'profile' | 'race' | 'audio' | 'controls' | 'display' | 'updates'

export interface BindingSettings {
  read(): DriverBindings
  save(bindings: DriverBindings): boolean
}

export interface OptionsActions {
  readonly bindings?: BindingSettings | undefined
  readonly close: () => void
  readonly editAvatar?: () => void
  readonly editTopper?: () => void
  readonly editPlayerName: () => void
  readonly preferences: (preferences: AppSnapshot['preferences']) => void
  readonly setDifficulty?: (difficulty: AppSnapshot['preferences']['difficulty']) => void
  readonly previewVolume: (setting: AudioVolumeSetting, volume: number) => void
  readonly setVolume: (setting: AudioVolumeSetting, volume: number) => void
}

export interface OptionsNavigation {
  readonly initialTab?: 'updates' | 'profile' | undefined
  readonly availableUpdate?: UpdateInfo | null
  readonly requiredUpdate?: boolean
  readonly cloudProgress?: CloudProgressPort | undefined
  readonly playOnline?: (() => void) | undefined
  readonly syncDevice?: ((recoverMissing?: boolean) => Promise<string>) | undefined
  readonly cloudSyncInfo?: (() => CloudSyncInfo) | undefined
  readonly subscribeCloudSync?: ((listener: () => void) => () => void) | undefined
  readonly registerCloudPanelCleanup?: ((cleanup: () => void) => void) | undefined
  readonly disableDeviceSync?: (() => void) | undefined
  readonly enableDeviceSync?: ((owner: string) => void) | undefined
  readonly careerAccountReady?: (() => void) | undefined
}
