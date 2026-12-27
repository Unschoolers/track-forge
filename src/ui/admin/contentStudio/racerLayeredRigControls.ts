import { button, createUiSurface, element } from '@/ui/dom'
import { chestMotion, MAX_CHEST_MOTION, editPoint, findRigLayer, layerEditPoints, layerLabel, type LayerEditMode, type LayerEditSelection } from '@/presentation/racerMotion/layeredRigEditing'
import { type LayeredRigManifest, type LayeredRigPoint, MAX_LAYERED_RIG_IDLE_DEGREES, MAX_LAYERED_RIG_TAP_DEGREES } from '@/presentation/racerMotion/layeredRigFormat'
import { choice, range } from './racerRigControls'

const PERCENT = 100
const AXIS_RANGE = [-100, 200, .1] as const
const IDLE_RANGE = [0, MAX_LAYERED_RIG_IDLE_DEGREES, .05] as const
const TAP_RANGE = [0, MAX_LAYERED_RIG_TAP_DEGREES, .1] as const
const STRENGTH = [0, MAX_CHEST_MOTION, 1] as const
type ControlsState = { readonly manifest: LayeredRigManifest; readonly selection: LayerEditSelection; readonly solo: boolean; readonly playing: boolean }
interface ControlActions {
  readonly state: () => ControlsState | undefined
  readonly selectLayer: (id: string, joint?: string) => void
  readonly selectMode: (mode: LayerEditMode | 'animate') => void
  readonly selectPoint: (id: string) => void
  readonly move: (point: LayeredRigPoint) => void
  readonly motion: (key: 'idleDegrees' | 'tapDegrees', value: number) => void
  readonly chest: (key: 'idle' | 'tap', value: number) => void
  readonly toggleSolo: () => void
  readonly tap: () => void
}
const percentage = (value: number) => `${value.toFixed(1)}%`
const strength = (value: number) => `${Math.round(value)}%`
const degrees = (value: number) => `${value.toFixed(2)}°`
const control = (label: string, id: string, action: () => void) => button(label, `layered-rig-${id}`, action, 'tf-menu-action')
function checked(node: HTMLButtonElement, selected: boolean) { node.setAttribute('aria-pressed', String(selected)) }

function createLayerTabs(actions: ControlActions) {
  const root = createUiSurface('div', 'layered-rig-targets')
  const layers = element('div', 'layered-rig-tabs')
  const chest = element('div', 'layered-rig-tabs')
  root.append(layers, chest)
  let targets: Array<{ node: HTMLButtonElement; layer: string; joint?: string | undefined }> = []
  function add(layer: string, label: string, joint?: string) {
    const node = control(label, joint ? 'chest' : 'layer', () => actions.selectLayer(layer, joint))
    node.dataset.layer = layer
    if (joint) node.dataset.joint = joint
    targets.push({ node, layer, joint })
    const row = joint ? chest : layers
    row.append(node)
  }
  function load(manifest: LayeredRigManifest) {
    layers.replaceChildren()
    chest.replaceChildren()
    targets = []
    for (const layer of manifest.layers) {
      add(layer.id, layerLabel(layer.id))
      for (const joint of layer.joints) {
        if (chestMotion(joint)) add(layer.id, layerLabel(joint.id), joint.id)
      }
    }
  }
  function render({ playing, selection }: ControlsState) {
    chest.hidden = !playing || !chest.childElementCount
    const selected = playing && targets.find(item => item.layer === selection.layerId && item.joint && `joint:${item.joint}` === selection.pointId)
    for (const item of targets) checked(item.node, selected ? selected === item : !item.joint && item.layer === selection.layerId)
  }
  return { root, load, render }
}

