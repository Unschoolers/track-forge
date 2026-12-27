import type { UiSound } from '@/application/ports/feedback'
import { CAR_IDS, type CarId } from '@/domain/model'
import asphalt from '@/assets/sfx/asphalt.wav?url&no-inline'
import back from '@/assets/sfx/back.wav?url&no-inline'
import charge from '@/assets/sfx/boost-charge.wav?url&no-inline'
import ready from '@/assets/sfx/boost-ready.wav?url&no-inline'
import release from '@/assets/sfx/boost-release.wav?url&no-inline'
import turn from '@/assets/sfx/card-turn.wav?url&no-inline'
import blueEngine from '@/assets/sfx/engine-blue.wav?url&no-inline'
import greenEngine from '@/assets/sfx/engine-green.wav?url&no-inline'
import redEngine from '@/assets/sfx/engine-red.wav?url&no-inline'
import yellowEngine from '@/assets/sfx/engine-yellow.wav?url&no-inline'
import lock from '@/assets/sfx/garage-lock.wav?url&no-inline'
import grit from '@/assets/sfx/grit.wav?url&no-inline'
import ice from '@/assets/sfx/ice.wav?url&no-inline'
import foil from '@/assets/sfx/legendary-foil.wav?url&no-inline'
import open from '@/assets/sfx/open.wav?url&no-inline'
import paint from '@/assets/sfx/paint.wav?url&no-inline'
import paintBatch from '@/assets/sfx/paint-batch.mp3?url&no-inline'
import paintJackpot from '@/assets/sfx/paint-jackpot.mp3?url&no-inline'
import paintPop from '@/assets/sfx/paint-pop.mp3?url&no-inline'
import record from '@/assets/sfx/record.wav?url&no-inline'
import rewardAvatar from '@/assets/sfx/reward-avatar.mp3?url&no-inline'
import rewardCharge from '@/assets/sfx/reward-charge.mp3?url&no-inline'
import rewardFlip from '@/assets/sfx/reward-flip.mp3?url&no-inline'
import slide from '@/assets/sfx/slide.wav?url&no-inline'
import select from '@/assets/sfx/switch.wav?url&no-inline'
import upshift from '@/assets/sfx/upshift.wav?url&no-inline'

const MENU = {
  switch: { url: select, gain: .058 },
  open: { url: open, gain: .057 },
  back: { url: back, gain: .048 },
  paint: { url: paint, gain: .059 },
  'garage-lock': { url: lock, gain: .115 },
  'card-turn': { url: turn, gain: .067 },
  'legendary-foil': { url: foil, gain: .112 },
  'paint-pop': { url: paintPop, gain: .078 },
  'paint-jackpot': { url: paintJackpot, gain: .102 },
  'paint-batch': { url: paintBatch, gain: .092 },
  'reward-charge': { url: rewardCharge, gain: .078 },
  'reward-flip': { url: rewardFlip, gain: .112 },
  'reward-avatar': { url: rewardAvatar, gain: .075 },
} satisfies Record<Exclude<UiSound, 'shop-unlock'>, { url: string; gain: number }>

const RACE = {
  upshift: { url: upshift, gain: .021 },
  'boost-charge': { url: charge, gain: .038 },
  'boost-ready': { url: ready, gain: .078 },
  'boost-release': { url: release, gain: .144 },
  record: { url: record, gain: .106 },
}
const LOOPS = { asphalt, grit, ice, slide }
const ENGINE_SAMPLES = {
  blue: blueEngine,
  green: greenEngine,
  yellow: yellowEngine,
  red: redEngine,
} satisfies Record<CarId, string>
const CUES = { ...MENU, ...RACE }
type Cue = keyof typeof CUES
type Loop = keyof typeof LOOPS
type Sample = Cue | Loop | CarId
type Bank = 'menu' | 'race'

interface Voice {
  readonly source: AudioBufferSourceNode
  readonly gain: GainNode
}

const MIX = { smoothing: .03, release: .012, tail: .065, confirmPitch: 1.12 }

/** Decode once on the game's audio context. A late decode never replays a missed action. */
export class SoundSamples {
  private readonly buffers = new Map<Sample, AudioBuffer>()
  private readonly voices = new Map<Sample, Voice>()
  private readonly loading = new Map<Bank, Promise<void>>()
  private readonly retried = new Set<Bank>()
  private readonly lifetime = new AbortController()

  constructor(
    private readonly context: AudioContext,
    private readonly output: AudioNode,
    private readonly onPlay?: (cue: Cue) => void,
  ) {}

