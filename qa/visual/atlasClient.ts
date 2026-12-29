import { getTrackEnvironment } from '@/presentation/environments'
import { environmentContract } from './environmentContract'
import { createArtCanvas } from '@/presentation/environments/meadowBitmapArt'
import { loadAtlasCatalog, type AtlasGroup, type AtlasRow, type AtlasStrip, type Frame } from './atlasCatalog'

const MOTION_CLOSEUP = { width: 132, height: 92 }
const STILL_CLOSEUP = { width: 174, height: 166 }
const GAME = { width: 128, height: 104, crowdCenter: .38, carTop: .79 }
const STATIC_GAME_MIN_HEIGHT = 142
const MIDPOINT = .5
const ALPHA = 3
const OPAQUE_ALPHA = 255
const SOLID_ALPHA = 192
const RGBA = 4
const HASH_SEED = 2_166_136_261
const HASH_PRIME = 16_777_619
const HASH_RADIX = 16
const HASH_DIGITS = 8
const CLOSEUP_PADDING = 6
const CLOSEUP_TOTAL_PADDING = CLOSEUP_PADDING + CLOSEUP_PADDING
const MODES = ['day', 'night'] as const

type Mode = typeof MODES[number]

interface Bounds {
  left: number
  top: number
  right: number
  bottom: number
}

interface FrameMetrics {
  readonly bounds: Bounds
  readonly visiblePixels: number
  readonly opaquePixels: number
  readonly solidWorldArea: number
  readonly edgeInset: number
  readonly pixelHash: string
  readonly source: { readonly width: number; readonly height: number }
  readonly world: { readonly width: number; readonly height: number }
}

function includePixel(bounds: Bounds, x: number, y: number): void {
  bounds.left = Math.min(bounds.left, x)
  bounds.top = Math.min(bounds.top, y)
  bounds.right = Math.max(bounds.right, x + 1)
  bounds.bottom = Math.max(bounds.bottom, y + 1)
}

function inspect({ canvas, worldWidth, worldHeight }: Frame): FrameMetrics {
  const { width, height } = canvas
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Canvas 2D is unavailable for atlas inspection')
  const image = context.getImageData(0, 0, width, height)
  const pixels = new Uint32Array(image.data.buffer, image.data.byteOffset, image.data.length / RGBA)
  const bounds = { left: width, top: height, right: 0, bottom: 0 }
  let visiblePixels = 0
  let solidPixels = 0
  let opaquePixels = 0
  let hash = HASH_SEED
  for (const [i, pixel] of pixels.entries()) {
    hash = Math.imul(hash ^ pixel, HASH_PRIME)
    const alpha = image.data[i * RGBA + ALPHA] ?? 0
    if (alpha === 0) continue
    includePixel(bounds, i % width, Math.floor(i / width))
    visiblePixels += 1
    if (alpha === OPAQUE_ALPHA) opaquePixels += 1
    if (alpha >= SOLID_ALPHA) solidPixels += 1
  }
  const edgeInset = Math.min(bounds.left, bounds.top, width - bounds.right, height - bounds.bottom)
  return {
    bounds, visiblePixels, opaquePixels, solidWorldArea: solidPixels * (worldWidth / width) * (worldHeight / height),
    edgeInset, pixelHash: (hash >>> 0).toString(HASH_RADIX).padStart(HASH_DIGITS, '0'),
    source: { width, height }, world: { width: worldWidth, height: worldHeight },
  }
}

function node<Tag extends keyof HTMLElementTagNameMap>(tag: Tag, className = '', text?: string): HTMLElementTagNameMap[Tag] {
  const element = document.createElement(tag)
  element.className = className
  if (text) element.textContent = text
  return element
}

function gameScale(frame: Frame, car?: Frame): HTMLCanvasElement {
  const width = car ? GAME.width : Math.max(GAME.width, Math.ceil(frame.worldWidth))
  const height = car ? GAME.height : Math.max(STATIC_GAME_MIN_HEIGHT, Math.ceil(frame.worldHeight))
  const { canvas, context } = createArtCanvas(width, height)
  canvas.className = 'game-scale'
  context.imageSmoothingQuality = 'high'
  const centerY = height * (car ? GAME.crowdCenter : MIDPOINT)
  context.drawImage(frame.canvas, (width - frame.worldWidth) * MIDPOINT, centerY - frame.worldHeight * MIDPOINT, frame.worldWidth, frame.worldHeight)
  if (car) context.drawImage(car.canvas, (width - car.worldWidth) * MIDPOINT, height * GAME.carTop, car.worldWidth, car.worldHeight)
  return canvas
}

