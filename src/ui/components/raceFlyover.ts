import type { ShopAppearance } from '@/domain/progression/shopAppearance'
import { layoutFromRoad } from '@/domain/track/driftTrack'
import { createDriftOverview } from './driftOverview'
import { appendTrackMarker } from '@/ui/components/trackSummary'
import type { CarId, LightingMode, Track } from '@/domain/model'
import type { TrackGeometry } from '@/domain/track/trackGeometry'
import { createRaceFlyoverRenderer, type FlyoverAppearance } from '@/ui/components/raceFlyoverRenderer'
import { button, element, createUiSurface } from '@/ui/dom'
import { createTrackPreview } from '@/ui/modals/trackPreview'
import { resolveRecoveryCheckpoints } from '@/domain/track/recoveryCheckpoints'
import { attachTrackMapGestures } from '@/ui/components/trackMapGestures'

const FRAME_INTERVAL_MS = 32
const DEFAULT_SPEED = 2
const FAST_SPEED = 4
type PlaybackSpeed = 0 | typeof DEFAULT_SPEED | typeof FAST_SPEED

export interface RaceFlyoverPlayback {
  elapsedSeconds: number
  speed?: PlaybackSpeed
}

export function flyoverAppearance(look: ShopAppearance): FlyoverAppearance {
  return { skin: look.skin, paint: look.paint, finish: look.finish, neonColor: look.neon }
}

interface FlyoverOptions extends FlyoverAppearance {
  lighting: LightingMode
  ghost: boolean
}

export function createRaceFlyover(
  track: Track,
  geometry: TrackGeometry,
  car: CarId,
  { lighting, ghost, playback, ...appearance }: FlyoverOptions & { playback: RaceFlyoverPlayback },
) {
  const panel = createUiSurface('div', 'race-flyover-panel', 'live')
  const canvas = createFlyoverCanvas(track, car, lighting)
  const overview = createFlyoverOverview(track, geometry)
  let live = false
  const viewToggle = button('View live', 'toggle-race-preview-view', () => {
    live = !live
    canvas.hidden = !live
    overview.shell.toggleAttribute('hidden', live)
    overview.legend.hidden = live
    overview.fit.hidden = live
    if (live) overview.gestures.reset()
    toggle.hidden = !live
    viewToggle.textContent = live ? 'Track map' : 'View live'
    viewToggle.setAttribute('aria-label', live ? 'Show track overview' : 'Show live track preview')
    refresh()
  }, 'race-preview-view-toggle')
  viewToggle.setAttribute('aria-label', 'Show live track preview')
  let paint: ReturnType<typeof createRaceFlyoverRenderer> | undefined
  const motion = window.matchMedia?.('(prefers-reduced-motion: reduce)')
  let speed: PlaybackSpeed = playback.speed ?? (motion?.matches ? 0 : DEFAULT_SPEED)
  const toggle = button('', 'toggle-race-flyover', () => {
    playback.speed = speed === 0 ? DEFAULT_SPEED : speed === DEFAULT_SPEED ? FAST_SPEED : 0
    setSpeed(playback.speed)
  }, 'race-flyover-toggle')
  toggle.hidden = true
  const toolbar = element('div', 'race-flyover-toolbar')
  toolbar.append(viewToggle, overview.fit, overview.legend, toggle)
  panel.append(overview.shell, canvas, toolbar)

  const animation = createFlyoverAnimation(canvas, playback, {
    live: () => live,
    speed: () => speed,
    paint: (context, width, height) => {
      paint ??= createRaceFlyoverRenderer(geometry, track, lighting)
      paint(context, width, height, { elapsedSeconds: playback.elapsedSeconds, car, ghost, ...appearance })
    },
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
    setPresentation(nextCar: CarId, nextLighting: LightingMode, nextGhost: boolean, nextAppearance: FlyoverAppearance = {}): void {
      if (lighting !== nextLighting) paint = undefined
      car = nextCar
      lighting = nextLighting
      ghost = nextGhost
      appearance = nextAppearance
      setFlyoverCanvasPresentation(canvas, track, car, lighting)
      // Keep existing pixels visible until the next frame is ready.
      refresh()
    },
    destroy(): void {
      animation.destroy()
      overview.gestures.destroy()
      cleanup()
      paint = undefined
    },
  }
}


function samePresentation(a: FlyoverOptions, b: FlyoverOptions): boolean {
  return a.lighting === b.lighting && a.ghost === b.ghost && a.vintage === b.vintage &&
    a.skin === b.skin && a.paint === b.paint && a.finish === b.finish && a.neonColor === b.neonColor
}

/** Retain the canvas, prepared materials and observers across unrelated UI renders. */
export class RaceFlyoverLifecycle {
  private key: string | undefined
  private playback: RaceFlyoverPlayback = { elapsedSeconds: 0 }
  private current: FlyoverOptions & {
    track: Track; geometry: TrackGeometry; car: CarId
    view: ReturnType<typeof createRaceFlyover>
  } | undefined
  private drift: { track: Track; panel: HTMLElement } | undefined
  private used = false

  begin(key: string | undefined): void {
    this.used = false
    if (key !== this.key) {
      this.release()
      this.key = key
      this.playback = { elapsedSeconds: 0 }
    }
  }

  get(track: Track, geometry: TrackGeometry, car: CarId, { retainCanvas, ...options }: FlyoverOptions & { retainCanvas?: boolean }): HTMLElement {
    this.used = true
    if (track.drift) {
      if (this.drift?.track !== track) {
        this.release()
        const { panel } = createDriftOverview(track.name, layoutFromRoad(track, track.drift))
        this.drift = { track, panel }
      }
      return this.drift.panel
    }
    const current = this.current
    if (current && current.track === track && current.geometry === geometry) {
      if (current.car === car && samePresentation(current, options)) return current.view.element
      if (retainCanvas) {
        const { lighting, ghost, ...appearance } = options
        current.view.setPresentation(car, lighting, ghost, appearance)
        this.current = { track, geometry, car, ...options, view: current.view }
        return current.view.element
      }
    }
    this.release()
    const view = createRaceFlyover(track, geometry, car, { ...options, playback: this.playback })
    this.current = { track, geometry, car, ...options, view }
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
    this.drift = undefined
    this.current?.view.destroy()
    this.current = undefined
  }
}

function createFlyoverOverview(track: Track, geometry: TrackGeometry) {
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
  overviewShell.append(overview)
  const fit = button('Fit', 'fit-track-map', () => gestures.reset(), 'race-preview-fit-toggle')
  fit.setAttribute('aria-label', 'Fit map')
  fit.title = 'Fit map'
  fit.disabled = true
  const gestures = attachTrackMapGestures(overview, overviewShell, zoomed => { fit.disabled = !zoomed })
  return { shell: overviewShell, legend, fit, gestures }
}

function createFlyoverCanvas(track: Track, car: CarId, lighting: LightingMode): HTMLCanvasElement {
  const canvas = element('canvas', 'race-flyover')
  canvas.hidden = true
  canvas.setAttribute('role', 'img')
  setFlyoverCanvasPresentation(canvas, track, car, lighting)
  return canvas
}

function setFlyoverCanvasPresentation(canvas: HTMLCanvasElement, track: Track, car: CarId, lighting: LightingMode): void {
  canvas.setAttribute('aria-label', `${lighting === 'night' ? 'Nighttime' : 'Daytime'} flyover of ${track.name}`)
  canvas.dataset.car = car
  canvas.dataset.lighting = lighting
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
