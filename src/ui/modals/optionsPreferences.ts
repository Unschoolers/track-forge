import { profileAvatarContext } from '@/application/progression/profileAvatarContext'
import type { AppSnapshot } from '@/application/appState'
import { DEFAULT_FRAME_RATE_LIMIT, FRAME_RATE_LIMITS } from '@/application/ports/storage'
import { profileAvatarOptions, selectedProfileAvatarId } from '@/domain/progression/profileAvatars'
import { createRacerPortrait } from '@/ui/components/racerPortrait'
import { audioVolumes } from '@/application/audioVolume'
import { DIFFICULTY_IDS } from '@/domain/model'
import { DIFFICULTY_SPECS } from '@/domain/config'
import { createToggleRow } from '@/ui/components/toggleRow'
import { createVolumeRow } from '@/ui/components/volumeRow'
import { button, createUiSurface, element } from '@/ui/dom'
import { DEFAULT_PLAYER_IDENTITY, TOPPER_ICONS } from '@/application/multiplayer/playerIdentity'
import { createTopperMarker } from '@/ui/components/playerTopperPicker'
import { createGhostToggle } from './ghostVisibilityToggle'
import type { ModalFrame } from './modalFrame'
import type { OptionsActions } from './optionsContracts'
import { createButtonMapping } from './buttonMapping'
import { openTouchLayoutEditor } from './touchLayoutEditor'
import { optionsTabIcon } from './optionsTabs'

function createProfileAction(
  label: string, summary: string, preview: HTMLElement, action: string, activate: () => void,
): HTMLButtonElement {
  const control = button('', action, activate, 'tf-menu-action tf-menu-action--secondary options-profile-action')
  const copy = element('span', 'options-profile-action-copy')
  copy.append(element('strong', undefined, label), element('span', 'options-profile-summary', summary))
  const chevron = element('span', 'options-profile-chevron', '›')
  chevron.setAttribute('aria-hidden', 'true')
  control.append(preview, copy, chevron)
  control.setAttribute('aria-label', `Change profile ${label.toLowerCase()}: ${summary}`)
  return control
}

export function appendProfileOptions(frame: ModalFrame, state: AppSnapshot, actions: OptionsActions, guest = false): void {
  const profile = createUiSurface('section', 'setup-section')
  const nameRow = element('div', 'options-name-row')
  const nameCopy = element('div', 'options-name-copy')
  nameCopy.append(element('h3', 'setup-label', 'Display name'),
    element('strong', 'options-display-name', state.preferences.displayName ?? 'Not set'))
  const edit = button('', 'edit-player-name', actions.editPlayerName, 'button button-secondary options-name-edit')
  edit.setAttribute('aria-label', 'Change player name')
  edit.title = 'Change player name'
  const pencil = optionsTabIcon('profile')
  pencil.querySelector('path')?.setAttribute('d', 'm15 5 4 4M4 20l4-1L20 7a2.8 2.8 0 0 0-4-4L4 15l-1 5z')
  edit.append(pencil)
  nameRow.append(nameCopy, edit)
  profile.append(nameRow)
  frame.body.append(profile)
  const context = guest ? {} : profileAvatarContext(state)
  const avatarId = selectedProfileAvatarId(context)
  const avatarOption = profileAvatarOptions(context).find(option => option.id === avatarId)
  const identity = state.preferences.playerIdentity ?? DEFAULT_PLAYER_IDENTITY
  frame.body.append(
    createProfileAction('Avatar', guest ? 'Secure your account to choose' : avatarOption?.label ?? 'Default avatar',
      createRacerPortrait(state.preferences.displayName ?? '?', avatarOption?.portrait),
      'edit-profile-avatar', () => actions.editAvatar?.()),
    createProfileAction('Topper', `${TOPPER_ICONS[identity.icon]} · ${identity.color}`,
      createTopperMarker(identity), 'edit-profile-topper', () => actions.editTopper?.()),
  )
}

