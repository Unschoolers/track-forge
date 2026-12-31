import { applyDriftAutoThrottle } from '@/domain/race/driftAutoThrottle'
import { CAR_IDS, type CarId } from '@/domain/model'
import { startDriftRun, recoverDriftRun, stepDriftRun, type DriftRun } from '@/domain/race/driftRun'
import { RACE_TICK_SECONDS } from '@/domain/race/raceEngine'
import { DEFAULT_PREFERENCES } from '@/infrastructure/storage/preferencesRepository'
import { inputForPedals, RaceInputController } from '@/phaser/input/raceInput'
import { button } from '@/ui/dom'
import { attachMenuGlass } from '@/ui/menu/menuGlass'
import { bindRaceHudControls, createRaceHudControls } from '@/ui/screens/raceHudControls'
import { setTextIfChanged } from '@/ui/screens/raceHudDom'
import { stage } from './camera'
import { driveClock } from './clock'
import { editor } from '@/ui/driftEditor'
import { road } from '@/domain/race/driftLayouts'
import { loadImage, paints, parking } from '@/presentation/driftLot'

function get<T extends HTMLElement>(selector: string, type: new () => T) {
  const node = document.querySelector(selector)
  if (!(node instanceof type)) throw new Error(`Missing ${selector}`)
  return node
}

const CUES = { readyTicks: 60, goUntil: 25, brakeUntil: 78 }
const PRECISION = 2
const START_AND_FINISH = 2
const el = (id: string) => get(`#${id}`, HTMLElement)
const menu = get('main', HTMLElement)
const setup = el('setup')
const race = el('race')
const result = el('result')
const canvas = get('#world', HTMLCanvasElement)
const map = get('#map', HTMLCanvasElement)
const hud = { score: el('score'), slide: el('slide'), chain: el('chain'), time: el('time'), lap: el('lap'), cue: el('cue') }
const controls = new RaceInputController()
const view = createRaceHudControls({ ...DEFAULT_PREFERENCES, steeringLayout: 'buttons' }, recover)
const binding = bindRaceHudControls(view, controls, () => 1)
view.boostControl.remove()
view.recover.textContent = ''
view.left.textContent = '‹'
view.right.textContent = '›'
race.append(view.element)

let current: DriftRun | undefined
let scene: ReturnType<typeof stage> | undefined
let design: ReturnType<typeof editor>
let surface: CanvasPattern
let clock = driveClock()
let car: CarId = 'blue'
let pedals: 'auto' | 'manual' = 'auto'
let frames = 0
let ready = 0
const cars = new Map<CarId, HTMLImageElement>()

function choose(group: HTMLElement, target: HTMLElement) {
  for (const item of group.querySelectorAll('button')) item.ariaPressed = String(item === target)
}

function pair(first: string, second: string, activate: (first: boolean) => void) {
  for (const id of [first, second]) {
    const item = el(id)
    item.onclick = () => {
      item.ariaPressed = 'true'
      el(id === first ? second : first).ariaPressed = 'false'
      activate(id === first)
    }
  }
}

function cue(run: DriftRun): string {
  if (ready > 0) return 'READY'
  if (!run.progress.inBounds) return 'OUTSIDE  ·  1×'
  if (!run.progress.attached) return 'MISSED GATE  ·  RECOVER'
  if (run.ticks < CUES.goUntil) return 'GO!'
  if (run.ticks < CUES.brakeUntil) return 'TURN + TAP BRAKE'
  return ''
}

function showHud(run: DriftRun) {
  const remaining = (run.limitTicks - run.ticks) * RACE_TICK_SECONDS
  const checkpoints = run.course.gates.length - START_AND_FINISH
  const lap = run.course.closed ? `LAP ${run.progress.lap}/${run.course.laps}` : `GATE ${run.progress.gate}/${checkpoints}`
  setTextIfChanged(hud.lap, lap)
  setTextIfChanged(hud.time, `${remaining.toFixed(1)}s`)
  setTextIfChanged(hud.score, String(run.score.banked))
  setTextIfChanged(hud.chain, `${run.score.multiplier}× SLIDE`)
  setTextIfChanged(hud.slide, `+${run.score.pending}`)
  setTextIfChanged(hud.cue, cue(run))
}

