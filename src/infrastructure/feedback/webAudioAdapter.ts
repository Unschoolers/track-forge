import type {
  FeedbackEvent,
  FeedbackPort,
  UiSound,
} from '@/application/ports/feedback'
import type { CarId, SurfaceId } from '@/domain/model'
import type { DriftBoostSnapshot } from '@/domain/race/driftBoost'
import { RaceSoundLayers } from './raceSoundLayers'
import { SoundSamples } from './soundSamples'
import { calculateGearboxTone, type GearboxTone } from '@/domain/audio/gearbox'
import { calculateEngineVoice } from '@/domain/audio/engineVoice'

const CAR_MIX = {
  blue: { suspensionPitch: 1, suspensionWeight: 1, roadTone: 1.08, roadGain: 0.86, slipTone: 1.12, slipGain: 0.72 },
  red: { suspensionPitch: 1.1, suspensionWeight: 0.9, roadTone: 1.12, roadGain: 0.9, slipTone: 1.28, slipGain: 0.82 },
  green: { suspensionPitch: 0.92, suspensionWeight: 1.05, roadTone: 0.84, roadGain: 1.12, slipTone: 0.72, slipGain: 1.28 },
  yellow: { suspensionPitch: 0.68, suspensionWeight: 1.35, roadTone: 0.72, roadGain: 1.08, slipTone: 0.82, slipGain: 0.94 },
} as const

