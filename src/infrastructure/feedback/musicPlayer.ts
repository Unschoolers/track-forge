/** Narrow playback contract; Phaser owns decoded buffers and sound instances. */
export interface MusicSound {
  readonly isPlaying: boolean
  readonly isPaused: boolean
  readonly seek: number
  play(config: { loop: boolean; volume: number; seek: number }): boolean
  pause(): boolean
  resume(): boolean
  setVolume(volume: number): unknown
  destroy(): void
}

export interface MusicBackend {
  load(url: string): Promise<MusicSound>
  release(url: string, sound: MusicSound): void
}

interface MusicDeck {
  readonly sound: MusicSound
  level: number
  target: number
}

const CROSSFADE_MS = 1500
const MIX_FADE_MS = 300
const DUCK_ATTACK_MS = 60
const DUCK_RELEASE_MS = 640
const DUCK_CUES: Readonly<Record<string, { gain: number; hold: number }>> = {
  'garage-lock': { gain: 0.79, hold: 140 },
  'legendary-foil': { gain: 0.708, hold: 350 },
  'paint-jackpot': { gain: 0.79, hold: 240 },
  'reward-flip': { gain: 0.708, hold: 550 },
  'boost-ready': { gain: 0.84, hold: 180 },
  'boost-release': { gain: 0.79, hold: 1000 },
  record: { gain: 0.708, hold: 350 },
}

interface DuckEnvelope {
  readonly start: number
  readonly from: number
  readonly gain: number
  readonly holdUntil: number
}

interface MixTransition<Track> {
  readonly start: number
  readonly duration: number
  readonly mix: { track: Track; deck: MusicDeck; from: number; to: number }[]
}

function duckGain(envelope: DuckEnvelope, now: number): number {
  const attackProgress = Math.min((now - envelope.start) / DUCK_ATTACK_MS, 1)
  if (attackProgress < 1) return envelope.from + (envelope.gain - envelope.from) * attackProgress
  if (now <= envelope.holdUntil) return envelope.gain
  const releaseProgress = Math.min((now - envelope.holdUntil) / DUCK_RELEASE_MS, 1)
  return envelope.gain + (1 - envelope.gain) * releaseProgress
}

export class BrowserMusicPlayer<MusicTrack extends string> {
  private readonly decks = new Map<MusicTrack, MusicDeck>()
  private readonly positions = new Map<MusicTrack, number>()
  private frame: number | undefined
  private transition: MixTransition<MusicTrack> | undefined
  private duckEnvelope: DuckEnvelope | undefined
  private duckLevel = 1
  private track: MusicTrack | null = null
  private level = 1
  private volume = 0
  private foreground = true
  private unlocked = false
  private loading = false
  private destroyed = false

  constructor(
    private readonly tracks: Record<MusicTrack, string>,
    private readonly backend: MusicBackend,
    private readonly onUnavailable?: (track: MusicTrack) => void,
  ) {}

  setTrack(track: MusicTrack | null, level = 1): void {
    if (track === this.track && level === this.level) return
    this.track = track
    this.level = level
    this.updatePlayback()
  }

  setVolume(volume: number): void {
    if (volume === this.volume) return
    this.volume = volume
    for (const deck of this.decks.values()) this.applyVolume(deck)
    this.updatePlayback()
  }

  setForeground(foreground: boolean): void {
    this.foreground = foreground
    this.updatePlayback()
  }

  unlock(): void {
    this.unlocked = true
    this.updatePlayback()
  }

  duck(cue: string): void {
    if (!this.active || !this.track || !Object.hasOwn(DUCK_CUES, cue)) return
    const settings = DUCK_CUES[cue]
    if (!settings) return
    const now = performance.now()
    const current = this.duckEnvelope ? duckGain(this.duckEnvelope, now) : 1
    const previousHold = this.duckEnvelope?.holdUntil ?? now
    this.duckEnvelope = {
      start: now,
      from: current,
      gain: Math.min(current, this.duckEnvelope?.gain ?? 1, settings.gain),
      holdUntil: Math.max(previousHold, now + DUCK_ATTACK_MS + settings.hold),
    }
    this.renderMix()
  }

  clearDuck(): void {
    if (!this.duckEnvelope && this.duckLevel === 1) return
    this.duckEnvelope = undefined
    this.duckLevel = 1
    for (const deck of this.decks.values()) this.applyVolume(deck)
    if (!this.transition) this.cancelFade()
  }

  destroy(): void {
    this.destroyed = true
    this.stopPlayback()
    for (const track of this.decks.keys()) this.release(track)
    this.positions.clear()
  }

