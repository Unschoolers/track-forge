import type { AppSnapshot } from '@/application/appState'
import { menuRacer, equippedRacerRank } from '@/presentation/racerArtwork'
import { audioVolumes } from '@/application/audioVolume'
import { DIFFICULTY_IDS } from '@/domain/model'
import { DIFFICULTY_SPECS } from '@/domain/config'
import { createToggleRow } from '@/ui/components/toggleRow'
import { createVolumeRow } from '@/ui/components/volumeRow'
import { button, createUiSurface, element } from '@/ui/dom'
import { DEFAULT_PLAYER_IDENTITY } from '@/application/multiplayer/playerIdentity'
import { createTopperSelector } from '@/ui/components/playerTopperPicker'
import type { ModalFrame } from './modalFrame'
import type { OptionsActions } from './optionsContracts'
import { optionsTabIcon } from './optionsTabs'

export function appendProfileOptions(frame: ModalFrame, state: AppSnapshot, actions: OptionsActions): void {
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
  const avatar = menuRacer(state.quests)
  if (avatar) {
    const portrait = element('img', 'racer-profile-icon')
    portrait.src = avatar.artwork
    portrait.alt = 'Equipped racer'
    nameCopy.prepend(portrait)
    const rank = equippedRacerRank(avatar.car, state.quests)
    if (rank) nameCopy.append(element('span', 'modal-subtitle', 'Racer card · World #' + rank))
  }
  nameRow.append(nameCopy, edit)
  profile.append(nameRow)
  frame.body.append(profile)
  const topper = createTopperSelector(
    state.preferences.playerIdentity ?? DEFAULT_PLAYER_IDENTITY,
    true,
    undefined,
    (playerIdentity) => actions.preferences({ ...state.preferences, playerIdentity }),
    'options',
  )
  topper.prepend(element('h3', 'setup-label', 'YOUR TOPPER'))
  frame.body.append(topper)
}

export function appendRaceOptions(frame: ModalFrame, state: AppSnapshot, actions: OptionsActions): void {
  const raceSettings = element('section', 'options-race-settings')
  const difficulty = createUiSurface('section', 'setup-section')
  difficulty.append(element('h3', 'setup-label', 'AI DIFFICULTY'))
  const difficultyRow = element('div', 'choice-row')
  for (const id of DIFFICULTY_IDS) {
    const choice = button(
      DIFFICULTY_SPECS[id].name.toUpperCase(),
      `difficulty-${id}`,
      () =>
        actions.preferences({
          ...state.preferences,
          difficulty: id,
        }),
      `setup-choice${id === state.preferences.difficulty ? ' active' : ''}`,
    )
    choice.dataset.difficulty = id
    choice.setAttribute(
      'aria-pressed',
      String(id === state.preferences.difficulty),
    )
    difficultyRow.append(choice)
  }
  difficulty.append(
    difficultyRow,
    element(
      'p',
      'modal-subtitle',
      DIFFICULTY_SPECS[state.preferences.difficulty].description,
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
  const quality = createUiSurface('section', 'setup-section')
  quality.append(element('h3', 'setup-label', 'GRAPHICS QUALITY'))
  const qualityRow = element('div', 'choice-row')
  qualityRow.setAttribute('role', 'group')
  qualityRow.setAttribute('aria-label', 'Graphics quality')
  for (const value of ['low', 'medium', 'high'] as const) {
    const selected = (state.preferences.graphicsQuality ?? 'medium') === value
    const choice = button(value.toUpperCase(), `graphics-quality-${value}`,
      () => actions.preferences({ ...state.preferences, graphicsQuality: value }),
      `setup-choice${selected ? ' active' : ''}`)
    choice.setAttribute('aria-pressed', String(selected))
    qualityRow.append(choice)
  }
  quality.append(qualityRow, element('p', 'modal-subtitle',
    'Low: 1× and opaque menus · Medium: up to 2× · High: native display resolution. Race resolution applies next race.'))
  frame.body.append(quality)
}

export function appendControlOptions(frame: ModalFrame, state: AppSnapshot, actions: OptionsActions): void {
  const controlChoices = <K extends 'steeringLayout' | 'steeringHand' | 'controlSize' | 'pedalMode'>(
    title: string, key: K, values: readonly NonNullable<AppSnapshot['preferences'][K]>[], fallback: NonNullable<AppSnapshot['preferences'][K]>,
  ): void => {
    const section = createUiSurface('section', 'setup-section')
    section.append(element('h3', 'setup-label', title))
    const row = element('div', 'choice-row')
    row.setAttribute('role', 'group')
    row.setAttribute('aria-label', title)
    for (const value of values) {
      const selected = (state.preferences[key] ?? fallback) === value
      const label = key === 'pedalMode' ? value === 'auto' ? 'AUTO-ACCELERATE' : 'MANUAL PEDALS' : value.toUpperCase()
      const choice = button(label, `${key}-${value}`, () => actions.preferences({ ...state.preferences, [key]: value }), `setup-choice${selected ? ' active' : ''}`)
      choice.setAttribute('aria-pressed', String(selected))
      row.append(choice)
    }
    section.append(row)
    frame.body.append(section)
  }
  controlChoices('Pedals', 'pedalMode', ['auto', 'manual'], 'auto')
  controlChoices('Steering layout', 'steeringLayout', ['drag', 'buttons'], 'drag')
  controlChoices('Steering hand', 'steeringHand', ['left', 'right'], 'left')
  controlChoices('Control size', 'controlSize', ['standard', 'large'], 'standard')
  const steering = createUiSurface('section', 'setup-section')
  steering.append(element('h3', 'setup-label', 'Steering sensitivity'))
  const choices = element('div', 'choice-row')
  choices.setAttribute('role', 'group')
  choices.setAttribute('aria-label', 'Steering sensitivity')
  for (const [label, value] of [['Low', 0.75], ['Normal', 1], ['High', 1.5]] as const) {
    const selected = (state.preferences.steeringSensitivity ?? 1) === value
    const choice = button(
      label,
      `steering-sensitivity-${label.toLowerCase()}`,
      () => actions.preferences({ ...state.preferences, steeringSensitivity: value }),
      `setup-choice${selected ? ' active' : ''}`,
    )
    choice.setAttribute('aria-pressed', String(selected))
    choices.append(choice)
  }
  steering.append(choices)
  if (state.preferences.steeringLayout !== 'buttons') frame.body.append(steering)
}
