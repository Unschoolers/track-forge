import { button, createUiSurface } from '@/ui/dom'
import { editPoint, findRigLayer, layerEditPoints, layerLabel, type LayerEditMode, type LayerEditSelection } from '@/presentation/racerMotion/layeredRigEditing'
import { type LayeredRigManifest, type LayeredRigPoint, MAX_LAYERED_RIG_IDLE_DEGREES, MAX_LAYERED_RIG_TAP_DEGREES } from '@/presentation/racerMotion/layeredRigFormat'
import { choice, range } from './racerRigControls'

const PERCENT = 100
const PERCENT_STEP = .1
const AXIS_RANGE = [-100, 200, PERCENT_STEP] as const
const IDLE_RANGE = [0, MAX_LAYERED_RIG_IDLE_DEGREES, .05] as const
const TAP_RANGE = [0, MAX_LAYERED_RIG_TAP_DEGREES, .1] as const
const MODES: ReadonlyArray<readonly [LayerEditMode, string]> = [['placement', 'Move'], ['joints', 'Joints'], ['mesh', 'Mesh']]
type ControlsState = { readonly manifest: LayeredRigManifest; readonly selection: LayerEditSelection; readonly solo: boolean; readonly playing: boolean }
interface ControlActions {
  readonly state: () => ControlsState | undefined
  readonly selectLayer: (id: string) => void
  readonly selectMode: (mode: LayerEditMode) => void
  readonly selectPoint: (id: string) => void
  readonly move: (point: LayeredRigPoint) => void
  readonly motion: (key: 'idleDegrees' | 'tapDegrees', value: number) => void
  readonly toggleSolo: () => void
}
function replaceChoices(select: HTMLSelectElement, options: readonly (readonly [string, string])[], selected: string) {
  const current = [...select.options].map(option => option.value).join('|')
  if (current !== options.map(([id]) => id).join('|')) select.replaceChildren(...options.map(([id, label]) => new Option(label, id)))
  select.value = selected
}
const percentage = (value: number) => `${value.toFixed(1)}%`
const degrees = (value: number) => `${value.toFixed(2)}°`
function axisPoint(state: ControlsState, axis: 'x' | 'y', value: number): LayeredRigPoint {
  const current = editPoint(state.manifest, state.selection)
  const size = axis === 'x' ? state.manifest.source.width : state.manifest.source.height
  return { ...current, [axis]: value * size / PERCENT }
}
export function createLayeredRigControls(actions: ControlActions) {
  const selection = createUiSurface('section', 'racer-rig-group')
  const layer = choice('Layer', [], actions.selectLayer)
  const solo = button('Solo layer', 'layered-rig-solo', actions.toggleSolo, 'tf-menu-action')
  const modeBar = createUiSurface('div', 'racer-rig-row')
  const modes = MODES.map(([mode, label]) => ({ mode, control: button(label, `layered-rig-mode-${mode}`, () => actions.selectMode(mode), 'tf-menu-action') }))
  modeBar.append(...modes.map(item => item.control))
  selection.append(layer.root, solo, modeBar)
  const edit = createUiSurface('section', 'racer-rig-group')
  const points = choice('Selected point', [], actions.selectPoint)
  const move = (axis: 'x' | 'y', value: number) => {
    const state = actions.state()
    if (state) actions.move(axisPoint(state, axis, value))
  }
  const x = range('Horizontal (%)', AXIS_RANGE, value => move('x', value), percentage)
  const y = range('Vertical (%)', AXIS_RANGE, value => move('y', value), percentage)
  edit.append(points.root, x.root, y.root)
  const motion = createUiSurface('section', 'racer-rig-group')
  const idle = range('Idle movement', IDLE_RANGE, value => actions.motion('idleDegrees', value), degrees)
  const tap = range('Tap movement', TAP_RANGE, value => actions.motion('tapDegrees', value), degrees)
  motion.append(idle.root, tap.root)
  function render(state: ControlsState) {
    const { manifest, selection: selected, playing } = state
    const current = findRigLayer(manifest, selected.layerId)
    replaceChoices(layer.select, manifest.layers.map(item => [item.id, layerLabel(item.id)]), current.id)
    solo.setAttribute('aria-pressed', String(state.solo))
    modeBar.hidden = edit.hidden = playing
    points.root.hidden = selected.mode === 'placement'
    for (const item of modes) item.control.setAttribute('aria-pressed', String(item.mode === selected.mode))
    replaceChoices(points.select, layerEditPoints(current, selected.mode).map(item => [item.id, item.label]), selected.pointId)
    const p = editPoint(manifest, selected)
    x.render(p.x / manifest.source.width * PERCENT)
    y.render(p.y / manifest.source.height * PERCENT)
    idle.render(current.animation.idleDegrees)
    tap.render(current.animation.tapDegrees)
  }
  return { selection, edit, motion, render }
}