function createMotionSliders(actions: ControlActions) {
  const root = createUiSurface('section', 'racer-rig-group layered-rig-motion')
  const idle = range('Idle movement', IDLE_RANGE, value => actions.motion('idleDegrees', value), degrees)
  const tap = range('Tap movement', TAP_RANGE, value => actions.motion('tapDegrees', value), degrees)
  const chestIdle = range('Idle strength', STRENGTH, value => actions.chest('idle', value), strength)
  const chestTap = range('Tap strength', STRENGTH, value => actions.chest('tap', value), strength)
  const react = control('Tap reaction', 'tap', actions.tap)
  root.append(react, idle.root, tap.root, chestIdle.root, chestTap.root)
  function render(state: ControlsState) {
    root.hidden = !state.playing
    if (!state.playing) return
    const current = findRigLayer(state.manifest, state.selection.layerId)
    const joint = current.joints.find(item => `joint:${item.id}` === state.selection.pointId)
    const motion = joint && chestMotion(joint)
    idle.root.hidden = tap.root.hidden = !!motion
    chestIdle.root.hidden = chestTap.root.hidden = !motion
    if (motion) { chestIdle.render(motion.idle); chestTap.render(motion.tap) }
    else { idle.render(current.animation.idleDegrees); tap.render(current.animation.tapDegrees) }
  }
  return { root, render }
}

function createPrecisionControls(actions: ControlActions) {
  const root = createUiSurface('section', 'racer-rig-group')
  const mesh = control('Edit mesh', 'mode-mesh', () => actions.selectMode('mesh'))
  const move = (axis: 'x' | 'y', value: number) => {
    const state = actions.state()
    if (!state) return
    const current = editPoint(state.manifest, state.selection)
    const size = axis === 'x' ? state.manifest.source.width : state.manifest.source.height
    actions.move({ ...current, [axis]: value * size / PERCENT })
  }
  const x = range('Horizontal (%)', AXIS_RANGE, value => move('x', value), percentage)
  const y = range('Vertical (%)', AXIS_RANGE, value => move('y', value), percentage)
  const hint = element('p', 'racer-rig-status', 'Drag an intersection on the artwork to reshape the mesh.')
  root.append(mesh, hint, x.root, y.root)
  function render(state: ControlsState) {
    root.hidden = state.playing
    const editing = state.selection.mode === 'mesh'
    checked(mesh, editing)
    hint.hidden = !editing
    const p = editPoint(state.manifest, state.selection)
    x.render(p.x / state.manifest.source.width * PERCENT)
    y.render(p.y / state.manifest.source.height * PERCENT)
  }
  return { root, render }
}

export function createLayeredRigControls(actions: ControlActions) {
  const modes = createUiSurface('div', 'layered-rig-tabs layered-rig-modes')
  const move = control('Move', 'mode-placement', () => actions.selectMode('placement'))
  const skeleton = control('Skeleton', 'mode-joints', () => actions.selectMode('joints'))
  const animate = control('Animate', 'play', () => actions.selectMode('animate'))
  modes.append(move, skeleton, animate)
  const tabs = createLayerTabs(actions)
  const solo = control('Solo layer', 'solo', actions.toggleSolo)
  const edit = createPrecisionControls(actions)
  const motion = createMotionSliders(actions)
  const points = choice('Joint', [], actions.selectPoint)
  const advanced = element('details', 'layered-rig-advanced')
  const summary = element('summary', 'tf-menu-action', 'Advanced')
  advanced.append(summary, edit.root)
  advanced.addEventListener('toggle', () => {
    const state = actions.state()
    if (!advanced.open && !state?.playing && state?.selection.mode === 'mesh') actions.selectMode('joints')
  })
  function render(state: ControlsState) {
    const { manifest, selection, playing } = state
    checked(move, !playing && selection.mode === 'placement')
    checked(skeleton, !playing && selection.mode === 'joints')
    checked(animate, playing)
    checked(solo, state.solo)
    tabs.render(state)
    points.root.hidden = playing || selection.mode !== 'joints'
    if (!points.root.hidden) {
      const items = layerEditPoints(findRigLayer(manifest, selection.layerId), 'joints')
      if (points.select.dataset.layer !== selection.layerId) {
        points.select.replaceChildren(...items.map(item => new Option(item.label, item.id)))
        points.select.dataset.layer = selection.layerId
      }
      points.select.value = selection.pointId
    }
    edit.render(state)
    motion.render(state)
  }
  function load(manifest: LayeredRigManifest) {
    tabs.load(manifest)
    delete points.select.dataset.layer
    advanced.open = false
  }
  return { modes, tabs: tabs.root, solo, points: points.root, motion: motion.root, advanced, render, load }
}
