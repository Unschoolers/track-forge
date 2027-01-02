import type {
  FeedbackEvent,
  FeedbackPort,
  HornDirection,
  UiSound,
} from '@/application/ports/feedback'
import type { CarId, SurfaceId } from '@/domain/model'
import type { DriftBoostSnapshot } from '@/domain/race/driftBoost'
import { RaceSoundLayers } from './raceSoundLayers'
import { SoundSamples } from './soundSamples'
import { EngineLoop } from './engineLoop'

const CAR_MIX = {
  blue: { suspensionPitch: 1, suspensionWeight: 1, roadTone: 1.08, roadGain: 0.86, slipTone: 1.12, slipGain: 0.72 },
  red: { suspensionPitch: 1.1, suspensionWeight: 0.9, roadTone: 1.12, roadGain: 0.9, slipTone: 1.28, slipGain: 0.82 },
  green: { suspensionPitch: 0.92, suspensionWeight: 1.05, roadTone: 0.84, roadGain: 1.12, slipTone: 0.72, slipGain: 1.28 },
  yellow: { suspensionPitch: 0.68, suspensionWeight: 1.35, roadTone: 0.72, roadGain: 1.08, slipTone: 0.82, slipGain: 0.94 },
} as const

const CONE_CLACK = {
  seconds: 0.026, durationRange: 0.014, frequency: 620, pitchRange: 180, resonance: 1.7,
  gain: 0.008, gainRange: 0.025, endGain: 0.001,
}
const RIVAL = { gain: .30, panSeconds: .08, switchSeconds: .12 }
const SHIFT_RATE = { blue: 1, red: 1.12, green: .96, yellow: .82 }
const CHAIN_WARNING = { seconds: 0.068, pitch: 1550, resonance: 1.2, gain: 0.065, endGain: 0.001 }
const JUMP_LANDING = { compressionGain: 0.06, decaySeconds: 0.055, tirePitchDrop: 210 }

const END_GAIN = .0001
const HORN_TIMING = { duration: .23, sustain: .13 } as const
const HORN = {
  voices: [
    { frequency: 405, ...HORN_TIMING, type: 'sawtooth' },
    { frequency: 510, ...HORN_TIMING, type: 'triangle' },
  ],
  gain: .042,
  stereoBias: .8,
  cutoff: { front: 9_000, rear: 650 },
} as const

interface Tone {
  readonly frequency: number
  readonly duration: number
  readonly sustain?: number
  readonly type: OscillatorType
}

function scheduleTone(context: AudioContext, output: AudioNode, tone: Tone, volume: number, startsAt: number) {
  const oscillator = context.createOscillator()
  const gain = context.createGain()
  oscillator.frequency.value = tone.frequency
  oscillator.type = tone.type
  const endsAt = startsAt + tone.duration
  gain.gain.setValueAtTime(volume, startsAt)
  if (tone.sustain) gain.gain.setValueAtTime(volume, startsAt + tone.sustain)
  gain.gain.exponentialRampToValueAtTime(END_GAIN, endsAt)
  oscillator.connect(gain).connect(output)
  oscillator.start(startsAt)
  oscillator.stop(endsAt)
  return { oscillator, gain }
}

function startSpatialHorn(
  context: AudioContext,
  output: AudioNode,
  direction: HornDirection,
  volume: number,
  onEnd: (stop: () => void) => void,
): () => void {
  const panner = context.createPanner()
  panner.panningModel = 'HRTF'
  panner.positionX.value = direction.right
  panner.positionZ.value = -direction.forward
  // The horn event already carries the distance fade.
  panner.rolloffFactor = 0

  const filter = context.createBiquadFilter()
  filter.type = 'lowpass'
  // Rearward horns also lose brightness on speakers that sum the stereo output.
  const rear = Math.max(0, -direction.forward)
  filter.frequency.value = HORN.cutoff.front * (HORN.cutoff.rear / HORN.cutoff.front) ** rear
  // Keep the main tone audible while the browser loads its HRTF data.
  // Separate tones avoid phase cancellation between stereo and binaural playback.
  const balance = context.createStereoPanner()
  balance.pan.value = direction.right * HORN.stereoBias
  filter.connect(balance).connect(output)
  panner.connect(output)

  const startsAt = context.currentTime
  const voices = [
    scheduleTone(context, filter, HORN.voices[0], volume, startsAt),
    scheduleTone(context, panner, HORN.voices[1], volume, startsAt),
  ]
  let remaining = voices.length
  const release = () => {
    for (const { oscillator, gain } of voices) {
      oscillator.onended = null
      oscillator.disconnect()
      gain.disconnect()
    }
    filter.disconnect()
    panner.disconnect()
    balance.disconnect()
    onEnd(stop)
  }
  const stop = () => {
    for (const { oscillator } of voices) oscillator.stop()
    release()
  }
  for (const { oscillator } of voices) {
    oscillator.onended = () => {
      remaining -= 1
      if (remaining === 0) release()
    }
  }
  return stop
}