export function appendRaceOptions(frame: ModalFrame, state: AppSnapshot, actions: OptionsActions): void {
  const selection = state.raceAgainSelection
  const selected = state.overlay.type === 'options' && state.overlay.returnTo === 'race-setup' &&
    selection && selection.trackId === state.currentTrack?.id ? selection.choices.difficulty : state.preferences.difficulty
  const raceSettings = createUiSurface('section', 'options-race-settings', 'dense')
  const difficulty = createUiSurface('section', 'setup-section')
  difficulty.append(element('h3', 'setup-label', 'AI DIFFICULTY'))
  const difficultyRow = element('div', 'choice-row')
  for (const id of DIFFICULTY_IDS) {
    const choice = button(
      DIFFICULTY_SPECS[id].name.toUpperCase(),
      `difficulty-${id}`,
      () => actions.setDifficulty ? actions.setDifficulty(id) : actions.preferences({
          ...state.preferences,
          difficulty: id,
        }),
      `setup-choice${id === selected ? ' active' : ''}`,
    )
    choice.dataset.difficulty = id
    choice.setAttribute(
      'aria-pressed',
      String(id === selected),
    )
    difficultyRow.append(choice)
  }
  difficulty.append(
    difficultyRow,
    element(
      'p',
      'modal-subtitle',
      DIFFICULTY_SPECS[selected].description,
    ),
  )
  raceSettings.append(difficulty)
  frame.body.append(raceSettings)
}

export function appendAudioOptions(frame: ModalFrame, state: AppSnapshot, actions: OptionsActions): void {
  const volumes = audioVolumes(state.preferences)
  for (const [setting, label] of [['musicVolume', 'Music'], ['soundEffectsVolume', 'Sound Effects']] as const) {
    frame.body.append(createVolumeRow(
      label,
      setting,
      volumes[setting],
      (volume) => actions.previewVolume(setting, volume),
      (volume) => actions.setVolume(setting, volume),
    ))
  }
}

type PreferenceChoice<T> = { readonly value: T; readonly label: string; readonly action: string }

type PreferenceChoices<T> = {
  readonly title: string
  readonly ariaLabel?: string
  readonly selected: T
  readonly choices: readonly PreferenceChoice<T>[]
  readonly select: (value: T) => void
}

function createPreferenceChoices<T>(options: PreferenceChoices<T>): HTMLElement {
  const section = createUiSurface('section', 'setup-section')
  section.append(element('h3', 'setup-label', options.title), preferenceRow(options))
  return section
}

function preferenceRow<T>(options: PreferenceChoices<T>): HTMLElement {
  const row = element('div', 'choice-row')
  row.setAttribute('role', 'group')
  row.setAttribute('aria-label', options.ariaLabel ?? options.title)
  for (const { value, label, action } of options.choices) {
    const selected = options.selected === value
    const choice = button(label, action, () => options.select(value), `setup-choice${selected ? ' active' : ''}`)
    choice.setAttribute('aria-pressed', String(selected))
    row.append(choice)
  }
  return row
}

export function appendDisplayOptions(frame: ModalFrame, state: AppSnapshot, actions: OptionsActions): void {
  frame.body.append(
    createToggleRow(
      'Haptics',
      'Surface and curb vibration.',
      state.preferences.hapticsEnabled,
      'toggle-haptics',
      () =>
        actions.preferences({
          ...state.preferences,
          hapticsEnabled: !state.preferences.hapticsEnabled,
        }),
    ),
    createToggleRow(
      'Comfort camera',
      'Slower rotation, steady zoom and closer framing on large screens.',
      state.preferences.comfortCameraEnabled === true,
      'toggle-comfort-camera',
      () => actions.preferences({
        ...state.preferences,
        comfortCameraEnabled: !state.preferences.comfortCameraEnabled,
      }),
    ),
    createToggleRow(
      'Show FPS',
      'Display the current frame rate during a race.',
      state.preferences.showFps === true,
      'toggle-show-fps',
      () => actions.preferences({
        ...state.preferences,
        showFps: !state.preferences.showFps,
      }),
    ),
    createGhostToggle(state.preferences.showGhost, () =>
      actions.preferences({ ...state.preferences, showGhost: state.preferences.showGhost === false }),
    ),
  )
  if (!state.preferences.comfortCameraEnabled) frame.body.append(
    createToggleRow(
      'Dynamic zoom',
      'Zoom in for curves and out on long straights.',
      state.preferences.dynamicZoomEnabled,
      'toggle-zoom',
      () =>
        actions.preferences({
          ...state.preferences,
          dynamicZoomEnabled:
            !state.preferences.dynamicZoomEnabled,
        }),
    ),
  )
  const quality = createPreferenceChoices({
    title: 'GRAPHICS QUALITY',
    ariaLabel: 'Graphics quality',
    selected: state.preferences.graphicsQuality ?? 'medium',
    choices: (['low', 'medium', 'high'] as const).map(value => ({ value, label: value.toUpperCase(), action: `graphics-quality-${value}` })),
    select: graphicsQuality => actions.preferences({ ...state.preferences, graphicsQuality }),
  })
  quality.append(element('p', 'modal-subtitle',
    'Low: 1× and opaque menus · Medium: up to 2× · High: native display resolution. Race resolution applies next race.'))
  const frameRate = createPreferenceChoices({
    title: 'FRAME RATE LIMIT',
    ariaLabel: 'Frame rate limit',
    selected: state.preferences.frameRateLimit ?? DEFAULT_FRAME_RATE_LIMIT,
    choices: FRAME_RATE_LIMITS.map(value => ({ value, label: `${value} FPS`, action: `frame-rate-limit-${value}` })),
    select: frameRateLimit => actions.preferences({ ...state.preferences, frameRateLimit }),
  })
  frameRate.append(element('p', 'modal-subtitle', 'Limits race rendering only. Lower values reduce graphics workload without changing game physics.'))
  frame.body.append(quality, frameRate)
}

