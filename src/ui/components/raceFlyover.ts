import type { PaintChoice, PaintColor } from '@/domain/progression/carPaint'
import type { VehicleSkinId } from '@/domain/progression/vehicleSkins'
import { appendTrackMarker } from '@/ui/components/trackSummary'
import type { CarId, LightingMode, Track } from '@/domain/model'
import type { TrackGeometry } from '@/domain/track/trackGeometry'
import { createRaceFlyoverRenderer } from '@/ui/components/raceFlyoverRenderer'
import { button, element, createUiSurface } from '@/ui/dom'
import { createTrackPreview } from '@/ui/modals/trackPreview'
import { resolveRecoveryCheckpoints } from '@/domain/track/recoveryCheckpoints'

const FRAME_INTERVAL_MS = 32
const DEFAULT_SPEED = 2
const FAST_SPEED = 4
type PlaybackSpeed = 0 | typeof DEFAULT_SPEED | typeof FAST_SPEED

export interface RaceFlyoverPlayback {
  elapsedSeconds: number
  speed?: PlaybackSpeed
}

export function createRaceFlyover(
  track: Track,
  geometry: TrackGeometry,
  car: CarId,
  { lighting, ghost, playback, vintage = false, skin, paint = 'factory', neonColor }: { lighting: LightingMode; ghost: boolean; playback: RaceFlyoverPlayback; vintage?: boolean | undefined; skin?: VehicleSkinId | undefined; paint?: PaintChoice | undefined; neonColor?: PaintColor | undefined },
) {
  const panel = createUiSurface('div', 'race-flyover-panel', 'live')
  const canvas = element('canvas', 'race-flyover')
  const overviewShell = createFlyoverOverview(track, geometry)
  let live = false
  canvas.hidden = true
  const viewToggle = button('View live', 'toggle-race-preview-view', () => {
    live = !live
    canvas.hidden = !live
    overviewShell.toggleAttribute('hidden', live)
    toggle.hidden = !live
    viewToggle.textContent = live ? 'Track map' : 'View live'
    viewToggle.setAttribute('aria-label', live ? 'Show track overview' : 'Show live track preview')
    refresh()
  }, 'race-preview-view-toggle')
  viewToggle.setAttribute('aria-label', 'Show live track preview')
  canvas.setAttribute('role', 'img')
  setFlyoverCanvasPresentation(canvas, track, car, lighting)
  const renderers = createFlyoverRendererCache(geometry, track)
  const motion = window.matchMedia?.('(prefers-reduced-motion: reduce)')
  let speed: PlaybackSpeed = playback.speed ?? (motion?.matches ? 0 : DEFAULT_SPEED)
  const toggle = button('', 'toggle-race-flyover', () => {
    playback.speed = speed === 0 ? DEFAULT_SPEED : speed === DEFAULT_SPEED ? FAST_SPEED : 0
    setSpeed(playback.speed)
  }, 'race-flyover-toggle')
  toggle.hidden = true
  panel.append(overviewShell, canvas, viewToggle, toggle)

  const animation = createFlyoverAnimation(canvas, playback, {
    live: () => live,
    speed: () => speed,
    paint: (context, width, height) => renderers.get(lighting)(context, width, height, { elapsedSeconds: playback.elapsedSeconds, car, ghost, vintage, skin, paint, neonColor }),
  })
  const refresh = animation.refresh

  function setSpeed(value: PlaybackSpeed): void {
    speed = value
    const label = speed === 0 ? 'Play flyover'
      : speed === DEFAULT_SPEED ? 'Double flyover speed' : 'Pause flyover'
    toggle.setAttribute('aria-label', label)
    toggle.title = label
    toggle.textContent = speed === DEFAULT_SPEED ? '2×' : ''
    toggle.classList.toggle('speed-up', speed === DEFAULT_SPEED)
    toggle.classList.toggle('playing', speed === FAST_SPEED)
    refresh()
  }

  const onMotionChange = () => {
    delete playback.speed
    setSpeed(motion?.matches ? 0 : DEFAULT_SPEED)
  }
  const cleanup = observeFlyover(canvas, motion, onMotionChange, animation)
  setSpeed(speed)
  return {
    element: panel,
    setPresentation(nextCar: CarId, nextLighting: LightingMode, nextGhost: boolean, appearance: { vintage: boolean; skin: VehicleSkinId | undefined; paint: PaintChoice; neonColor: PaintColor | undefined } = { vintage: false, skin: undefined, paint: 'factory', neonColor: undefined }): void {
      car = nextCar
      lighting = nextLighting
      ghost = nextGhost
      vintage = appearance.vintage
      skin = appearance.skin
      paint = appearance.paint
      neonColor = appearance.neonColor
      setFlyoverCanvasPresentation(canvas, track, car, lighting)
      // Keep existing pixels visible until the next frame is ready.
      refresh()
    },
    destroy(): void {
      animation.destroy()
      cleanup()
      renderers.clear()
    },
  }
}