interface MusicMix {
  duck(cue: string): void
  clearDuck(): void
}

export interface ToneSink {
  readonly muted?: boolean
  prepareRace?(): void
  playMenu?(sound: UiSound, confirm: boolean, signal?: AbortSignal): boolean
  playRecord?(): boolean
  setBoost?(boost: DriftBoostSnapshot | undefined): void
  unlock(): void
  play(
    frequency: number,
    duration: number,
    volume: number,
    type: OscillatorType,
    delaySeconds?: number,
  ): void
  playSpatialHorn?(direction: HornDirection, volume: number): void
  playLanding(strength: number, jump?: true): void
  playConeHit?(strength: number): void
  playBoostIgnition?(): void
  playDriftChainWarning?(): void
  playJumpTakeoff?(strength: number): void
  setEngine(
    car: CarId,
    speedRatio: number,
    throttle: number,
    cornering: number,
  ): void
  setSurface(surface: SurfaceId | 'grass', speedRatio: number): void
  setSlip(strength: number, speedRatio?: number, surface?: SurfaceId | 'grass'): void
  setRival?(proximity: number, pan: number, speedRatio: number, car: CarId | undefined): void
  silenceContinuous(): void
  destroy(): void
}

export class BrowserToneSink implements ToneSink {
  private context: AudioContext | undefined
  private ownsContext = false

  constructor(
    private readonly getAudio?: () => { context: AudioContext; destination: AudioNode } | undefined,
    private readonly music?: MusicMix,
  ) {}
  private samples: SoundSamples | undefined
  private layers: RaceSoundLayers | undefined
  private boosting = false
  private foreground = true
  private output: GainNode | undefined
  private volume = 1
  private engine: EngineLoop | undefined
  private road: AudioBufferSourceNode | undefined
  private roadFilter: BiquadFilterNode | undefined
  private roadGain: GainNode | undefined
  private sampledRoad = false
  private sampledSlip = false
  private racePrepared = false
  private activeCar: CarId = 'blue'
  private slip: AudioBufferSourceNode | undefined
  private slipFilter: BiquadFilterNode | undefined
  private slipGain: GainNode | undefined
  private rival: EngineLoop | undefined
  private rivalSince = -Infinity
  private rivalPan: StereoPannerNode | undefined
  private readonly activeHorns = new Set<() => void>()

  get muted(): boolean {
    return !this.foreground || this.volume === 0
  }

  get audioContext(): AudioContext | undefined {
    return this.context
  }

  resume(): void {
    if (this.context && this.context.state !== 'running') {
      void this.context.resume().catch(error => console.error('Could not resume game audio', error))
    }
  }

  setVolume(volume: number): void {
    if (this.volume === volume) return
    this.volume = volume
    this.syncOutput()
  }

  setForeground(active: boolean): void {
    if (active === this.foreground) return
    this.foreground = active
    this.syncOutput()
  }

  private syncOutput(): void {
    if (!this.context || !this.output) return
    const volume = this.foreground ? this.volume : 0
    this.output.gain.setValueAtTime(volume, this.context.currentTime)
    if (volume > 0) void this.samples?.preload('menu')
    else this.silenceContinuous()
  }

