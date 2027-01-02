import Phaser from 'phaser'
import type { AppMode, SceneHost } from '@/app/createApplication'
import { BootScene } from '@/phaser/scenes/BootScene'
import {
  EditorScene,
  type SceneControllerPort,
} from '@/phaser/scenes/EditorScene'
import { RaceScene } from '@/phaser/scenes/RaceScene'
import type { RaceFrameDiagnostics } from '@/infrastructure/qa/raceFrameDiagnostics'
import type { RacePerformance } from '@/infrastructure/qa/racePerformance'
import type { RaceSessionPort } from '@/application/race/raceSession'
import type { RaceControlsPort } from '@/application/ports/input'
import { DEFAULT_FRAME_RATE_LIMIT, type GraphicsQuality, type Preferences } from '@/application/ports/storage'
import type { LightingMode, Track } from '@/domain/model'
import type { TrackGeometry } from '@/domain/track/trackGeometry'
import type { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { normalizeTrackEnvironmentId } from '@/domain/track/trackEnvironment'
import type { SurfaceWeathering } from '@/domain/race/weather'
import { runRaceLoad } from './rendering/raceLoad'
import { prependStartupRaceEffects, prepareStartupAtlas, raceGroundPreparation, RacePresentationPreparation, usesAnimatedTerrain } from '@/phaser/rendering/racePresentationPreparation'
import { FrameLimitedGame } from './frameLimitedGame'
import { editorGraphicsPixelRatio, graphicsPixelRatio, backingSize } from '@/phaser/rendering/graphicsQuality'

function pixelRatioForMode(mode: AppMode, quality: GraphicsQuality | undefined, devicePixelRatio: number): number {
  if (mode === 'race') return graphicsPixelRatio(quality, devicePixelRatio)
  if (mode === 'editor') return editorGraphicsPixelRatio(quality, devicePixelRatio)
  return 1
}

export class PhaserSceneHost implements SceneHost {
  private game: FrameLimitedGame | undefined
  private mode: AppMode = 'home'
  private raceTrackId: string | undefined
  private raceRunId: number | undefined
  private raceLighting: string | undefined
  private pausedPreferences: Preferences | undefined
  private readonly racePreparation = new RacePresentationPreparation()
  private renderPixelRatio = 1
  private resizeObserver: ResizeObserver | undefined

  private readonly onConeHit: ((strength: number) => void) | undefined
  private readonly raceControls: RaceControlsPort
  private readonly geometry: TrackGeometryService
  private readonly racePerformance: RacePerformance | undefined
  private readonly frameDiagnostics: RaceFrameDiagnostics | undefined

  constructor(
    private readonly parent: HTMLElement,
    private readonly controller: SceneControllerPort,
    private readonly raceSession: RaceSessionPort,
    { raceControls, geometry, racePerformance, frameDiagnostics, onConeHit }: {
      onConeHit?: (strength: number) => void
      raceControls: RaceControlsPort
      geometry: TrackGeometryService
      racePerformance?: RacePerformance | undefined
      frameDiagnostics?: RaceFrameDiagnostics | undefined
    },
  ) {
    this.raceControls = raceControls
    this.onConeHit = onConeHit
    this.geometry = geometry
    this.racePerformance = racePerformance
    this.frameDiagnostics = frameDiagnostics
  }

  start(mode: AppMode): void {
    if (mode === 'race') this.racePreparation.handoff()
    const modeChanged = this.mode !== mode
    this.mode = mode
    if (!this.game) { this.createGame(mode); return }
    const sceneChanged = this.updateRaceIdentity(mode)
    this.configureRaceRendering(mode, modeChanged || sceneChanged)
    if (modeChanged || sceneChanged) {
      this.renderPixelRatio = pixelRatioForMode(mode, this.controller.snapshot().preferences?.graphicsQuality, window.devicePixelRatio)
      this.resizeCanvas()
    }
    if (modeChanged) this.syncScene()
    else if (sceneChanged) {
      this.game.scene.stop('RaceScene')
      this.game.scene.start('RaceScene')
    }
  }

  private configureRaceRendering(mode: AppMode, newScene: boolean): void {
    const { paused, preferences } = this.controller.snapshot()
    // Nearby's pause menu leaves the race live. Results can also cover a
    // running session while opponents finish. Require an actual local pause.
    const session = mode === 'race' && paused ? this.raceSession.snapshot() : undefined
    const localPause = session?.state?.paused && session.setup?.mode !== 'nearby'
    if (localPause && this.pausedPreferences !== preferences) this.requestRedraw()
    this.pausedPreferences = localPause ? preferences : undefined
    this.game?.configureRaceRendering(
      mode === 'race' ? preferences?.frameRateLimit ?? DEFAULT_FRAME_RATE_LIMIT : undefined,
      mode === 'race' && preferences?.showFps === true,
      newScene,
      mode === 'home' ? 'BootScene' : localPause ? 'RaceScene' : undefined,
    )
  }

  private updateRaceIdentity(mode: AppMode): boolean {
    const racing = mode === 'race'
    const trackId = racing ? this.controller.snapshot().currentTrack?.id : undefined
    const race = racing ? this.raceSession.snapshot() : undefined
    const lighting = race?.setup?.lighting
    // A new run of the same circuit needs a fresh scene so Nearby can arm its countdown.
    const sceneChanged = racing && (trackId !== this.raceTrackId ||
      lighting !== this.raceLighting || race?.runId !== this.raceRunId)
    this.raceLighting = lighting
    this.raceTrackId = trackId
    this.raceRunId = race?.runId
    return sceneChanged
  }

  private createGame(mode: AppMode): void {
    this.renderPixelRatio = pixelRatioForMode(mode, this.controller.snapshot().preferences?.graphicsQuality, window.devicePixelRatio)
    const initial = backingSize(this.parent.clientWidth || 1024, this.parent.clientHeight || 768, this.renderPixelRatio)
    const editor = new EditorScene(this.controller, this.geometry, () => this.renderPixelRatio)
    this.game = new FrameLimitedGame({
      type: Phaser.AUTO,
      parent: this.parent,
      width: initial.width,
      height: initial.height,
      backgroundColor: '#2d7344',
      callbacks: { postBoot: game => {
        game.renderer.on(Phaser.Renderer.Events.RESTORE_WEBGL, this.requestRedraw)
        game.canvas.addEventListener('contextrestored', this.requestRedraw)
      } },
      scene: [
        new BootScene(),
        editor,
        new RaceScene(
          this.controller,
          this.raceSession,
          this.raceControls,
          { geometry: this.geometry, onConeHit: this.onConeHit, editorCamera: () => editor.cameraSnapshot(),
          racePerformance: this.racePerformance,
          frameDiagnostics: this.frameDiagnostics,
          renderPixelRatio: () => this.renderPixelRatio,
          renderFrameSeconds: () => this.game?.presentationSeconds },
        ),
      ],
      input: { activePointers: 3 },
      scale: {
        // CSS owns display size; resize the backing buffer explicitly.
        mode: Phaser.Scale.NONE,
      },
    })
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(this.resizeCanvas)
      this.resizeObserver.observe(this.parent)
    }
    window.addEventListener('resize', this.resizeCanvas)
    this.configureRaceRendering(mode, true)
    this.observeRendering(this.game)
  }

  private observeRendering(game: Phaser.Game): void {
    const frameDiagnostics = this.frameDiagnostics
    if (frameDiagnostics) {
      game.events.on(Phaser.Core.Events.PRE_RENDER, () => frameDiagnostics.beginRender())
      game.events.on(Phaser.Core.Events.POST_RENDER, (_renderer: unknown, time: number) => {
        const state = this.raceSession.snapshot().state
        frameDiagnostics.afterRender(time, state?.tick ?? 0, state?.phase === 'running' && !state.paused)
      })
    }
    const racePerformance = this.racePerformance
    if (racePerformance) {
      game.events.on(Phaser.Core.Events.PRE_RENDER, () => racePerformance.beginRender())
      game.events.on(Phaser.Core.Events.POST_RENDER, (_renderer: unknown, time: number) => {
        racePerformance.afterRender(time, this.raceSession.snapshot())
      })
    }
  }

  private readonly requestRedraw = (): void => { this.game?.requestRedraw() }

  private readonly resizeCanvas = (): void => {
    const game = this.game
    if (!game?.isRunning) return
    const width = this.parent.clientWidth
    const height = this.parent.clientHeight
    if (width <= 0 || height <= 0) return
    const size = backingSize(width, height, this.renderPixelRatio)
    if (game.scale.width !== size.width || game.scale.height !== size.height) {
      game.scale.resize(size.width, size.height)
      game.requestRedraw()
    }
  }

  get webAudio(): Phaser.Sound.WebAudioSoundManager | undefined {
    const sound = this.game?.sound
    return sound instanceof Phaser.Sound.WebAudioSoundManager ? sound : undefined
  }

  whenReady(): Promise<void> {
    const game = this.game
    if (!game) throw new Error('Phaser must start before waiting for it to be ready')
    if (game.isRunning) return Promise.resolve()
    return new Promise((resolve) => game.events.once(Phaser.Core.Events.READY, resolve))
  }

  prepareRace(track: Track, geometry: TrackGeometry, lighting: LightingMode, surface: SurfaceWeathering = 'none'): () => void {
    const game = this.game
    const environment = normalizeTrackEnvironmentId(track.environmentId)
    const lowQuality = this.controller.snapshot().preferences?.graphicsQuality === 'low'
    const night = lighting === 'night'
    const cancel = this.racePreparation.prepare(
      geometry,
      environment,
      night,
      game?.isRunning ? raceGroundPreparation(game, track, geometry, night, lowQuality) : undefined,
      surface,
    )
    // UI and scene subscribers can observe the same launch in either order.
    return () => {
      if (this.controller.snapshot().mode !== 'race') cancel()
    }
  }

  async prepareStartupRace(track: Track, lighting: LightingMode, report: (progress: number) => void, surface: SurfaceWeathering = 'none'): Promise<void> {
    const game = this.game
    if (!game?.isRunning) throw new Error('Phaser must be ready before race atlas preparation')
    const work = prepareStartupAtlas(game.textures, track, this.geometry.get(track), lighting === 'night', {
      surface, animatedTerrain: usesAnimatedTerrain(game, this.controller.snapshot().preferences?.graphicsQuality === 'low'),
    })
    await runRaceLoad(prependStartupRaceEffects(game.textures, game.renderer?.type === Phaser.WEBGL, work), report)
  }

  setRacePreparationForeground(foreground: boolean): void {
    if (foreground) this.requestRedraw()
    this.racePreparation.setForeground(foreground)
  }

  private activeEditor(): EditorScene | undefined {
    if (!this.game?.scene.isActive('EditorScene')) return
    const scene = this.game.scene.getScene('EditorScene')
    return scene instanceof EditorScene ? scene : undefined
  }

  raceCameraRotation(): number | undefined {
    if (!this.game?.scene.isActive('RaceScene')) return undefined
    const camera = this.game.scene.getScene('RaceScene')?.cameras.main
    return camera && 'rotation' in camera && typeof camera.rotation === 'number' ? camera.rotation : undefined
  }

  editorCameraSnapshot(): { x: number; y: number; zoom: number } | null {
    return this.activeEditor()?.cameraSnapshot() ?? null
  }

  setDrivePreview(active: boolean): void {
    this.activeEditor()?.setDrivePreview(active)
  }

  destroy(): void {
    this.racePreparation.cancel()
    this.resizeObserver?.disconnect()
    this.resizeObserver = undefined
    window.removeEventListener('resize', this.resizeCanvas)
    this.game?.canvas?.removeEventListener('contextrestored', this.requestRedraw)
    this.game?.renderer?.off(Phaser.Renderer.Events.RESTORE_WEBGL, this.requestRedraw)
    this.game?.destroy(true)
    this.game = undefined
  }

  private syncScene(): void {
    if (!this.game) return
    if (this.mode === 'editor') {
      this.game.scene.stop('BootScene')
      this.game.scene.stop('RaceScene')
      if (this.game.scene.isSleeping('EditorScene')) this.game.scene.wake('EditorScene')
      else if (!this.game.scene.isActive('EditorScene')) this.game.scene.start('EditorScene')
    } else if (this.mode === 'race') {
      this.game.scene.stop('BootScene')
      // Keep the road visible until the race has loaded its artwork.
      if (!this.controller.snapshot().previewOrigin) this.game.scene.stop('EditorScene')
      this.game.scene.start('RaceScene')
    } else {
      this.game.scene.stop('EditorScene')
      this.game.scene.stop('RaceScene')
      if (!this.game.scene.isActive('BootScene')) this.game.scene.start('BootScene')
    }
  }
}