const SHIFT = { minimumThrottle: .4, interval: .19, engineGain: .65, hold: .065 }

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
  playLanding(strength: number): void
  playBoostIgnition?(): void
  playJumpTakeoff?(strength: number): void
  setEngine(
    car: CarId,
    speedRatio: number,
    throttle: number,
    cornering: number,
  ): void
  setSurface(surface: SurfaceId | 'grass', speedRatio: number): void
  setSlip(strength: number, speedRatio?: number, surface?: SurfaceId | 'grass'): void
  setRival?(proximity: number, pan: number, speedRatio: number): void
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
  private lastShift = -Infinity
  private boosting = false
  private foreground = true
  private output: GainNode | undefined
  private volume = 1
  private engine: OscillatorNode | undefined
  private enginePulse: OscillatorNode | undefined
  private enginePulseGain: GainNode | undefined
  private engineNoise: AudioBufferSourceNode | undefined
  private engineNoiseGain: GainNode | undefined
  private engineNoiseFilter: BiquadFilterNode | undefined
  private engineFilter: BiquadFilterNode | undefined
  private engineGain: GainNode | undefined
  private road: AudioBufferSourceNode | undefined
  private roadFilter: BiquadFilterNode | undefined
  private roadGain: GainNode | undefined
  private sampledRoad = false
  private sampledSlip = false
  private engineGear: number | undefined
  private activeCar: CarId = 'blue'
  private slip: AudioBufferSourceNode | undefined
  private slipFilter: BiquadFilterNode | undefined
  private slipGain: GainNode | undefined
  private rival: OscillatorNode | undefined
  private rivalGain: GainNode | undefined
  private rivalPan: StereoPannerNode | undefined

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
    this.startEngine(context, output, noiseBuffer)
    this.startRoadAndSlip(context, output, noiseBuffer)
    this.startRival(context, output)
  }

  private createNoiseBuffer(context: AudioContext): AudioBuffer {
    const noiseBuffer = context.createBuffer(
      1,
      context.sampleRate * 2,
      context.sampleRate,
    )
    const noise = noiseBuffer.getChannelData(0)
    // Deterministic noise avoids a different timbre on every unlock while
    // retaining the rough mechanical texture of an early-game engine synth.
    let noiseSeed = 0x4d_52_41_43
    for (let index = 0; index < noise.length; index += 1) {
      noiseSeed = (Math.imul(noiseSeed, 1_664_525) + 1_013_904_223) >>> 0
      noise[index] = (noiseSeed / 0x1_00_00_00_00) * 2 - 1
    }
    return noiseBuffer
  }

  private startEngine(context: AudioContext, output: GainNode, noiseBuffer: AudioBuffer): void {
    this.engine = context.createOscillator()
    this.enginePulse = context.createOscillator()
    const engineCoreGain = context.createGain()
    this.enginePulseGain = context.createGain()
    this.engineNoise = context.createBufferSource()
    this.engineNoiseFilter = context.createBiquadFilter()
    this.engineNoiseGain = context.createGain()
    const engineDrive = context.createWaveShaper()
    this.engineFilter = context.createBiquadFilter()
    this.engineGain = context.createGain()

    this.engine.type = 'sawtooth'
    this.enginePulse.type = 'square'
    engineCoreGain.gain.value = 0.62
    this.enginePulseGain.gain.value = 0
    this.engineNoise.buffer = noiseBuffer
    this.engineNoise.loop = true
    this.engineNoiseFilter.type = 'bandpass'
    this.engineNoiseFilter.Q.value = 0.72
    this.engineNoiseGain.gain.value = 0
    const saturationCurve = new Float32Array(257)
    const saturationAmount = 1.85
    const saturationLimit = Math.tanh(saturationAmount)
    for (let index = 0; index < saturationCurve.length; index += 1) {
      const input = (index / (saturationCurve.length - 1)) * 2 - 1
      saturationCurve[index] =
        Math.tanh(input * saturationAmount) / saturationLimit
    }
    engineDrive.curve = saturationCurve
    engineDrive.oversample = '2x'
    this.engineFilter.type = 'lowpass'
    this.engineFilter.Q.value = 0.65
    this.engineGain.gain.value = 0

    this.engine.connect(engineCoreGain).connect(engineDrive)
    this.enginePulse.connect(this.enginePulseGain).connect(engineDrive)
    this.engineNoise
      .connect(this.engineNoiseFilter)
      .connect(this.engineNoiseGain)
      .connect(engineDrive)
    engineDrive
      .connect(this.engineFilter)
      .connect(this.engineGain)
      .connect(output)
    this.engine.start()
    this.enginePulse.start()
    this.engineNoise.start()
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

  private startRival(context: AudioContext, output: GainNode): void {
    this.rival = context.createOscillator()
    this.rival.type = 'sawtooth'
    this.rivalGain = context.createGain()
    this.rivalGain.gain.value = 0
    if (typeof context.createStereoPanner === 'function') {
      this.rivalPan = context.createStereoPanner()
      this.rival.connect(this.rivalGain).connect(this.rivalPan).connect(output)
    } else {
      this.rival.connect(this.rivalGain).connect(output)
    }
    this.rival.start()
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
    const oscillator = context.createOscillator()
    const gain = context.createGain()
    oscillator.frequency.value = frequency
    oscillator.type = type
    const startsAt = context.currentTime + Math.max(0, delaySeconds)
    gain.gain.setValueAtTime(volume, startsAt)
    gain.gain.exponentialRampToValueAtTime(0.0001, startsAt + duration)
    oscillator.connect(gain).connect(output)
    oscillator.start(startsAt)
    oscillator.stop(startsAt + duration)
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

  playLanding(strength: number): void {
    const context = this.context
    const output = this.output
    const buffer = this.road?.buffer
    if (!context || !output || !buffer) return
    const force = Math.min(1, Math.max(0, strength))
    const now = context.currentTime
    const end = now + 0.16
    const body = context.createOscillator()
    const bodyGain = context.createGain()
    body.type = 'triangle'
    const { suspensionPitch, suspensionWeight } = CAR_MIX[this.activeCar]
    body.frequency.setValueAtTime((138 + 40 * force) * suspensionPitch, now)
    body.frequency.exponentialRampToValueAtTime(67 * suspensionPitch, now + 0.08)
    bodyGain.gain.setValueAtTime(0.001, now)
    bodyGain.gain.linearRampToValueAtTime((0.05 + 0.20 * force) * suspensionWeight, now + 0.006)
    bodyGain.gain.exponentialRampToValueAtTime(0.001, end)
    body.connect(bodyGain).connect(output)
    body.start(now)
    body.stop(end)

    const tire = context.createBufferSource()
    tire.buffer = buffer
    const filter = context.createBiquadFilter()
    filter.type = 'bandpass'
    filter.frequency.value = 680
    filter.Q.value = 0.8
    const tireGain = context.createGain()
    tireGain.gain.setValueAtTime(0.04 + 0.24 * force, now)
    tireGain.gain.exponentialRampToValueAtTime(0.001, now + 0.07)
    tire.connect(filter).connect(tireGain).connect(output)
    tire.start(now, 0, 0.075)
  }

  setEngine(
    car: CarId,
    speedRatio: number,
    throttle: number,
    cornering: number,
  ): void {
    const context = this.context
    if (
      !context ||
      !this.engine ||
      !this.enginePulse ||
      !this.enginePulseGain ||
      !this.engineNoiseGain ||
      !this.engineNoiseFilter ||
      !this.engineFilter ||
      !this.engineGain
    ) return
    if (this.engineGear === undefined) this.prepareRace()
    this.activeCar = car
    const tone = calculateGearboxTone(
      car,
      speedRatio,
      throttle,
      this.engineGear,
      cornering,
    )
    const voice = calculateEngineVoice({ ...tone, car })
    this.engineGear = tone.gear
    this.engine.frequency.setTargetAtTime(
      voice.coreFrequency,
      context.currentTime,
      tone.shift === 'none' ? 0.035 : 0.018,
    )
    this.enginePulse.frequency.setTargetAtTime(
      voice.pulseFrequency,
      context.currentTime,
      tone.shift === 'none' ? 0.04 : 0.02,
    )
    this.enginePulseGain.gain.setTargetAtTime(
      voice.pulseGain,
      context.currentTime,
      0.055,
    )
    this.engineNoiseGain.gain.setTargetAtTime(
      voice.noiseGain,
      context.currentTime,
      0.07,
    )
    this.engineNoiseFilter.frequency.setTargetAtTime(
      voice.filterFrequency * 0.72,
      context.currentTime,
      0.06,
    )
    this.engineFilter.frequency.setTargetAtTime(
      voice.filterFrequency,
      context.currentTime,
      0.055,
    )
    this.engineGain.gain.setTargetAtTime(
      voice.outputGain * this.shiftGain(context.currentTime, tone.shift, throttle),
      context.currentTime,
      0.05,
    )
  }

  private shiftGain(now: number, shift: GearboxTone['shift'], throttle: number): number {
    if (shift === 'up' && !this.boosting && throttle >= SHIFT.minimumThrottle &&
      now - this.lastShift >= SHIFT.interval && this.samples?.play('upshift')) this.lastShift = now
    return now - this.lastShift < SHIFT.hold ? SHIFT.engineGain : 1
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

  setRival(proximity: number, pan: number, speedRatio: number): void {
    const context = this.context
    if (!context || !this.rival || !this.rivalGain) return
    const near = Math.max(0, Math.min(1, proximity))
    this.rival.frequency.setTargetAtTime(55 + Math.max(0, Math.min(1, speedRatio)) * 100, context.currentTime, 0.1)
    this.rivalGain.gain.setTargetAtTime(near * near * 0.018, context.currentTime, 0.1)
    this.rivalPan?.pan.setTargetAtTime(Math.max(-1, Math.min(1, pan)), context.currentTime, 0.1)
  }

  silenceContinuous(): void {
    const context = this.context
    if (!context) return
    this.layers?.reset()
    this.samples?.silence()
    this.music?.clearDuck()
    this.lastShift = -Infinity
    this.boosting = false
    this.fadeOut(this.engineGain, context.currentTime)
    this.fadeOut(this.roadGain, context.currentTime)
    this.fadeOut(this.slipGain, context.currentTime)
    this.fadeOut(this.rivalGain, context.currentTime)
    this.fadeOut(this.enginePulseGain, context.currentTime)
    this.fadeOut(this.engineNoiseGain, context.currentTime)
    this.engineGear = undefined
    this.activeCar = 'blue'
  }

  destroy(): void {
    this.samples?.destroy()
    this.samples = undefined
    this.layers = undefined
    this.engine?.stop()
    this.enginePulse?.stop()
    this.engineNoise?.stop()
    this.road?.stop()
    this.slip?.stop()
    this.rival?.stop()
    this.output?.disconnect()
    if (this.ownsContext) void this.context?.close()
    this.context = undefined
    this.output = undefined
    this.engine = undefined
    this.enginePulse = undefined
    this.enginePulseGain = undefined
    this.engineNoise = undefined
    this.engineNoiseGain = undefined
    this.engineNoiseFilter = undefined
    this.engineFilter = undefined
    this.engineGain = undefined
    this.engineGear = undefined
    this.road = undefined
    this.roadFilter = undefined
    this.roadGain = undefined
    this.slip = undefined
    this.slipFilter = undefined
    this.slipGain = undefined
    this.rival = undefined
    this.rivalGain = undefined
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
      case 'countdown': playCountdown(this.sink, event.cue); break
      case 'engine':
        this.sink.setBoost?.(event.boost)
        this.sink.setEngine(event.car, event.speedRatio, event.throttle, event.cornering)
        break
      case 'surface': this.sink.setSurface(event.surface, event.speedRatio); break
      case 'tire-slip': this.sink.setSlip(event.strength, event.speedRatio, event.surface); break
      case 'rival': this.sink.setRival?.(event.proximity, event.pan, event.speedRatio); break
      case 'jump-takeoff':
        if (this.sink.playJumpTakeoff) this.sink.playJumpTakeoff(event.strength)
        else this.sink.play(180, 0.09, 0.025 + 0.035 * event.strength, 'triangle')
        break
      case 'landing': this.sink.playLanding(event.strength); break
      case 'position-change': playPositionChange(this.sink, event); break
      case 'finish': playFinish(this.sink, event); break
      case 'ui': playMenu(this.sink, event); break
      case 'curb': this.sink.play(120, 0.025, 0.015, 'square'); break
      case 'boost-ignition': playBoost(this.sink); break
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