  prepareRace(): void {
    if (this.foreground && this.volume > 0) void this.samples?.preload('race')
  }

  playMenu(sound: UiSound, confirm: boolean, signal?: AbortSignal): boolean {
    return this.samples?.menu(sound, confirm, signal) ?? false
  }

  playRecord(): boolean {
    return this.samples?.play('record') ?? false
  }

  setBoost(boost: DriftBoostSnapshot | undefined): void {
    this.boosting = boost?.phase === 'active'
    this.layers?.boost(boost)
  }

  unlock(): void {
    if (this.context) return
    const audio = this.getAudio?.()
    if (this.getAudio && !audio) {
      console.error('Phaser Web Audio is unavailable')
      return
    }
    if (!audio && typeof AudioContext === 'undefined') return
    const context = audio?.context ?? new AudioContext()
    this.ownsContext = !audio
    this.context = context
    const output = context.createGain()
    output.connect(audio?.destination ?? context.destination)
    this.output = output
    this.samples = new SoundSamples(context, output, cue => this.music?.duck(cue))
    this.layers = new RaceSoundLayers(this.samples)
    this.syncOutput()
    this.resume()

    const noiseBuffer = this.createNoiseBuffer(context)
    this.startRoadAndSlip(context, output, noiseBuffer)
    if (typeof context.createStereoPanner === 'function') {
      this.rivalPan = context.createStereoPanner()
      this.rivalPan.connect(output)
    }
  }

  private createNoiseBuffer(context: AudioContext): AudioBuffer {
    const noiseBuffer = context.createBuffer(
      1,
      context.sampleRate * 2,
      context.sampleRate,
    )
    const noise = noiseBuffer.getChannelData(0)
    // Shared by contact and one-shot effects.
    let noiseSeed = 0x4d_52_41_43
    for (let index = 0; index < noise.length; index += 1) {
      noiseSeed = (Math.imul(noiseSeed, 1_664_525) + 1_013_904_223) >>> 0
      noise[index] = (noiseSeed / 0x1_00_00_00_00) * 2 - 1
    }
    return noiseBuffer
  }

  private startRoadAndSlip(context: AudioContext, output: GainNode, noiseBuffer: AudioBuffer): void {
    this.road = context.createBufferSource()
    this.road.buffer = noiseBuffer
    this.road.loop = true
    this.roadFilter = context.createBiquadFilter()
    this.roadFilter.type = 'bandpass'
    this.roadFilter.Q.value = 0.8
    this.roadGain = context.createGain()
    this.roadGain.gain.value = 0
    this.road
      .connect(this.roadFilter)
      .connect(this.roadGain)
      .connect(output)
    this.road.start()

    this.slip = context.createBufferSource()
    this.slip.buffer = noiseBuffer
    this.slip.loop = true
    this.slipFilter = context.createBiquadFilter()
    this.slipFilter.type = 'bandpass'
    this.slipFilter.Q.value = 1.4
    this.slipGain = context.createGain()
    this.slipGain.gain.value = 0
    this.slip.connect(this.slipFilter).connect(this.slipGain).connect(output)
    this.slip.start()
  }

  play(
    frequency: number,
    duration: number,
    volume: number,
    type: OscillatorType,
    delaySeconds = 0,
  ): void {
    const context = this.context
    const output = this.output
    if (!context || !output) return
    const startsAt = context.currentTime + Math.max(0, delaySeconds)
    scheduleTone(context, output, { frequency, duration, type }, volume, startsAt)
  }

  playSpatialHorn(direction: HornDirection, volume: number): void {
    const context = this.context
    const output = this.output
    if (!context || !output) return
    const stop = startSpatialHorn(context, output, direction, volume, release => this.activeHorns.delete(release))
    this.activeHorns.add(stop)
  }

  private stopSpatialHorns(): void {
    for (const stop of this.activeHorns) stop()
  }