/** Retain the canvas, prepared materials and observers across unrelated UI renders. */
export class RaceFlyoverLifecycle {
  private key: string | undefined
  private playback: RaceFlyoverPlayback = { elapsedSeconds: 0 }
  private current: {
    track: Track; geometry: TrackGeometry; car: CarId; lighting: LightingMode; ghost: boolean; vintage: boolean; skin: VehicleSkinId | undefined; paint: PaintChoice; neonColor: PaintColor | undefined
    view: ReturnType<typeof createRaceFlyover>
  } | undefined
  private used = false

  begin(key: string | undefined): void {
    this.used = false
    if (key !== this.key) {
      this.release()
      this.key = key
      this.playback = { elapsedSeconds: 0 }
    }
  }

  get(track: Track, geometry: TrackGeometry, car: CarId, { lighting, ghost, retainCanvas = false, vintage = false, skin, paint = 'factory', neonColor }: {
    lighting: LightingMode
    ghost: boolean
    retainCanvas?: boolean | undefined
    vintage?: boolean | undefined
    skin?: VehicleSkinId | undefined
    paint?: PaintChoice | undefined
    neonColor?: PaintColor | undefined
  }): HTMLElement {
    this.used = true
    const current = this.current
    if (current && current.track === track && current.geometry === geometry &&
        current.car === car && current.lighting === lighting && current.ghost === ghost && current.vintage === vintage && current.skin === skin && current.paint === paint && current.neonColor === neonColor) {
      return current.view.element
    }
    if (retainCanvas && current && current.track === track && current.geometry === geometry) {
      current.view.setPresentation(car, lighting, ghost, { vintage, skin, paint, neonColor })
      this.current = { ...current, car, lighting, ghost, vintage, skin, paint, neonColor }
      return current.view.element
    }
    this.release()
    const view = createRaceFlyover(track, geometry, car, { lighting, ghost, playback: this.playback, vintage, skin, paint, neonColor })
    this.current = { track, geometry, car, lighting, ghost, vintage, skin, paint, neonColor, view }
    return view.element
  }

  end(): void {
    if (!this.used) this.release()
  }

  destroy(): void {
    this.release()
    this.key = undefined
    this.playback = { elapsedSeconds: 0 }
    this.used = false
  }

  private release(): void {
    this.current?.view.destroy()
    this.current = undefined
  }
}

function createFlyoverOverview(track: Track, geometry: TrackGeometry): HTMLElement {
  const overview = createTrackPreview(geometry.path, track.points[0], track.environmentId)
  const overviewShell = element('div', 'race-overview-shell')
  overview.classList.add('race-flyover-overview')
  overview.removeAttribute('aria-hidden')
  overview.setAttribute('role', 'img')
  overview.setAttribute('aria-label', `Track map of ${track.name}; green marks the start and orange marks checkpoints`)
  appendTrackMarker(overview, geometry, geometry.start.position, 'Start', 'start')
  resolveRecoveryCheckpoints(geometry.path, track.recoveryCheckpoints).forEach((index, i) => {
    const point = geometry.path.points[index]
    if (point) appendTrackMarker(overview, geometry, point, `Checkpoint ${i + 1}`, 'checkpoint')
  })
  const legend = element('div', 'race-overview-legend')
  const legendMarker = (label: string, kind: string) => {
    const item = element('span', 'race-overview-legend-item')
    const dot = element('span', `race-overview-legend-dot ${kind}`)
    dot.setAttribute('aria-hidden', 'true')
    item.append(dot, document.createTextNode(label))
    return item
  }
  legend.setAttribute('aria-hidden', 'true')
  legend.append(legendMarker('Start', 'start'), legendMarker('Checkpoints', 'checkpoint'))
  overviewShell.append(overview, legend)
  return overviewShell
}