  private get active(): boolean {
    return !this.destroyed && this.unlocked && this.foreground && this.volume > 0
  }

  private applyVolume(deck: MusicDeck): void {
    deck.sound.setVolume(this.volume * deck.level * this.duckLevel)
  }

  private cancelFade(): void {
    if (this.frame !== undefined) cancelAnimationFrame(this.frame)
    this.frame = undefined
    this.transition = undefined
  }

  private stopPlayback(): void {
    this.cancelFade()
    for (const [track, deck] of this.decks) {
      deck.sound.pause()
      deck.level = deck.target = 0
      this.applyVolume(deck)
      if (track !== this.track) this.release(track)
    }
    this.clearDuck()
  }

  private release(track: MusicTrack): void {
    const deck = this.decks.get(track)
    if (!deck) return
    this.positions.set(track, deck.sound.seek)
    this.decks.delete(track)
    this.backend.release(this.tracks[track], deck.sound)
  }

  private updatePlayback(): void {
    if (!this.active) {
      this.stopPlayback()
      return
    }
    const track = this.track
    if (!track) {
      this.fadeTo(undefined)
      return
    }
    const deck = this.decks.get(track)
    if (!deck) {
      if (!this.loading) void this.load(track)
      return
    }
    const sound = deck.sound
    if (!sound.isPlaying) {
      const started = sound.isPaused
        ? sound.resume()
        : sound.play({ loop: true, volume: 0, seek: this.positions.get(track) ?? 0 })
      if (!started) {
        console.error('Could not start soundtrack', track)
        this.onUnavailable?.(track)
        return
      }
    }
    this.fadeTo(deck)
  }

  private async load(track: MusicTrack): Promise<void> {
    this.loading = true
    // Bound decoded PCM to two songs even during rapid mode changes.
    if (this.decks.size >= 2) {
      this.cancelFade()
      const quietest = [...this.decks].sort((a, b) => a[1].level - b[1].level)[0]
      if (quietest) this.release(quietest[0])
      for (const deck of this.decks.values()) deck.target = deck.level
      if (this.duckEnvelope) this.renderMix()
    }
    let sound: MusicSound
    try {
      sound = await this.backend.load(this.tracks[track])
    } catch (error) {
      this.loading = false
      console.error('Could not load soundtrack', track, error)
      if (this.track === track) this.onUnavailable?.(track)
      else if (this.active) this.updatePlayback()
      return
    }
    this.loading = false
    if (!this.active || this.track !== track) {
      this.backend.release(this.tracks[track], sound)
    } else {
      this.decks.set(track, { sound, level: 0, target: 0 })
    }
    if (this.active) this.updatePlayback()
  }

  private fadeTo(incoming: MusicDeck | undefined): void {
    const mix = [...this.decks].map(([track, deck]) => ({
      track, deck, from: deck.level, to: deck === incoming ? this.level : 0,
    }))
    if (mix.every(({ deck, to }) => deck.target === to)) return
    this.cancelFade()
    const audible = mix.some(({ from }) => from > 0)
    const changingTrack = mix.some(({ deck, from }) => deck !== incoming && from > 0)
    const duration = changingTrack ? CROSSFADE_MS : MIX_FADE_MS
    for (const { deck, to } of mix) deck.target = to
    this.transition = { start: performance.now(), duration: audible ? duration : 0, mix }
    this.renderMix()
  }

  private advanceTransition(now: number): void {
    const transition = this.transition
    if (!transition) return
    const progress = transition.duration === 0 ? 1 : Math.min((now - transition.start) / transition.duration, 1)
    for (const { track, deck, from, to } of transition.mix) {
      deck.level = progress === 1 ? to : from + (to - from) * progress
      if (progress === 1 && to === 0 && track !== this.track) this.release(track)
    }
    if (progress === 1) this.transition = undefined
  }

  private readonly renderMix = (): void => {
    if (this.frame !== undefined) cancelAnimationFrame(this.frame)
    this.frame = undefined
    const now = performance.now()
    if (this.duckEnvelope) {
      this.duckLevel = duckGain(this.duckEnvelope, now)
      if (this.duckLevel === 1 && now >= this.duckEnvelope.holdUntil) this.duckEnvelope = undefined
    }
    this.advanceTransition(now)
    for (const deck of this.decks.values()) this.applyVolume(deck)
    if (this.transition || this.duckEnvelope) this.frame = requestAnimationFrame(this.renderMix)
  }
}