  playBoostIgnition(): void {
    if (this.layers?.ignition()) return
    const context = this.context
    const output = this.output
    const buffer = this.road?.buffer
    if (!context || !output || !buffer) return
    const now = context.currentTime
    const surge = context.createBufferSource()
    const filter = context.createBiquadFilter()
    const gain = context.createGain()
    const pitch = CAR_MIX[this.activeCar].roadTone
    surge.buffer = buffer
    filter.type = 'bandpass'
    filter.Q.value = 1.2
    filter.frequency.setValueAtTime(460 * pitch, now)
    filter.frequency.exponentialRampToValueAtTime(2_100 * pitch, now + 0.16)
    gain.gain.setValueAtTime(0.045, now)
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.24)
    surge.connect(filter).connect(gain).connect(output)
    surge.start(now)
    surge.stop(now + 0.24)
    this.play(340 * pitch, 0.11, 0.04, 'triangle', 0.025)
  }

  playJumpTakeoff(strength: number): void {
    const context = this.context
    const output = this.output
    const buffer = this.road?.buffer
    if (!context || !output || !buffer) return
    const now = context.currentTime
    const force = Math.max(0, Math.min(1, strength))
    const release = context.createBufferSource()
    const filter = context.createBiquadFilter()
    const gain = context.createGain()
    release.buffer = buffer
    filter.type = 'bandpass'
    filter.Q.value = 0.9
    filter.frequency.setValueAtTime(240, now)
    filter.frequency.exponentialRampToValueAtTime(1300, now + 0.10)
    gain.gain.setValueAtTime(0.025 + force * 0.065, now)
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16)
    release.connect(filter).connect(gain).connect(output)
    release.start(now, 0, 0.16)
  }

  playDriftChainWarning(): void {
    const context = this.context
    const output = this.output
    const buffer = this.road?.buffer
    if (!context || !output || !buffer) return
    const now = context.currentTime
    const noise = context.createBufferSource()
    noise.buffer = buffer
    const filter = context.createBiquadFilter()
    filter.type = 'bandpass'
    filter.frequency.value = CHAIN_WARNING.pitch
    filter.Q.value = CHAIN_WARNING.resonance
    const gain = context.createGain()
    gain.gain.setValueAtTime(CHAIN_WARNING.gain, now)
    gain.gain.exponentialRampToValueAtTime(CHAIN_WARNING.endGain, now + CHAIN_WARNING.seconds)
    noise.connect(filter).connect(gain).connect(output)
    noise.start(now, 0, CHAIN_WARNING.seconds)
  }

  playLanding(strength: number, jump?: true): void {
    const context = this.context
    const output = this.output
    const buffer = this.road?.buffer
    if (!context || !output || !buffer) return
    const force = Math.min(1, Math.max(0, strength))
    const jumpLoad = jump ? force : 0
    const now = context.currentTime
    const end = now + 0.16 + jumpLoad * JUMP_LANDING.decaySeconds
    const body = context.createOscillator()
    const bodyGain = context.createGain()
    body.type = 'triangle'
    const { suspensionPitch, suspensionWeight } = CAR_MIX[this.activeCar]
    body.frequency.setValueAtTime((138 + 40 * force) * suspensionPitch, now)
    body.frequency.exponentialRampToValueAtTime(67 * suspensionPitch, now + 0.08)
    bodyGain.gain.setValueAtTime(0.001, now)
    const compression = 0.05 + 0.20 * force + jumpLoad * JUMP_LANDING.compressionGain
    bodyGain.gain.linearRampToValueAtTime(compression * suspensionWeight, now + 0.006)
    bodyGain.gain.exponentialRampToValueAtTime(0.001, end)
    body.connect(bodyGain).connect(output)
    body.start(now)
    body.stop(end)

    const tire = context.createBufferSource()
    tire.buffer = buffer
    const filter = context.createBiquadFilter()
    filter.type = 'bandpass'
    filter.frequency.value = 680 - jumpLoad * JUMP_LANDING.tirePitchDrop
    filter.Q.value = 0.8
    const tireGain = context.createGain()
    tireGain.gain.setValueAtTime(0.04 + 0.24 * force, now)
    tireGain.gain.exponentialRampToValueAtTime(0.001, now + 0.07)
    tire.connect(filter).connect(tireGain).connect(output)
    tire.start(now, 0, 0.075)
  }

  playConeHit(strength: number): void {
    const context = this.context
    const output = this.output
    const buffer = this.road?.buffer
    if (!context || !output || !buffer) return
    const force = Math.max(0, Math.min(1, strength))
    const now = context.currentTime
    const duration = CONE_CLACK.seconds + force * CONE_CLACK.durationRange
    const clack = context.createBufferSource()
    const shell = context.createBiquadFilter()
    const gain = context.createGain()
    clack.buffer = buffer
    shell.type = 'bandpass'
    shell.frequency.setValueAtTime(CONE_CLACK.frequency + force * CONE_CLACK.pitchRange, now)
    shell.Q.value = CONE_CLACK.resonance
    gain.gain.setValueAtTime(CONE_CLACK.gain + force * CONE_CLACK.gainRange, now)
    gain.gain.exponentialRampToValueAtTime(CONE_CLACK.endGain, now + duration)
    clack.connect(shell).connect(gain).connect(output)
    clack.start(now, 0, duration)
  }

  setEngine(
    car: CarId,
    speedRatio: number,
    throttle: number,
    cornering: number,
  ): void {
    if (!this.racePrepared) {
      this.prepareRace()
      this.racePrepared = true
    }
    this.activeCar = car
    if (this.engine?.car !== car) {
      this.engine?.stop()
      this.engine = this.startEngine(car, this.output)
    }
    if (this.engine?.update({ speedRatio, throttle, cornering, boosting: this.boosting })) {
      this.samples?.play('upshift', { rate: SHIFT_RATE[car] })
    }
  }

  private startEngine(car: CarId, destination: AudioNode | undefined): EngineLoop | undefined {
    const buffer = this.samples?.engineBuffer(car)
    if (!this.context || !destination || !buffer) return undefined
    return new EngineLoop(car, this.context, destination, buffer)
  }

  setSurface(surface: SurfaceId | 'grass', speedRatio: number): void {
    const context = this.context
    if (!context || !this.roadFilter || !this.roadGain) return
    if (this.layers?.surface(surface, speedRatio)) {
      if (!this.sampledRoad) this.fadeOut(this.roadGain, context.currentTime)
      this.sampledRoad = true
      return
    }
    this.sampledRoad = false
    const frequencies = { street: 820, dirt: 260, grass: 170, ice: 1_450 }
    const volumes = { street: 0.005, dirt: 0.012, grass: 0.014, ice: 0.004 }
    const mix = CAR_MIX[this.activeCar]
    this.roadFilter.frequency.setTargetAtTime(
      frequencies[surface] * mix.roadTone,
      context.currentTime,
      0.06,
    )
    this.roadGain.gain.setTargetAtTime(
      Math.max(0, Math.min(1, speedRatio)) * volumes[surface] * mix.roadGain,
      context.currentTime,
      0.08,
    )
  }

  setSlip(strength: number, speedRatio = 1, surface: SurfaceId | 'grass' = 'street'): void {
    const context = this.context
    if (!context || !this.slipGain || !this.slipFilter) return
    if (this.layers?.slip(strength, speedRatio, surface)) {
      if (!this.sampledSlip) this.fadeOut(this.slipGain, context.currentTime)
      this.sampledSlip = true
      return
    }
    this.sampledSlip = false
    const amount = Math.max(0, Math.min(1, strength))
    const speed = Math.max(0, Math.min(1, speedRatio))
    const frequency = { street: 1800, dirt: 850, grass: 600, ice: 2400 }[surface]
    const { slipTone, slipGain } = CAR_MIX[this.activeCar]
    this.slipFilter.frequency.setTargetAtTime((frequency + speed * 500) * slipTone, context.currentTime, 0.08)
    if (amount * speed > 0) this.slipGain.gain.cancelScheduledValues(context.currentTime)
    this.slipGain.gain.setTargetAtTime(amount * speed * 0.035 * slipGain, context.currentTime, amount ? 0.06 : 0.09)
    if (amount * speed === 0) this.slipGain.gain.setValueAtTime(0, context.currentTime + 0.9)
  }

  private selectRival(car: CarId, now: number): EngineLoop | undefined {
    if (this.rival?.car === car) return this.rival
    // Don't churn sources when two opponents trade nearest position each tick.
    if (this.rival && now - this.rivalSince < RIVAL.switchSeconds) return undefined
    this.rival?.stop()
    this.rival = this.startEngine(car, this.rivalPan ?? this.output)
    this.rivalSince = now
    return this.rival
  }

  setRival(proximity: number, pan: number, speedRatio: number, car: CarId | undefined): void {
    const context = this.context
    if (!context) return
    const near = Math.max(0, Math.min(1, proximity))
    if (!car || near === 0) {
      this.rival?.stop()
      this.rival = undefined
      return
    }
    const rival = this.selectRival(car, context.currentTime)
    if (!rival) return
    rival.update({ speedRatio, throttle: 1, cornering: 0, boosting: false }, near * near * RIVAL.gain)
    this.rivalPan?.pan.setTargetAtTime(Math.max(-1, Math.min(1, pan)), context.currentTime, RIVAL.panSeconds)
  }

  silenceContinuous(): void {
    const context = this.context
    if (!context) return
    this.stopSpatialHorns()
    this.layers?.reset()
    this.samples?.silence()
    this.music?.clearDuck()
    this.boosting = false
    this.stopEngines()
    this.fadeOut(this.roadGain, context.currentTime)
    this.fadeOut(this.slipGain, context.currentTime)
  }

  private stopEngines(): void {
    this.engine?.stop()
    this.rival?.stop()
    this.engine = undefined
    this.rival = undefined
    this.racePrepared = false
    this.activeCar = 'blue'
  }

  destroy(): void {
    this.stopSpatialHorns()
    this.samples?.destroy()
    this.samples = undefined
    this.layers = undefined
    this.stopEngines()
    this.road?.stop()
    this.slip?.stop()
    this.rivalPan?.disconnect()
    this.output?.disconnect()
    if (this.ownsContext) void this.context?.close()
    this.context = undefined
    this.output = undefined
    this.road = undefined
    this.roadFilter = undefined
    this.roadGain = undefined
    this.slip = undefined
    this.slipFilter = undefined
    this.slipGain = undefined
    this.rivalPan = undefined
  }

  private fadeOut(gain: GainNode | undefined, now: number): void {
    if (!gain) return
    gain.gain.cancelScheduledValues(now)
    gain.gain.setTargetAtTime(0, now, 0.025)
  }
}