function closeup(frame: Frame, bounds: Bounds, animated: boolean): HTMLCanvasElement {
  const size = animated ? MOTION_CLOSEUP : STILL_CLOSEUP
  const { canvas, context } = createArtCanvas(size.width, size.height)
  canvas.className = 'closeup'
  const width = bounds.right - bounds.left
  const height = bounds.bottom - bounds.top
  if (width <= 0 || height <= 0) return canvas
  const zoom = Math.min((size.width - CLOSEUP_TOTAL_PADDING) / width, (size.height - CLOSEUP_TOTAL_PADDING) / height)
  const x = (size.width - width * zoom) * MIDPOINT
  const y = (size.height - height * zoom) * MIDPOINT
  context.drawImage(frame.canvas, bounds.left, bounds.top, width, height, x, y, width * zoom, height * zoom)
  return canvas
}

function renderStrip(host: HTMLElement, strip: AtlasStrip, car: Frame) {
  const animated = strip.repeats !== undefined
  const frames = strip.frames.map((frame, index) => {
    const metrics = inspect(frame)
    const cell = node('figure')
    cell.append(gameScale(frame, animated ? car : undefined), closeup(frame, metrics.bounds, animated))
    cell.append(node('figcaption', '', animated ? `Pose ${index + 1}` : strip.label))
    host.append(cell)
    return metrics
  })
  return { label: strip.label, opaque: strip.opaque, repeats: strip.repeats, minimumSolidWorldArea: strip.minimumSolidWorldArea, frames }
}

function renderLighting(host: HTMLElement, row: AtlasRow, mode: Mode, car: Frame) {
  const lighting = node('div', `lighting ${mode}`)
  host.append(lighting)
  return row[mode].map(strip => renderStrip(lighting, strip, car))
}

function renderGroup(host: HTMLElement, group: AtlasGroup, car: Frame) {
  const element = node('section', group.city ? 'group city' : 'group')
  const header = node('header', 'columns')
  header.append(node('h2', '', group.label), node('span', '', 'Day'), node('span', '', 'Night'))
  element.append(header)
  const rows = group.rows.map(row => {
    const rowElement = node('div', 'columns asset-row')
    rowElement.append(node('h3', '', row.label))
    element.append(rowElement)
    const lighting = MODES.map(mode => ({ mode, strips: renderLighting(rowElement, row, mode, car) }))
    return { label: row.label, distinct: row.distinct, lighting }
  })
  host.append(element)
  return { label: group.label, rows }
}

function publish(report: HTMLElement, state: string, data: object): void {
  report.textContent = JSON.stringify(data)
  report.dataset.state = state
}

async function renderAtlas(report: HTMLElement): Promise<void> {
  const host = document.querySelector('main')
  if (!host) throw new Error('Missing atlas sheet element')
  const started = performance.now()
  const environment = new URL(location.href).searchParams.get('environment') ?? undefined
  if (environment !== undefined) {
    const contract = environmentContract(environment)
    const theme = getTrackEnvironment(contract.environment)
    host.style.setProperty('--day', theme.day.raceGround)
    host.style.setProperty('--night', theme.night.raceGround)
    const heading = host.querySelector('h1')
    if (heading) heading.textContent = `Wheeligans · ${theme.label}`
    const caption = host.querySelector('p')
    if (caption) caption.textContent = `World scale above each detail. ${contract.props.length} prop types · ${contract.materials.length} paint materials · ${contract.zones.length} zones`
  }
  const { groups, car } = await loadAtlasCatalog(environment)
  const prepared = performance.now()
  const sections = groups.map(group => renderGroup(host, group, car))
  const carMetrics = inspect(car)
  publish(report, 'ready', {
    schemaVersion: 1, environment,
    metrics: { prepareMs: Math.round(prepared - started), renderMs: Math.round(performance.now() - prepared) },
    scaleReference: carMetrics,
    sections,
  })
}

const report = document.querySelector<HTMLElement>('#atlas-report')
if (!report) throw new Error('Missing atlas report element')
void renderAtlas(report).catch((error: unknown) => publish(report, 'failed', { error: String(error) }))
