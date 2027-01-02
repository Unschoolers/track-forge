import type { PartyRound } from '@/application/party/partyRound'
import type { CarId } from '@/domain/model'
import { LivePaint, type LiveBrush } from '@/presentation/livePaint'
import { outlineIcon } from '../components/outlineIcon'
import { button, createUiSurface, element } from '../dom'
import { editorIcon } from '../editor/editorIcons'

const palette = ['#ed523e', '#ed953c', '#efce4f', '#76a94c', '#33796f', '#338ac6',
  '#9066cc', '#dc72a0', '#84533e', '#272930', '#838889', '#f3edda']
const toolPaths = {
  brush: 'M9 13 19 3a2 2 0 0 1 3 3L12 16 M4 15a4 4 0 1 1 6 5c-2 2-5 2-9 1 3-1 2-4 3-6Z',
  fill: 'M3 13 12 4l8 8-9 9H9l-6-6Z M4 13h15 M5 3l6 6 M21 16q-4 6 0 6t0-6Z',
  camo: 'M3 5q6-4 10 0t8 0v14q-5 3-9 0t-9 0Z M4 10q7-4 10 1t6-1 M7 15q4-3 8 1',
  erase: 'm3 14 11-11 7 7-11 11H8l-5-5Z M7 10l7 7 M10 21h11',
  pick: 'm15 4 5 5 M11 6l7 7 M13 8 4 17l-1 4 4-1 9-9 M16 7l4-4',
}
const HALF = .5
const MAX_RECENT = 5
const ZOOM_MAX = 2.5
const BRUSH_SCALE = 100
const DEFAULT_SIZE = 10
export function paintIcon() { return outlineIcon([toolPaths.brush], '1.9') }

function swatch(hex: string, apply: (color: string) => void) {
  const chip = button('', 'paint-color', () => apply(hex), 'icon-button paint-color')
  chip.style.setProperty('--swatch', hex)
  chip.dataset.color = hex
  chip.setAttribute('aria-label', `Paint ${hex}`)
  return chip
}

function bindCanvas(art: LivePaint, brush: () => LiveBrush, change: () => void) {
  const canvas = art.canvas
  const fingers = new Map<number, PointerEvent>()
  let zoom = 1, span = 0, drawing = false
  function spacing() {
    const [a, b] = fingers.values()
    return a && b ? Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) : 0
  }
  function point(event: PointerEvent) {
    const rect = canvas.getBoundingClientRect()
    return { x: (event.clientX - rect.left) / rect.width, y: (event.clientY - rect.top) / rect.height }
  }
  function end(event: PointerEvent) {
    fingers.delete(event.pointerId)
    art.end()
    drawing = false
  }
  canvas.onpointerdown = event => {
    canvas.setPointerCapture(event.pointerId)
    fingers.set(event.pointerId, event)
    drawing = fingers.size === 1
    if (!drawing) {
      art.end()
      span = spacing() / zoom
      return
    }
    const { x, y } = point(event)
    if (art.begin(brush(), x, y)) change()
  }
  canvas.onpointermove = event => {
    if (!fingers.has(event.pointerId)) return
    fingers.set(event.pointerId, event)
    if (fingers.size > 1 && span > 0) {
      zoom = Math.max(1, Math.min(ZOOM_MAX, spacing() / span))
      canvas.style.scale = String(zoom)
    } else if (drawing) {
      const { x, y } = point(event)
      if (art.move(x, y)) change()
    }
  }
  canvas.onpointerup = canvas.onpointercancel = canvas.onlostpointercapture = end
}