function tick() {
  if (ready > 0) { ready--; return }
  if (current?.status !== 'driving') return
  const previous = current
  const input = inputForPedals(controls.snapshot(), pedals)
  current = stepDriftRun(previous, pedals === 'auto' ? applyDriftAutoThrottle(previous, input) : input)
  scene?.tick(previous, current)
}

function frame(now: number) {
  if (!current || !scene || race.hidden) return
  const { dt, alpha } = clock.frame(now, tick)
  scene.render(current, alpha, controls.snapshot().steering, dt)
  showHud(current)
  if (current.status === 'driving') frames = requestAnimationFrame(frame)
  else pause()
}

function showDrive() {
  menu.hidden = true
  race.hidden = false
  controls.reset()
  binding.update()
  clock.pause()
  cancelAnimationFrame(frames)
  frames = requestAnimationFrame(frame)
}

function retry() {
  const paint = cars.get(car)
  if (!paint) return
  const layout = design.layout()
  const path = road(layout)
  current = startDriftRun(path, car, layout.laps, layout.seconds)
  scene = stage({ canvas, map }, surface, paint, path, current)
  view.throttle.hidden = pedals === 'auto'
  view.pedals.classList.toggle('manual', pedals === 'manual')
  ready = CUES.readyTicks
  clock = driveClock()
  showHud(current)
  showDrive()
}

function recover() {
  if (!current || race.hidden || ready > 0) return
  current = recoverDriftRun(current)
  scene?.recover(current.driver)
}

function pause() {
  if (!current || race.hidden) return
  cancelAnimationFrame(frames)
  controls.reset()
  binding.update()
  race.hidden = true
  menu.hidden = false
  setup.hidden = true
  result.hidden = false
  const { status, score, progress, ticks } = current
  const paused = status === 'driving'
  el('resume').hidden = !paused
  el('again').classList.toggle('button-primary', !paused)
  el('title').textContent = { driving: 'Paused', dnf: 'Time up · DNF', finished: 'Finish' }[status]
  const elapsed = (ticks - 1 + (progress.finishFraction ?? 1)) * RACE_TICK_SECONDS
  el('stats').textContent = status === 'dnf' ? 'Cross the finish before zero to count your score.' :
    `${score.banked} banked  ·  Best slide +${score.bestSlide}  ·  ${elapsed.toFixed(PRECISION)} s`
}

function keyboard(event: KeyboardEvent, pressed: boolean) {
  const key = event.key.toLowerCase()
  if (!setup.hidden && !menu.hidden) return
  if (key === 'r' && pressed && !event.repeat) return retry()
  if (key === 'escape' && pressed && !event.repeat) return pause()
  if (race.hidden || !['a', 'd', 's', 'w', ' ', 'arrowleft', 'arrowright', 'arrowup', 'arrowdown'].includes(key)) return
  event.preventDefault()
  controls.setKeyboard(key, pressed)
  binding.update()
}

async function init() {
  const fleet = await Promise.all(CAR_IDS.map(async id => [id, await loadImage(paints[id])] as const))
  surface = await parking()
  design = editor(get('#layout', HTMLCanvasElement), surface, el('hint'))
  pair('sprint', 'circuit', first => design.select(first ? 'sprint' : 'circuit'))
  pair('auto', 'manual', first => { pedals = first ? 'auto' : 'manual' })
  for (const [id, image] of fleet) {
    cars.set(id, image)
    const item = button('', id, () => { car = id; choose(el('cars'), item) })
    item.ariaPressed = String(id === car)
    image.alt = `${id} car`
    item.append(image)
    el('cars').append(item)
  }
  el('reset').onclick = design.reset
  el('drive').onclick = el('retry').onclick = el('again').onclick = retry
  el('pause').onclick = pause
  el('resume').onclick = showDrive
  el('back').onclick = () => { setup.hidden = false; result.hidden = true; current = undefined; scene = undefined }
  window.onblur = pause
  document.onvisibilitychange = () => { if (document.hidden) pause() }
  window.onkeydown = event => keyboard(event, true)
  window.onkeyup = event => keyboard(event, false)
  el('loading').hidden = true
  setup.hidden = false
  attachMenuGlass(document.body, menu)
}

void init().catch(error => {
  el('loading').textContent = 'Could not load the parking lot. Reload to retry.'
  console.error(error)
})
