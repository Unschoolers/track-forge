import { createUiSurface, element } from '@/ui/dom'
import { height, width } from '@/presentation/racerMotion/mesh'
import { defaultChestStrength, minChestRadius, maxChestRadius, moveRigLandmark, rigLandmarks, setRigChest, setRigChestCount, setRigDirection, setRigEye, setRigEyeCount, setRigGesture, setRigIntensity, setRigLift, type RigLandmark, type RigProfile } from '@/presentation/racerMotion/rigEditing'
import { jointCode, jointName } from './racerRigMarkers'

export function range(label: string, bounds: readonly [number, number, number], onChange: (value: number) => void, format: (value: number) => string = String) {
  const [min, max, step] = bounds
  const root = element('label', 'racer-rig-field', label)
  const display = element('output')
  const input = element('input')
  input.type = 'range'; input.min = String(min); input.max = String(max); input.step = String(step)
  input.setAttribute('aria-label', label)
  input.addEventListener('input', () => onChange(input.valueAsNumber))
  root.append(display, input)
  return { root, render: (value: number) => { input.value = String(value); display.textContent = format(value) } }
}

export function choice(label: string, items: readonly (readonly [string, string])[], onChange: (value: string) => void) {
  const root = element('label', 'racer-rig-field', label)
  const select = element('select', 'admin-announcement-input')
  select.setAttribute('aria-label', label)
  select.append(...items.map(([value, text]) => new Option(text, value)))
  select.addEventListener('change', () => onChange(select.value))
  root.append(select)
  return { root, select }
}

function createChestControls(get: () => RigProfile, joint: () => RigLandmark, update: (profile: RigProfile) => void) {
  const count = choice('Chest joints', [['0', 'None'], ['1', 'One'], ['2', 'Two']], value => update(setRigChestCount(get(), value === '2' ? 2 : value === '1' ? 1 : 0)))
  const index = (): 0 | 1 => joint() === 'chest1' ? 1 : 0
  const chest = () => get().rig.chest?.[index()]
  const radius = range('Chest radius', [minChestRadius, maxChestRadius, 1], value => update(setRigChest(get(), index(), value, chest()?.[3] ?? defaultChestStrength)))
  const strength = range('Chest movement', [0, 100, 1], value => update(setRigChest(get(), index(), chest()?.[2] ?? minChestRadius, value / 100)), value => `${Math.round(value)}%`)
  const details = element('div', 'racer-rig-chest-controls')
  details.append(radius.root, strength.root)
  return {
    count: count.root,
    details,
    render(value: RigProfile, selected: RigLandmark) {
      count.select.value = String(value.rig.chest?.length ?? 0)
      details.hidden = selected !== 'chest0' && selected !== 'chest1'
      const active = value.rig.chest?.[selected === 'chest1' ? 1 : 0]
      if (active) { radius.render(active[2]); strength.render(active[3] * 100) }
    },
  }
}

export function createRigControls(get: () => RigProfile, joint: () => RigLandmark, selectJoint: (id: RigLandmark) => void, update: (profile: RigProfile) => void) {
  const movement = createUiSurface('section', 'racer-rig-group')
  const intensity = range('Movement intensity', [0, 100, 1], value => update(setRigIntensity(get(), value / 100)), value => `${Math.round(value)}%`)
  movement.append(intensity.root)
  const edit = createUiSurface('section', 'racer-rig-group')
  const points = choice('Selected joint', [], value => {
    const point = rigLandmarks(get()).find(item => item.id === value)
    if (point) selectJoint(point.id)
  })
  const move = (axis: 'x' | 'y', value: number) => {
    const point = rigLandmarks(get()).find(item => item.id === joint())
    if (point) update(moveRigLandmark(get(), point.id, axis === 'x' ? value : point.x, axis === 'y' ? value : point.y))
  }
  const x = range('Horizontal', [0, width, 1], value => move('x', value), value => String(Math.round(value)))
  const y = range('Vertical', [0, height, 1], value => move('y', value), value => String(Math.round(value)))
  const count = choice('Visible eyes', [['0', 'None'], ['1', 'One'], ['2', 'Two']], value => update(setRigEyeCount(get(), value === '2' ? 2 : value === '1' ? 1 : 0)))
  const eyeIndex = (): 0 | 1 => joint() === 'eye1' ? 1 : 0
  const eye = () => get().rig.eyes[eyeIndex()]
  const radius = range('Eye width', [3, 14, 1], value => update(setRigEye(get(), eyeIndex(), value, eye()?.[3] ?? 0)))
  const slope = range('Eye angle', [-.9, .9, .05], value => update(setRigEye(get(), eyeIndex(), eye()?.[2] ?? 8, value)), value => value.toFixed(2))
  const eyeControls = element('div', 'racer-rig-eye-controls')
  eyeControls.append(radius.root, slope.root)
  const chest = createChestControls(get, joint, update)
  points.root.classList.add('racer-rig-selection')
  points.root.firstChild?.remove()
  edit.append(x.root, y.root, count.root, eyeControls, chest.count, chest.details)
  const gesture = createUiSurface('section', 'racer-rig-group')
  const direction = choice('Lean direction', [['1', 'Right'], ['-1', 'Left']], value => update(setRigDirection(get(), value === '-1' ? -1 : 1)))
  const gestureX = range('Arm movement X', [-16, 16, 1], value => update(setRigGesture(get(), value, get().rig.gesture[1])))
  const gestureY = range('Arm movement Y', [-16, 16, 1], value => update(setRigGesture(get(), get().rig.gesture[0], value)))
  const lift = range('Other arm / prop lift', [0, 14, 1], value => update(setRigLift(get(), value)))
  gesture.append(direction.root, gestureX.root, gestureY.root, lift.root)
  let lastLandmarks = ''
  function render(value: RigProfile, selected: RigLandmark, playing: boolean) {
    intensity.render(Math.round(value.intensity * 100))
    edit.hidden = gesture.hidden = points.root.hidden = playing
    const landmarks = rigLandmarks(value)
    const landmarkIds = landmarks.map(item => item.id).join(',')
    if (lastLandmarks !== landmarkIds) {
      const eyes = value.rig.eyes.length, chestCount = value.rig.chest?.length ?? 0
      points.select.replaceChildren(...landmarks.map(item => new Option(`${jointCode(item.id, eyes, chestCount)} – ${jointName(item.id, eyes, chestCount)}`, item.id)))
      lastLandmarks = landmarkIds
    }
    points.select.value = selected
    const point = landmarks.find(item => item.id === selected)
    if (point) { x.render(point.x); y.render(point.y) }
    count.select.value = String(value.rig.eyes.length)
    eyeControls.hidden = selected !== 'eye0' && selected !== 'eye1'
    const visibleEye = value.rig.eyes[selected === 'eye1' ? 1 : 0]
    if (visibleEye) { radius.render(visibleEye[2]); slope.render(visibleEye[3]) }
    chest.render(value, selected)
    direction.select.value = String(value.rig.direction)
    gestureX.render(value.rig.gesture[0]); gestureY.render(value.rig.gesture[1]); lift.render(value.rig.lift)
  }
  return { movement, selection: points.root, edit, gesture, render }
}

