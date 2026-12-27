import { EngineVoice, type EngineInput } from '@/domain/audio/engineVoice'
import type { CarId } from '@/domain/model'

const SMOOTH = { pitch: .041, gain: .028, filter: .047, release: .012, tail: .065 }

/** A single continuously pitched exhaust loop. Replace only when the audible car changes. */
export class EngineLoop {
  private readonly voice: EngineVoice
  private readonly source: AudioBufferSourceNode
  private readonly gain: GainNode
  private readonly filter: BiquadFilterNode
  private started = false

  constructor(
    readonly car: CarId,
    private readonly context: AudioContext,
    destination: AudioNode,
    buffer: AudioBuffer,
  ) {
    this.voice = new EngineVoice(car)
    this.source = context.createBufferSource()
    this.source.buffer = buffer
    this.source.loop = true
    this.filter = context.createBiquadFilter()
    this.filter.type = 'lowpass'
    this.filter.Q.value = -3
    this.gain = context.createGain()
    this.gain.gain.value = 0
    this.source.connect(this.filter).connect(this.gain).connect(destination)
    this.source.onended = () => {
      this.source.disconnect()
      this.filter.disconnect()
      this.gain.disconnect()
    }
  }

  update(input: EngineInput, volume = 1): boolean {
    const now = this.context.currentTime
    const mix = this.voice.update(input, now)
    if (!this.started) {
      this.source.playbackRate.value = mix.rate
      this.filter.frequency.value = mix.cutoff
      this.source.start(now)
      this.started = true
    } else {
      this.source.playbackRate.setTargetAtTime(mix.rate, now, SMOOTH.pitch)
      this.filter.frequency.setTargetAtTime(mix.cutoff, now, SMOOTH.filter)
    }
    this.gain.gain.setTargetAtTime(mix.gain * volume, now, SMOOTH.gain)
    return mix.accent
  }

  stop(): void {
    const now = this.context.currentTime
    this.gain.gain.setTargetAtTime(0, now, SMOOTH.release)
    this.source.stop(now + SMOOTH.tail)
  }
}