function setFlyoverCanvasPresentation(canvas: HTMLCanvasElement, track: Track, car: CarId, lighting: LightingMode): void {
  canvas.setAttribute('aria-label', `${lighting === 'night' ? 'Nighttime' : 'Daytime'} flyover of ${track.name}`)
  canvas.dataset.car = car
  canvas.dataset.lighting = lighting
}

function createFlyoverRendererCache(geometry: TrackGeometry, track: Track) {
  const renderers = new Map<LightingMode, ReturnType<typeof createRaceFlyoverRenderer>>()
  return {
    get(lighting: LightingMode) {
      let paint = renderers.get(lighting)
      if (!paint) {
        paint = createRaceFlyoverRenderer(geometry, track, lighting)
        renderers.set(lighting, paint)
      }
      return paint
    },
    clear: () => renderers.clear(),
  }
}

function createFlyoverAnimation(canvas: HTMLCanvasElement, playback: RaceFlyoverPlayback, actions: {
  live: () => boolean
  speed: () => PlaybackSpeed
  paint: (context: CanvasRenderingContext2D, width: number, height: number) => void
}) {
  let visible = true
  let frame: number | undefined
  let lastFrame: number | undefined
  function schedule(): void {
    if (frame !== undefined || !visible || document.hidden || !actions.live()) return
    frame = window.requestAnimationFrame(draw)
  }

  function draw(now: number): void {
    frame = undefined
    const width = canvas.clientWidth
    const height = canvas.clientHeight
    if (!width || !height || !canvas.isConnected) return
    const context = canvas.getContext('2d')
    if (!context) return
    const speed = actions.speed()
    const dt = lastFrame === undefined ? 0 : now - lastFrame
    if (lastFrame === undefined || dt >= FRAME_INTERVAL_MS || speed === 0) {
      // Cap the backing resolution to limit mobile rendering cost.
      const scale = Math.min(window.devicePixelRatio || 1, 2)
      if (canvas.width !== Math.round(width * scale)) canvas.width = Math.round(width * scale)
      if (canvas.height !== Math.round(height * scale)) canvas.height = Math.round(height * scale)
      context.setTransform(scale, 0, 0, scale, 0, 0)
      playback.elapsedSeconds += Math.min(dt, 100) * speed / 1000
      actions.paint(context, width, height)
      lastFrame = now
    }
    if (speed !== 0) schedule()
  }

  function refresh(): void {
    if (frame !== undefined) window.cancelAnimationFrame(frame)
    frame = undefined
    lastFrame = undefined
    schedule()
  }

  function destroy(): void {
    if (frame !== undefined) window.cancelAnimationFrame(frame)
    frame = undefined
  }
  return { refresh, destroy, setVisible(value: boolean): void { visible = value; refresh() } }
}

function observeFlyover(canvas: HTMLCanvasElement, motion: MediaQueryList | undefined, onMotionChange: () => void, animation: ReturnType<typeof createFlyoverAnimation>): () => void {
  const refresh = animation.refresh
  const resize = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(refresh)
  const intersection = typeof IntersectionObserver === 'undefined' ? undefined : new IntersectionObserver(([entry]) => {
    animation.setVisible(entry?.isIntersecting ?? false)
  })
  resize?.observe(canvas)
  intersection?.observe(canvas)
  motion?.addEventListener('change', onMotionChange)
  document.addEventListener('visibilitychange', refresh)
  return () => {
    resize?.disconnect()
    intersection?.disconnect()
    motion?.removeEventListener('change', onMotionChange)
    document.removeEventListener('visibilitychange', refresh)
  }
}