function playPositionChange(sink: ToneSink, event: Extract<FeedbackEvent, { type: 'position-change' }>): void {
  if (event.direction === 'gain') {
    sink.play(660, 0.13, 0.035, 'triangle')
    sink.play(event.place === 1 ? 1109 : 880, 0.24, 0.058, 'triangle', 0.11)
  } else {
    sink.play(440, 0.18, 0.035, 'triangle')
    sink.play(330, 0.22, 0.03, 'triangle', 0.09)
  }
}

function playFinish(sink: ToneSink, event: Extract<FeedbackEvent, { type: 'finish' }>): void {
  if (event.place === 1 && event.newRecord && sink.playRecord?.()) return
  if (event.place === 1) {
    // Rising victory fanfare: short, layered notes scheduled on the audio clock.
    sink.play(659, 0.22, 0.05, 'triangle')
    sink.play(880, 0.28, 0.065, 'triangle', 0.14)
    sink.play(event.newRecord ? 1319 : 1175, 0.43, 0.085, 'triangle', 0.32)
  } else {
    sink.play(event.newRecord ? 1040 : 440, 0.3, 0.06, 'triangle')
  }
}

function playCountdown(sink: ToneSink, cue: Extract<FeedbackEvent, { type: 'countdown' }>['cue']): void {
  sink.prepareRace?.()
  const go = cue === 'go'
  sink.play(go ? 880 : 660, go ? 0.22 : 0.14, 0.105, 'sine')
}

