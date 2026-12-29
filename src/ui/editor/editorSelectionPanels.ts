import { TREE_SEASONS, type TreeSeason } from '@/domain/track/treeSeason'
import { isDirectionalPropKind, MAX_SCENERY_SCALE, MIN_SCENERY_SCALE, sceneryScale, SCENERY_SCALE_STEP, type ScenerySelection, type SceneryTransform } from '@/domain/track/sceneryTransform'
import type { Tree } from '@/domain/model'
import type { SceneryProp } from '@/domain/track/trackEnvironment'
import type { AppSnapshot } from '@/application/appState'
import type { EditorCommand } from '@/domain/editor/editorState'
import { planPointInsertion } from '@/domain/editor/editorGeometry'
import type { TrackCrossing } from '@/domain/track/crossings'
import type { TrackGeometry } from '@/domain/track/trackGeometry'
import { button, element } from '@/ui/dom'
import { getTrackEnvironment } from '@/presentation/environments'
import { resolvedSceneryVariant, sceneryPropSpriteKind } from '@/presentation/environments/sceneryBitmapArt'
import { propOrientation, usesMirroredSide } from '@/presentation/environments/sceneryOrientation'
import { isOverheadCityProp } from '@/presentation/environments/sceneryView'
import { sceneryFacing, sceneryAppearance, sceneryVariants } from './sceneryVariants'
import { editorIcon, editorIconButton } from '@/ui/editor/editorIcons'

interface SelectionActions {
  readonly edit: (command: EditorCommand) => void
  readonly copyScenery: (copy: Tree | SceneryProp) => void
  readonly dismissScenery: () => void
  readonly previewSceneryRotation?: (target: ScenerySelection, rotation: number | null) => void
}

export function createEditorSelectionPanels(
  state: AppSnapshot,
  actions: Pick<SelectionActions, 'edit'>,
  geometry: TrackGeometry,
): readonly HTMLElement[] {
  const panels: HTMLElement[] = []
  const gestureFinished = state.editor.gestureStart === null
  const selectedCrossing = state.editorUi.selectedCrossing
    ? geometry.crossings.find(
        (crossing) => crossing.key === state.editorUi.selectedCrossing,
      )
    : undefined
  if (gestureFinished && selectedCrossing) {
    panels.push(createCrossingControl(selectedCrossing, actions.edit))
  }

  const selectedPoint =
    state.editorUi.selectedPoint === null
      ? undefined
      : state.editor.points[state.editorUi.selectedPoint]
  // The panel can cover the point under the finger as soon as it opens.
  if (gestureFinished && selectedPoint && state.editorUi.selectedPoint !== null) {
    panels.push(
      createPointControl(
        selectedPoint,
        state.editorUi.selectedPoint,
        state.editor.points,
        actions.edit,
      ),
    )
  }

  if (state.editorUi.tool === 'start' && state.editor.routeKind === 'circuit') {
    panels.push(createStartControl(state, actions.edit))
  }
  return panels
}

function inspectorTitle(state: AppSnapshot, item: Tree | SceneryProp, index: number, edit: SelectionActions['edit']): HTMLElement {
  if (!('kind' in item)) return createTreeSeasonControl(index, item.season, edit)
  const label = getTrackEnvironment(state.editor.environmentId).scenery[item.kind]?.label
  return element('strong', 'point-control-title', label)
}

export function createSceneryInspector(state: AppSnapshot, actions: SelectionActions): HTMLElement | undefined {
  const target = state.editorUi.selectedScenery
  if (!target || state.editorUi.tool !== 'tree' || state.editor.gestureStart) return undefined
  const item = target.type === 'tree' ? state.editor.trees[target.index] : state.editor.scenery[target.index]
  if (!item) return undefined
  return sceneryPanel(state, actions, target, item)
}

function sceneryPanel(state: AppSnapshot, actions: SelectionActions, target: ScenerySelection, item: Tree | SceneryProp) {
  const angle = item.rotation ?? 0
  const scale = sceneryScale(item)
  const current = resolvedSceneryVariant(item)
  const commit = (transform: SceneryTransform) => actions.edit({ type: 'transform-scenery', target, transform })
  const variant = item.variant ? { variant: item.variant } : {}
  const facing = item.facing ? { facing: item.facing } : {}
  const transform = { rotation: angle, scale, ...variant, ...facing }
  const panel = element('footer', 'editor-context-dock scenery-control')
  panel.dataset.editorContextDock = ''
  panel.dataset.layout = 'scenery-inspector'
  panel.setAttribute('aria-label', 'Scenery transformation')
  const header = element('div', 'scenery-control-header')
  const options = element('div', 'scenery-adjustments')
  header.append(inspectorTitle(state, item, target.index, actions.edit))
  const prop = 'kind' in item ? item : undefined
  const orientation = prop && propOrientation(prop, sceneryPropSpriteKind(prop))
  if (prop && orientation?.upright) {
    if (!usesMirroredSide(prop.kind, prop.facing)) header.append(flipControl(transform, orientation.mirrored, commit))
    if (!isDirectionalPropKind(prop.kind)) panel.dataset.layout = 'scenery-upright'
  } else {
    options.append(rotationControl(target, angle, rotation => commit({ ...transform, rotation }), actions.previewSceneryRotation))
  }
  if (prop) addSceneryFacing({ panel, options }, prop, transform, commit)
  const copy = button('Copy', 'scenery-copy', () => actions.copyScenery({ ...item, variant: current }), 'point-insert')
  copy.prepend(editorIcon('copy'))
  copy.setAttribute('aria-label', 'Copy scenery')
  copy.title = 'Duplicate scenery'
  header.append(
    copy,
    editorIconButton('reset', 'scenery-transform-reset', 'Reset size and orientation', () => commit({ rotation: 0, scale: 1, ...variant })),
    editorIconButton('close', 'close-scenery-control', 'Close scenery transformation', actions.dismissScenery),
  )
  options.append(sizeControl(scale, size => commit({ ...transform, scale: size })))
  const variants = sceneryVariants({
    ...sceneryAppearance(item), current, selected: item.variant,
    choose: next => commit({ rotation: angle, scale, ...facing, ...(next ? { variant: next } : {}) }),
  })
  panel.append(header, variants, options)
  return panel
}

