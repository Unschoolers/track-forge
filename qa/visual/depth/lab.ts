import { TERRAIN_RATES, type TerrainRates } from '@/phaser/rendering/terrainElevation'
import { attachMenuGlass } from '@/ui/menu/menuGlass'
import { lowerCourse, openStage, readCourse, type Course, type Shot } from './scene'

const UPPER = 2
const SPEED = 150
const CLOCK = { initial: 1350, maxDelta: 100, second: 1000 }
const A = { ...TERRAIN_RATES }
const B = { level1: 106, level2: 112 }
const FLAT = 100
const MIDPOINT = 110
const PRESETS = [FLAT, B.level1, A.level1, MIDPOINT, B.level2, A.level2]
let selected = A
let playing = false
let time = CLOCK.initial
let distance = 0
let start = 0
let stage: Awaited<ReturnType<typeof openStage>> | undefined
let source: Course | undefined
let lower: Course | undefined

function element<T extends HTMLElement>(selector: string, type: new () => T) {
  const node = document.querySelector(selector)
  if (!(node instanceof type)) throw new Error(`Missing ${selector}`)
  return node
}

const button = (selector: string) => element(selector, HTMLButtonElement)
const input = (selector: string) => element(selector, HTMLInputElement)
const message = element('#message', HTMLElement)
const position = input('#position')
const environment = element('#environment', HTMLSelectElement)
const controls = element('fieldset', HTMLFieldSetElement)
const hint = element('#hint', HTMLElement)
const solo = button('#lower')
const play = button('#play')
const night = button('#night')
const close = button('#zoom')
const swap = button('#swap')
const active = (control: HTMLButtonElement) => control.ariaPressed === 'true'

function material(): Shot['environment'] {
  const value = environment.value
  if (value === 'grass' || value === 'desert' || value === 'kids-room' || value === 'cityscape') return value
  throw new Error('Choose an environment')
}

function updateControls() {
  const { level1, level2 } = selected
  const next = selected === A ? B : A
  element('#triplet', HTMLElement).textContent = `${selected === A ? 'A' : 'B'} · 100 / ${level1} / ${level2}`
  element('#swap-label', HTMLSpanElement).textContent = `Try ${next === A ? 'A' : 'B'} · ${next.level1} / ${next.level2}`
  for (const control of document.querySelectorAll<HTMLButtonElement>('.rates button')) {
    const first = control.parentElement?.id === 'first'
    control.ariaPressed = String(Number(control.value) === (first ? level1 : level2))
    control.disabled = !first && active(solo)
  }
  hint.textContent = active(solo) ? 'All hills are Level 1 in this preview. Your file stays unchanged.'
    : 'Replay starts where you set the slider.'
}

function paint() {
  if (!stage || !source) return
  const last = Math.max(0, source.geometry.path.totalLength - 1)
  stage.render(Math.min(last, distance), active(close), time)
  position.valueAsNumber = distance
}

function setPlaying(value: boolean) {
  playing = value
  element('#play-label', HTMLSpanElement).textContent = playing ? 'Pause' : 'Play'
}

function problem(error: unknown) {
  setPlaying(false)
  message.hidden = false
  message.textContent = error instanceof Error ? error.message : 'Could not render the preview.'
}

function show() {
  if (!source || !stage) return
  try {
    if (active(solo)) lower ??= lowerCourse(source)
    const course = active(solo) && lower ? lower : source
    stage.load(course, { environment: material(), rates: selected, night: active(night) })
    updateControls()
    paint()
    message.hidden = true
  } catch (error) { problem(error) }
}

async function open(content: string) {
  setPlaying(false)
  controls.disabled = true
  button('#open').disabled = true
  message.hidden = false
  message.textContent = 'Preparing terrain…'
  try {
    const course = await readCourse(content)
    const hills = course.track.terrain.cells.filter(cell => cell.kind === 'hill')
    if (!hills.length) throw new Error('Choose a track with hills.')
    stage ??= await openStage(element('#stage', HTMLElement))
    source = course
    lower = undefined
    const upper = hills.filter(cell => cell.level === UPPER).length
    solo.disabled = !upper
    solo.ariaPressed = 'false'
    environment.value = course.track.environmentId ?? 'grass'
    element('#course', HTMLElement).textContent = course.track.name
    element('#levels', HTMLElement).textContent = `L1 · ${hills.length - upper}   L2 · ${upper}`
    position.max = String(Math.floor(course.geometry.path.totalLength))
    start = 0
    distance = 0
    time = CLOCK.initial
    controls.disabled = false
    show()
  } catch (error) { problem(error) }
  finally { button('#open').disabled = false }
}

function choices(selector: string, level: keyof TerrainRates) {
  const group = element(selector, HTMLElement)
  for (const rate of PRESETS) {
    const control = document.createElement('button')
    control.type = 'button'
    control.className = 'button'
    control.textContent = String(rate)
    control.value = String(rate)
    control.onclick = () => {
      selected[level] = rate
      if (level === 'level1') selected.level2 = Math.max(rate, selected.level2)
      else selected.level1 = Math.min(rate, selected.level1)
      show()
    }
    group.append(control)
  }
}

function setup() {
  choices('#first', 'level1')
  choices('#second', 'level2')
  updateControls()
  attachMenuGlass(document.body, element('main', HTMLElement))
  const file = input('#file')
  button('#open').onclick = () => file.click()
  file.onchange = () => {
    const picked = file.files?.[0]
    file.value = ''
    if (picked) void picked.text().then(open).catch(problem)
  }
  position.oninput = () => {
    setPlaying(false)
    start = position.valueAsNumber
    distance = start
    paint()
  }
  for (const control of [close, night, solo]) control.onclick = () => {
    control.ariaPressed = String(!active(control))
    if (control === close) paint()
    else show()
  }
  environment.onchange = show
  play.onclick = () => setPlaying(!playing)
  button('#replay').onclick = () => {
    distance = start
    time = CLOCK.initial
    paint()
    setPlaying(true)
  }
  swap.onclick = () => { selected = selected === A ? B : A; show() }
  button('#reset').onclick = () => { Object.assign(selected, TERRAIN_RATES); show() }
}

setup()
let last = performance.now()
function frame(now: number) {
  const elapsed = Math.min(now - last, CLOCK.maxDelta)
  last = now
  if (playing && source && !document.hidden) {
    time += elapsed
    distance = (distance + SPEED * elapsed / CLOCK.second) % source.geometry.path.totalLength
    paint()
  }
  requestAnimationFrame(frame)
}
requestAnimationFrame(frame)
const included = document.querySelector('#sample')?.textContent
if (included) void open(included)