function playBoost(sink: ToneSink): void {
  if (sink.playBoostIgnition) sink.playBoostIgnition()
  else {
    sink.play(180, 0.09, 0.055, 'sawtooth')
    sink.play(420, 0.13, 0.045, 'triangle', 0.035)
  }
}

const UI_TONE: Readonly<Record<string, number>> = { danger: 210, confirm: 620 }

function playMenu(sink: ToneSink, event: Extract<FeedbackEvent, { type: 'ui' }>): void {
  if (event.signal?.aborted) return
  if (event.emphasis !== 'danger' && sink.playMenu?.(event.sound ?? 'switch', event.emphasis === 'confirm', event.signal)) return
  sink.play(UI_TONE[event.emphasis] ?? 420, 0.06, 0.025, 'sine')
}

const TAKEOFF_TONE = { pitch: 180, seconds: .09, gain: .025, range: .035 }
const CURB_TONE = { pitch: 120, seconds: .025, gain: .015 }

function playTakeoff(sink: ToneSink, strength: number): void {
  if (sink.playJumpTakeoff) sink.playJumpTakeoff(strength)
  else sink.play(TAKEOFF_TONE.pitch, TAKEOFF_TONE.seconds, TAKEOFF_TONE.gain + TAKEOFF_TONE.range * strength, 'triangle')
}

