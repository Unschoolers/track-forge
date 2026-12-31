import { GAMES, type GameKind } from '@/ui/playground/catalog'
import type { RouteKind } from '@/domain/model'
import { SCENERY_KINDS_BY_ENVIRONMENT, type TrackEnvironmentId } from '@/domain/track/trackEnvironment'
import { getTrackEnvironment } from '@/presentation/environments'
import { button, createUiSurface, element } from '@/ui/dom'
import { iconAction } from '@/ui/components/trackActionButton'
import { createModalFrame } from '@/ui/modals/modalFrame'

function settingSelect<Value extends string>(
  label: string, action: string, selected: Value,
  choices: readonly { value: Value; label: string }[],
  onChange: (value: Value) => void,
): HTMLElement {
  const row = element('label', 'editor-menu-setting')
  const select = element('select', 'editor-menu-select')
  select.dataset.action = action
  select.setAttribute('aria-label', label)
  for (const choice of choices) {
    const option = element('option', '', choice.label)
    option.value = choice.value
    select.append(option)
  }
  select.value = selected
  select.addEventListener('change', () => {
    const choice = choices.find(item => item.value === select.value)
    if (choice) onChange(choice.value)
  })
  const surface = element('span', 'editor-menu-select-surface')
  surface.append(select)
  row.append(element('span', '', label), surface)
  return row
}

function createIdentity(trackName: string, actions: { readonly share: () => void; readonly rename: () => void; readonly game?: GameKind }, readOnly: boolean): HTMLElement {
  const identity = element('div', 'editor-menu-identity')
  const name = element('div', 'editor-menu-name')
  name.append(element('span', 'name-label', 'Track name'), element('strong', '', trackName))
  identity.append(name)
  if (!readOnly) identity.append(iconAction('RENAME TRACK', 'edit', 'menu-rename', actions.rename))
  if (!actions.game) identity.append(iconAction('SHARE', 'share', 'menu-share', actions.share))
  return identity
}

export function environmentSettings(environmentId: TrackEnvironmentId, setEnvironment: (value: TrackEnvironmentId) => void) {
  const ids = Object.keys(SCENERY_KINDS_BY_ENVIRONMENT) as TrackEnvironmentId[]
  // Each selector owns its lens. A group lens here would suppress both.
  const settings = createUiSurface('section', 'editor-menu-settings', 'dense')
  settings.append(
    element('h3', 'results-heading', 'Track settings'),
    settingSelect('Environment', 'menu-environment', environmentId,
      ids.map(id => ({ value: id, label: getTrackEnvironment(id).label })), setEnvironment),
    element('p', 'editor-menu-environment-note', 'Changing environments hides other themes’ paint and zones. Switch back to restore them.'),
  )
  return settings
}

function createSettings(environmentId: TrackEnvironmentId, routeKind: RouteKind,
  actions: { readonly game?: GameKind; readonly setRouteKind: (routeKind: RouteKind) => void; readonly setEnvironment: (environmentId: TrackEnvironmentId) => void }): HTMLElement {
  const settings = environmentSettings(environmentId, actions.setEnvironment)
  if (!actions.game) settings.append(
    settingSelect<RouteKind>('Route type', 'menu-route-kind', routeKind,
      [{ value: 'circuit', label: 'Circuit' }, { value: 'point-to-point', label: 'Point to point' }], actions.setRouteKind),
  )
  return settings
}

function appendOptionalSections(body: HTMLElement, actions: {
  readonly review?: () => void
  readonly publish?: (() => void) | undefined
  readonly tagEditor?: HTMLElement | undefined
}, readOnly: boolean): void {
  if (readOnly) return
  if (actions.review) body.append(button('Review track', 'editor-review', actions.review))
  if (actions.publish) body.append(button('Publish to marketplace', 'menu-publish', actions.publish))
  if (actions.tagEditor) {
    const tags = element('details', 'editor-track-tags')
    tags.append(element('summary', 'name-label', 'Edit tags'), actions.tagEditor)
    body.append(tags)
  }
}

export function createEditorMenuModal(
  trackName: string, environmentId: TrackEnvironmentId, routeKind: RouteKind, actions: {
    readonly close: () => void
    readonly share: () => void
    readonly game?: GameKind
    readonly driveSettings?: readonly HTMLElement[]
    readonly drift?: { readonly ready: boolean }
    readonly review?: () => void
    readonly publish?: (() => void) | undefined
    readonly save: () => void
    readonly race: () => void
    readonly saveAs: () => void
    readonly tagEditor?: HTMLElement | undefined
    readonly rename: () => void
    readonly home: () => void
    readonly setRouteKind: (routeKind: RouteKind) => void
    readonly setEnvironment: (environmentId: TrackEnvironmentId) => void
  },
  readOnly = false,
): HTMLElement {
  const frame = createModalFrame(actions.game ? GAMES[actions.game].name : 'Editor menu',
    readOnly ? 'This shared original is read-only. Save a new copy to edit it.' : '',
    actions.close, 'editor-menu-modal')
  const identity = createIdentity(trackName, actions, readOnly)
  const secondary = element('div', 'editor-menu-secondary')
  const saveAs = button('SAVE AS NEW TRACK', 'menu-save-as', actions.saveAs, readOnly ? 'button button-primary' : 'button')
  if (!readOnly) secondary.append(saveAs)
  const label = actions.drift ? 'TEST DRIFT' : actions.game ? 'PLAY' : 'RACE TRACK'
  const drive = button(label, 'menu-race', actions.race)
  drive.disabled = actions.drift?.ready === false
  secondary.append(drive)
  const settings = createSettings(environmentId, routeKind, actions)
  if (actions.driveSettings) settings.append(...actions.driveSettings)
  frame.body.classList.add('editor-menu-content')
  frame.body.append(
    identity,
    readOnly ? saveAs : button('SAVE TRACK', 'menu-save', actions.save, 'button button-primary'),
    secondary,
  )
  appendOptionalSections(frame.body, actions, readOnly)
  if (!readOnly) frame.body.append(settings)
  frame.body.append(button('RETURN HOME', 'editor-home', actions.home, 'button button-danger'))
  return frame.overlay
}