function touchSetting<T>(options: PreferenceChoices<T>): HTMLElement {
  const setting = element('div', 'touch-setting')
  setting.append(element('h4', 'setup-label', options.title), preferenceRow(options))
  return setting
}

export function appendControlOptions(frame: ModalFrame, state: AppSnapshot, actions: OptionsActions): void {
  const driving = element('div', 'driving-options')
  driving.append(createPreferenceChoices({
    title: 'Pedals',
    selected: state.preferences.pedalMode ?? 'auto',
    choices: [
      { value: 'auto', label: 'Auto-accelerate', action: 'pedalMode-auto' },
      { value: 'manual', label: 'Manual pedals', action: 'pedalMode-manual' },
    ] as const,
    select: pedalMode => actions.preferences({ ...state.preferences, pedalMode }),
  }), createButtonMapping(frame, actions.bindings))
  const touch = createUiSurface('section', 'setup-section touch-options')
  touch.append(element('h3', 'setup-label', 'Touch controls'))
  const controlChoices = <K extends 'steeringLayout' | 'steeringHand'>(
    title: string, key: K, values: readonly NonNullable<AppSnapshot['preferences'][K]>[], fallback: NonNullable<AppSnapshot['preferences'][K]>,
  ): void => {
    touch.append(touchSetting({
      title,
      selected: state.preferences[key] ?? fallback,
      choices: values.map(value => ({
        value,
        label: value.charAt(0).toUpperCase() + value.slice(1),
        action: `${key}-${value}`,
      })),
      select: value => actions.preferences({ ...state.preferences, [key]: value }),
    }))
  }
  controlChoices('Steering layout', 'steeringLayout', ['drag', 'buttons'], 'drag')
  const sizes = touchSetting({
    title: 'Control size',
    selected: state.preferences.controlSize ?? 'standard',
    choices: (['standard', 'large', 'custom'] as const).map(value => ({
      value, label: value.charAt(0).toUpperCase() + value.slice(1), action: `controlSize-${value}`,
    })),
    select: controlSize => {
      if (controlSize === 'custom') openTouchLayoutEditor(frame, state.preferences, actions.preferences)
      else actions.preferences({ ...state.preferences, controlSize })
    },
  })
  sizes.classList.add('control-sizes')
  const steering = touchSetting({
    title: 'Steering sensitivity',
    selected: state.preferences.steeringSensitivity ?? 1,
    choices: ([['Low', 0.75], ['Normal', 1], ['High', 1.5]] as const).map(([label, value]) => ({
      label, value, action: `steering-sensitivity-${label.toLowerCase()}`,
    })),
    select: steeringSensitivity => actions.preferences({ ...state.preferences, steeringSensitivity }),
  })
  if (state.preferences.steeringLayout !== 'buttons') touch.append(steering)
  controlChoices('Steering hand', 'steeringHand', ['left', 'right'], 'left')
  touch.append(sizes)
  frame.body.append(driving, touch)
}