function playImpact(sink: ToneSink, event: Extract<FeedbackEvent, { type: 'landing' | 'cone-hit' }>): void {
  if (event.type === 'cone-hit') sink.playConeHit?.(event.strength)
  else if (event.jump) sink.playLanding(event.strength, event.jump)
  else sink.playLanding(event.strength)
}

function playHorn(sink: ToneSink, event: Extract<FeedbackEvent, { type: 'horn' }>): void {
  const gain = HORN.gain * Math.min(1, Math.max(0, event.volume))
  if (!(gain > 0)) return
  if (event.direction && sink.playSpatialHorn) {
    sink.playSpatialHorn(event.direction, gain)
    return
  }
  for (const { frequency, duration, type } of HORN.voices) sink.play(frequency, duration, gain, type)
}

function playOneShot(
  sink: ToneSink,
  event: Exclude<FeedbackEvent, { type: 'engine' | 'surface' | 'tire-slip' | 'rival' }>,
): void {
  switch (event.type) {
    case 'countdown': playCountdown(sink, event.cue); break
    case 'jump-takeoff': playTakeoff(sink, event.strength); break
    case 'cone-hit':
    case 'landing': playImpact(sink, event); break
    case 'position-change': playPositionChange(sink, event); break
    case 'finish': playFinish(sink, event); break
    case 'ui': playMenu(sink, event); break
    case 'curb': sink.play(CURB_TONE.pitch, CURB_TONE.seconds, CURB_TONE.gain, 'square'); break
    case 'boost-ignition': playBoost(sink); break
    case 'drift-chain-warning': sink.playDriftChainWarning?.(); break
  }
}

export class WebAudioAdapter implements FeedbackPort {
  private sink: ToneSink | undefined
  private unlocked = false

  constructor(
    private readonly createSink: () => ToneSink,
    private enabled: boolean,
  ) {}

  unlock(): void {
    if (this.unlocked) return
    this.unlocked = true
    this.sink = this.createSink()
    this.sink.unlock()
  }

  setEnabled(enabled: boolean): void {
    if (this.enabled && !enabled) this.silenceContinuous()
    this.enabled = enabled
  }

  handle(event: FeedbackEvent): void {
    if (!this.enabled || !this.unlocked || !this.sink || this.sink.muted) return
    switch (event.type) {
      case 'horn': playHorn(this.sink, event); break
      case 'engine':
        this.sink.setBoost?.(event.boost)
        this.sink.setEngine(event.car, event.speedRatio, event.throttle, event.cornering)
        break
      case 'surface': this.sink.setSurface(event.surface, event.speedRatio); break
      case 'tire-slip': this.sink.setSlip(event.strength, event.speedRatio, event.surface); break
      case 'rival': this.sink.setRival?.(event.proximity, event.pan, event.speedRatio, event.car); break
      default: playOneShot(this.sink, event)
    }
  }

  silenceContinuous(): void {
    this.sink?.silenceContinuous()
  }

  destroy(): void {
    this.sink?.destroy()
    this.sink = undefined
    this.unlocked = false
  }
}