export function paintPanel(round: PartyRound, car: CarId, done: () => void) {
  const view = element('div', 'live-paint')
  view.setAttribute('aria-label', 'Live car paint')
  const art = new LivePaint(car, 'hide-camouflage')
  const previous = round.paints.get(round.local)
  if (previous) art.apply(previous)
  const size = element('input')
  size.type = 'range'
  size.min = '3'
  size.max = '30'
  size.value = String(DEFAULT_SIZE)
  size.setAttribute('aria-label', 'Brush size')
  let color = '#76a94c', secondary = '#272930'
  let tool: LiveBrush['tool'] = 'brush'
  const recent: string[] = []
  const tools = createUiSurface('div', 'hud-card paint-tools', 'live')
  const colors = createUiSurface('div', 'hud-card paint-colors', 'live')
  const history = element('div', 'paint-recent')
  const undo = button('', 'paint-undo', () => { if (art.undo()) changed() }, 'icon-button')
  undo.setAttribute('aria-label', 'Undo paint')
  undo.append(editorIcon('undo'))
  const brush = () => ({ tool, color, secondary, size: Number(size.value) / BRUSH_SCALE })
  const update = () => {
    for (const item of tools.querySelectorAll<HTMLElement>('[data-tool]')) item.setAttribute('aria-pressed', String(item.dataset.tool === tool))
    for (const item of view.querySelectorAll<HTMLElement>('[data-color]')) item.setAttribute('aria-pressed', String(item.dataset.color === color))
    undo.disabled = !art.canUndo
  }
  function select(hex: string) {
    if (color !== hex) { secondary = color; color = hex }
    if (tool === 'erase') tool = 'brush'
    update()
  }
  function changed() {
    round.sendPaint(art.encode())
    if (recent[0] !== color) {
      if (recent.includes(color)) recent.splice(recent.indexOf(color), 1)
      recent.unshift(color)
      if (recent.length > MAX_RECENT) recent.pop()
      history.replaceChildren(...recent.map(hex => swatch(hex, select)))
    }
    update()
  }
  function choose(id: LiveBrush['tool']) {
    tool = id
    if ((id === 'fill' || id === 'camo') && art.begin(brush(), HALF, HALF)) changed()
    update()
  }
  bindCanvas(art, brush, changed)
  const stage = element('div', 'paint-stage')
  stage.append(art.canvas)
  wirePalette({ view, colors, tools, history, size, undo, stage }, { select, choose, done, round })
  update()
  return view
}

interface PaintControls {
  view: HTMLElement; colors: HTMLElement; tools: HTMLElement; history: HTMLElement
  size: HTMLInputElement; undo: HTMLButtonElement; stage: HTMLElement
}

function wirePalette(ui: PaintControls, actions: {
  select(color: string): void; choose(id: LiveBrush['tool']): void; done(): void; round: PartyRound
}) {
  const { view, tools, colors, size, history, stage, undo } = ui
  const sample = button('Tap the arena to pick a color', 'sample-arena', () => undefined, 'paint-sample')
  sample.hidden = true
  sample.addEventListener('click', event => {
    actions.round.sample?.(event.clientX, event.clientY, actions.select)
    sample.hidden = true
    delete view.dataset.picking
  })
  const labels = { brush: 'Brush', fill: 'Fill car', camo: 'Camouflage', erase: 'Eraser', pick: 'Pick arena color' }
  for (const id of ['brush', 'fill', 'camo', 'erase', 'pick'] as const) {
    const item = button('', `paint-${id}`, () => {
      if (id !== 'pick') return actions.choose(id)
      view.dataset.picking = ''
      sample.hidden = false
    }, 'icon-button')
    item.dataset.tool = id
    item.setAttribute('aria-label', labels[id])
    item.title = labels[id]
    item.append(outlineIcon([toolPaths[id]], '1.9'))
    tools.append(item)
  }
  tools.append(undo)
  colors.append(...palette.map(hex => swatch(hex, actions.select)))
  const dock = createUiSurface('div', 'hud-card paint-dock', 'live')
  dock.append(size, button('Done', 'paint-done', actions.done, 'button button-primary'))
  view.append(tools, stage, colors, history, dock, sample)
}