function addSceneryFacing(
  { panel, options }: { panel: HTMLElement; options: HTMLElement },
  prop: SceneryProp, { facing, ...transform }: SceneryTransform, commit: (transform: SceneryTransform) => void,
): void {
  if (!isDirectionalPropKind(prop.kind)) return
  if (isOverheadCityProp(prop.kind)) panel.dataset.layout = 'scenery-roof'
  options.append(sceneryFacing(prop.kind, facing, direction => commit({
    ...transform, ...(direction ? { facing: direction } : {}),
  })))
}

function flipControl(transform: SceneryTransform, mirrored: boolean, commit: (transform: SceneryTransform) => void) {
  const flip = editorIconButton('flip', 'scenery-flip', 'Flip horizontally', () => {
    commit({ ...transform, rotation: mirrored ? 0 : 180 })
  }, 'point-choice')
  flip.append(element('span', 'flip-caption', 'Flip'))
  flip.setAttribute('aria-pressed', String(mirrored))
  return flip
}

function rotationControl(
  target: ScenerySelection,
  angle: number,
  update: (value: number) => void,
  preview?: (target: ScenerySelection, rotation: number | null) => void,
): HTMLElement {
  const rotationLabel = element('label', 'point-tension-label')
  const rotationText = element('span', '', `Rotation: ${angle}°`)
  rotationLabel.append(rotationText)
  const rotation = document.createElement('input')
  rotation.type = 'range'
  rotation.min = '0'
  rotation.max = '360'
  rotation.step = '1'
  rotation.value = String(angle)
  rotation.dataset.action = 'scenery-rotation'
  rotation.addEventListener('input', () => {
    rotationText.textContent = `Rotation: ${rotation.value}°`
    preview?.(target, Number(rotation.value))
  })
  const cancelPreview = () => {
    rotation.value = String(angle)
    rotationText.textContent = `Rotation: ${angle}°`
    preview?.(target, null)
  }
  rotation.addEventListener('pointercancel', cancelPreview)
  rotation.addEventListener('blur', cancelPreview)
  rotation.addEventListener('change', () => {
    const value = Number(rotation.value) % 360
    update(value)
    // A no-op commit (e.g. 360° from 0°) must also clear the preview.
    preview?.(target, null)
    rotation.value = String(value)
    rotationText.textContent = `Rotation: ${value}°`
  })
  rotationLabel.append(rotation)
  return rotationLabel
}

function sizeControl(scale: number, update: (value: number) => void): HTMLElement {
  const sizeLabel = element('label', 'point-tension-label scenery-size-label')
  const sizeText = element('span', '', `Size: ${Math.round(scale * 100)}%`)
  const size = document.createElement('input')
  size.type = 'range'
  size.min = String(Math.round(MIN_SCENERY_SCALE * 100))
  size.max = String(Math.round(MAX_SCENERY_SCALE * 100))
  size.step = String(Math.round(SCENERY_SCALE_STEP * 100))
  size.value = String(Math.round(scale * 100))
  size.dataset.action = 'scenery-scale'
  size.setAttribute('aria-label', 'Scenery size')
  size.setAttribute('aria-valuetext', `${size.value}%`)
  size.addEventListener('input', () => {
    sizeText.textContent = `Size: ${size.value}%`
    size.setAttribute('aria-valuetext', `${size.value}%`)
  })
  size.addEventListener('change', () => update(Number(size.value) / 100))
  sizeLabel.append(sizeText, size)
  return sizeLabel
}

function createStartControl(
  state: AppSnapshot,
  edit: (command: EditorCommand) => void,
): HTMLElement {
  const panel = element('aside', 'start-control')
  panel.setAttribute('aria-label', 'Race start')
  panel.append(
    element('strong', 'point-control-title', 'Race start'),
    element('span', 'start-control-help', 'Tap the road to place the line.'),
    button(
      state.editor.start?.reversed ? 'Direction: reverse' : 'Direction: forward',
      'reverse-track-direction',
      () => edit({ type: 'reverse-track-direction' }),
      'point-insert',
    ),
  )
  return panel
}