  preload(bank: Bank): Promise<void> {
    const pending = this.loading.get(bank)
    if (pending !== undefined) return pending
    const group = bank === 'menu' ? MENU : RACE
    const work = Object.entries(group).map(([name, spec]) => this.decode(name as Cue, spec.url))
    if (bank === 'race') {
      for (const [name, url] of Object.entries(LOOPS)) work.push(this.decode(name as Loop, url))
      for (const car of CAR_IDS) work.push(this.decode(car, ENGINE_SAMPLES[car]))
    }
    const complete = Promise.all(work).then(results => {
      // Retry only missing clips on the next bank request. Never retry every frame.
      if (results.includes(false) && !this.retried.has(bank)) {
        this.retried.add(bank)
        this.loading.delete(bank)
      }
    })
    this.loading.set(bank, complete)
    return complete
  }

  engineBuffer(car: CarId): AudioBuffer | undefined {
    return this.buffers.get(car)
  }

  private async decode(name: Sample, url: string): Promise<boolean> {
    const { signal } = this.lifetime
    if (signal.aborted || this.buffers.has(name)) return true
    try {
      const response = await fetch(url, { signal })
      if (!response.ok) throw new Error(`Sound request failed (${response.status})`)
      const buffer = await this.context.decodeAudioData(await response.arrayBuffer())
      if (!signal.aborted) this.buffers.set(name, buffer)
      return true
    } catch (error) {
      if (!signal.aborted) console.error('Could not load Track Forge sound', name, error)
      return false
    }
  }

  private voice(name: Sample, buffer: AudioBuffer, signal?: AbortSignal): Voice {
    const source = this.context.createBufferSource()
    const gain = this.context.createGain()
    source.buffer = buffer
    source.connect(gain).connect(this.output)
    const cancel = () => {
      if (this.voices.get(name)?.source === source) this.stop(name)
    }
    signal?.addEventListener('abort', cancel, { once: true })
    source.onended = () => {
      signal?.removeEventListener('abort', cancel)
      source.disconnect()
      gain.disconnect()
      if (this.voices.get(name)?.source === source) this.voices.delete(name)
    }
    const voice = { source, gain }
    this.voices.set(name, voice)
    return voice
  }

  play(name: Cue, options?: { offset?: number; rate?: number; signal?: AbortSignal }): boolean {
    const buffer = this.buffers.get(name)
    if (!buffer) return false
    this.stop(name)
    const { source, gain } = this.voice(name, buffer, options?.signal)
    gain.gain.value = CUES[name].gain
    source.playbackRate.value = options?.rate ?? 1
    source.start(0, options?.offset ?? 0)
    this.onPlay?.(name)
    return true
  }

  menu(sound: UiSound, confirm: boolean, signal?: AbortSignal): boolean {
    if (sound === 'shop-unlock') {
      const playback = signal ? { signal } : {}
      const latch = this.play('garage-lock', { ...playback, rate: 1.16 })
      return this.play('legendary-foil', { ...playback, rate: .88 }) || latch
    }
    if (sound === 'reward-flip' || sound === 'back') this.stop('reward-charge')
    if (signal) return this.play(sound, { signal })
    if (sound === 'legendary-foil') {
      const turn = this.play('card-turn')
      return this.play(sound) || turn
    }
    return this.play(sound, sound === 'switch' && confirm ? { rate: MIX.confirmPitch } : undefined)
  }

  loop(name: Loop, gain: number, rate: number): boolean {
    const buffer = this.buffers.get(name)
    if (!buffer) return false
    if (gain <= 0) {
      this.stop(name)
      return true
    }
    const now = this.context.currentTime
    let voice = this.voices.get(name)
    if (!voice) {
      voice = this.voice(name, buffer)
      voice.gain.gain.value = 0
      voice.source.playbackRate.value = rate
      voice.source.loop = true
      voice.source.start()
    }
    voice.gain.gain.setTargetAtTime(gain, now, MIX.smoothing)
    voice.source.playbackRate.setTargetAtTime(rate, now, MIX.smoothing)
    return true
  }

  stop(name: Sample): void {
    const voice = this.voices.get(name)
    if (!voice) return
    this.voices.delete(name)
    const now = this.context.currentTime
    voice.gain.gain.setTargetAtTime(0, now, MIX.release)
    voice.source.stop(now + MIX.tail)
  }

  silence(): void {
    for (const key of this.voices.keys()) this.stop(key)
  }

  destroy(): void {
    this.lifetime.abort()
    this.silence()
    this.buffers.clear()
  }
}