function createPointControl(
  point: AppSnapshot['editor']['points'][number],
  index: number,
  points: AppSnapshot['editor']['points'],
  edit: (command: EditorCommand) => void,
): HTMLElement {
  const panel = element('aside', 'point-control')
  panel.setAttribute('aria-label', 'Curve point')
  panel.append(element('strong', 'point-control-title', `Point ${index + 1}`))
  const choices = element('div', 'point-control-choices')
  for (const curve of ['smooth', 'corner'] as const) {
    const active = (point.curve ?? 'smooth') === curve
    const control = button(
      curve === 'smooth' ? 'Smooth' : 'Corner',
      `point-${curve}`,
      () => edit({ type: 'set-point-curve', index, curve }),
      `point-choice${active ? ' active' : ''}`,
    )
    control.setAttribute('aria-pressed', String(active))
    choices.append(control)
  }
  const tensionLabel = element('label', 'point-tension-label', 'Tension')
  const tension = document.createElement('input')
  tension.type = 'range'
  tension.min = '0'
  tension.max = '1'
  tension.step = '0.05'
  tension.value = String(point.tension ?? 0.5)
  tension.dataset.action = 'point-tension'
  // Commit after the thumb is released: dispatching on input rebuilds the panel mid-drag.
  tension.addEventListener('change', () => {
    edit({
      type: 'set-point-tension',
      index,
      tension: Number(tension.value),
    })
  })
  tensionLabel.append(tension)
  const next = points[index + 1]
  panel.append(choices, tensionLabel)
  if (next) {
    const insert = button(
      'Insert after',
      'insert-point',
      () => {
        const insertion = planPointInsertion(points, index, {
          x: (point.x + next.x) / 2,
          y: (point.y + next.y) / 2,
        })
        if (insertion) edit({ type: 'insert-point', ...insertion })
      },
      'point-insert',
    )
    panel.append(insert)
  }
  return panel
}

function createCrossingControl(
  crossing: TrackCrossing,
  edit: (command: EditorCommand) => void,
): HTMLElement {
  const panel = element('aside', 'crossing-control')
  panel.dataset.crossingControl = crossing.key
  panel.setAttribute('aria-label', 'Junction crossing')
  panel.append(element('strong', 'crossing-control-title', 'Junction crossing'))
  const choices = element('div', 'crossing-control-choices')
  const direction = (tangent: { readonly x: number; readonly y: number }) => {
    const directions = ['→', '↘', '↓', '↙', '←', '↖', '↑', '↗'] as const
    const angle = Math.atan2(tangent.y, tangent.x)
    return directions[
      (Math.round((angle / (Math.PI * 2)) * 8) + 8) % 8
    ] ?? '→'
  }
  const choose = (
    label: string,
    value: 'surface' | 'first' | 'second',
    upperSegment: number | null,
  ): HTMLButtonElement => {
    const active = crossing.upperSegment === upperSegment
    const control = button(
      label,
      `crossing-${value}`,
      () =>
        edit({
          type: 'set-crossing-sections',
          firstSegment: crossing.firstSegment,
          secondSegment: crossing.secondSegment,
          upperSegment,
        }),
      `crossing-choice${active ? ' active' : ''}`,
    )
    control.dataset.crossingLayer = value
    control.setAttribute('aria-pressed', String(active))
    return control
  }
  choices.append(
    choose('Surface', 'surface', null),
    choose(
      `${crossing.firstSurface} ${direction(crossing.firstTangent)} above`,
      'first',
      crossing.firstSegment,
    ),
    choose(
      `${crossing.secondSurface} ${direction(crossing.secondTangent)} above`,
      'second',
      crossing.secondSegment,
    ),
  )
  panel.append(choices)
  return panel
}

function createTreeSeasonControl(index: number, currentSeason: TreeSeason | undefined, edit: (command: EditorCommand) => void): HTMLElement {
  const seasonLabel = element('label', 'point-tension-label scenery-season-label')
  const seasonText = element('span', '')
  const season = document.createElement('input')
  season.type = 'range'
  season.min = '0'
  season.max = String(TREE_SEASONS.length - 1)
  season.step = '1'
  season.value = String(TREE_SEASONS.indexOf(currentSeason ?? 'summer'))
  season.dataset.action = 'tree-season'
  season.setAttribute('aria-label', 'Tree season')
  const showSeason = () => {
    const value = TREE_SEASONS[Number(season.value)]
    if (!value) return
    const name = value.charAt(0).toUpperCase() + value.slice(1)
    seasonText.textContent = name
    season.setAttribute('aria-valuetext', name)
  }
  showSeason()
  season.addEventListener('input', showSeason)
  season.addEventListener('change', () => {
    const value = TREE_SEASONS[Number(season.value)]
    if (value) edit({ type: 'set-tree-season', index, season: value })
  })
  seasonLabel.append(seasonText, season)
  return seasonLabel
}
