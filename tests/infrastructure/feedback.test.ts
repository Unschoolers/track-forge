import { describe, expect, it, vi } from 'vitest'
import { BrowserToneSink, WebAudioAdapter, type ToneSink } from '@/infrastructure/feedback/webAudioAdapter'
import { HapticsAdapter } from '@/infrastructure/feedback/hapticsAdapter'

function hornAudio() {
  const sink = {
    muted: false, unlock: vi.fn(), play: vi.fn(), playLanding: vi.fn(), setEngine: vi.fn(),
    setSurface: vi.fn(), setSlip: vi.fn(), silenceContinuous: vi.fn(), destroy: vi.fn(),
  }
  return { sink, audio: new WebAudioAdapter(() => sink, true) }
}

function spatialHornAudio() {
  const node = () => ({ connect: vi.fn((destination: unknown) => destination), disconnect: vi.fn() })
  const gainNode = () => ({ ...node(), gain: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() } })
  const oscillatorNode = () => {
    const handler: { onended: (() => void) | null } = { onended: null }
    return { ...node(), ...handler, frequency: { value: 0 }, type: '', start: vi.fn(), stop: vi.fn() }
  }
  const filter = { ...node(), type: '', frequency: { value: 0 } }
  const balance = { ...node(), pan: { value: 0 } }
  const panner = {
    ...node(), panningModel: 'equalpower', rolloffFactor: 1,
    positionX: { value: 0 }, positionZ: { value: 0 },
  }
  const oscillators = [oscillatorNode(), oscillatorNode()] as const
  const gains = [gainNode(), gainNode()] as const
  const context = {
    currentTime: 2,
    createPanner: vi.fn(() => panner),
    createStereoPanner: vi.fn(() => balance),
    createBiquadFilter: vi.fn(() => filter),
    createOscillator: vi.fn().mockReturnValueOnce(oscillators[0]).mockReturnValueOnce(oscillators[1]),
    createGain: vi.fn().mockReturnValueOnce(gains[0]).mockReturnValueOnce(gains[1]),
  }
  const output = gainNode()
  const sink = new BrowserToneSink()
  Object.assign(sink, { context, output })
  return { sink, audio: new WebAudioAdapter(() => sink, true), context, panner, balance, filter, output, oscillators, gains }
}

const FRONT_HORN = { type: 'horn', volume: .5, direction: { right: 0, forward: 1 } } as const

describe('spatial horn', () => {
  it.each([
    ['left', { right: -1, forward: 0 }, -1, 0, 9_000],
    ['right', { right: 1, forward: 0 }, 1, 0, 9_000],
    ['front', { right: 0, forward: 1 }, 0, -1, 9_000],
    ['rear', { right: 0, forward: -1 }, 0, 1, 650],
  ] as const)('keeps the %s horn audible in stereo while its second voice uses HRTF', (_name, direction, x, z, cutoff) => {
    const { audio, context, panner, balance, filter, output, oscillators, gains } = spatialHornAudio()
    audio.unlock()
    audio.handle({ ...FRONT_HORN, direction })

    expect(context.createPanner).toHaveBeenCalledOnce()
    expect(panner.panningModel).toBe('HRTF')
    expect(panner.positionX.value).toBe(x)
    expect(panner.positionZ.value).toBeCloseTo(z)
    expect(panner.rolloffFactor).toBe(0)
    expect(panner.connect).toHaveBeenCalledExactlyOnceWith(output)
    expect(balance.pan.value).toBeCloseTo(x * .8)
    expect(balance.connect).toHaveBeenCalledExactlyOnceWith(output)
    expect(filter.type).toBe('lowpass')
    expect(filter.frequency.value).toBeCloseTo(cutoff)
    expect(filter.connect).toHaveBeenCalledExactlyOnceWith(balance)
    expect(oscillators.map(({ frequency, type }) => [frequency.value, type])).toEqual([[405, 'sawtooth'], [510, 'triangle']])
    for (const [index, oscillator] of oscillators.entries()) {
      expect(oscillator.connect).toHaveBeenCalledExactlyOnceWith(gains[index])
      expect(oscillator.start).toHaveBeenCalledExactlyOnceWith(2)
      expect(oscillator.stop).toHaveBeenCalledExactlyOnceWith(2.23)
    }
    expect(gains[0].connect).toHaveBeenCalledExactlyOnceWith(filter)
    expect(gains[1].connect).toHaveBeenCalledExactlyOnceWith(panner)
    for (const gain of gains) {
      expect(gain.gain.setValueAtTime.mock.calls).toEqual([[.021, 2], [.021, 2.13]])
      expect(gain.gain.exponentialRampToValueAtTime).toHaveBeenCalledExactlyOnceWith(.0001, 2.23)
    }
  })

  it('keeps positional horns silent until unlocked and while muted, disabled or at zero event volume', () => {
    const { audio, sink, context } = spatialHornAudio()
    audio.handle(FRONT_HORN)
    audio.unlock()
    audio.handle({ ...FRONT_HORN, volume: 0 })
    sink.setForeground(false)
    audio.handle(FRONT_HORN)
    sink.setForeground(true)
    sink.setVolume(0)
    audio.handle(FRONT_HORN)
    sink.setVolume(1)
    audio.setEnabled(false)
    audio.handle(FRONT_HORN)
    expect(context.createPanner).not.toHaveBeenCalled()
    expect(context.createOscillator).not.toHaveBeenCalled()
  })

  it('releases both voices and their shared positional path after the horn ends', () => {
    const { audio, panner, balance, filter, oscillators, gains } = spatialHornAudio()
    audio.unlock()
    audio.handle(FRONT_HORN)
    oscillators[0].onended?.()
    expect(panner.disconnect).not.toHaveBeenCalled()
    oscillators[1].onended?.()
    audio.destroy()
    for (const node of [...oscillators, ...gains, filter, panner, balance]) expect(node.disconnect).toHaveBeenCalledOnce()
    for (const oscillator of oscillators) expect(oscillator.stop).toHaveBeenCalledOnce()
  })

  it.each(['disable', 'mute', 'destroy'] as const)('releases an active positional horn on %s', action => {
    const { audio, sink, panner, balance, filter, oscillators, gains } = spatialHornAudio()
    audio.unlock()
    audio.handle(FRONT_HORN)
    if (action === 'disable') audio.setEnabled(false)
    else if (action === 'mute') sink.setVolume(0)
    else audio.destroy()
    for (const oscillator of oscillators) {
      expect(oscillator.stop).toHaveBeenCalledTimes(2)
      expect(oscillator.onended).toBeNull()
    }
    for (const node of [...oscillators, ...gains, filter, panner, balance]) expect(node.disconnect).toHaveBeenCalledOnce()
  })
})

describe('feedback adapters', () => {
  it('sounds both horn tones at the distance-scaled volume and stops on teardown', () => {
    const { audio, sink } = hornAudio()
    audio.unlock()
    audio.handle({ type: 'horn', volume: .5 })
    expect(sink.play.mock.calls).toEqual([[405, .23, .021, 'sawtooth'], [510, .23, .021, 'triangle']])
    audio.destroy()
    audio.handle({ type: 'horn', volume: 1 })
    expect(sink.destroy).toHaveBeenCalledOnce()
    expect(sink.play).toHaveBeenCalledTimes(2)
  })

  it('keeps the horn silent when locked, muted, disabled or at zero volume', () => {
    const { audio, sink } = hornAudio()
    audio.handle({ type: 'horn', volume: 1 })
    audio.unlock()
    audio.handle({ type: 'horn', volume: 0 })
    sink.muted = true
    audio.handle({ type: 'horn', volume: 1 })
    sink.muted = false
    audio.setEnabled(false)
    audio.handle({ type: 'horn', volume: 1 })
    expect(sink.play).not.toHaveBeenCalled()
  })

  it('plays gentle countdown tones through the enabled audio channel', () => {
    const sink: ToneSink = {
      unlock: vi.fn(), play: vi.fn(), playLanding: vi.fn(), setEngine: vi.fn(), setSurface: vi.fn(),
      setSlip: vi.fn(), silenceContinuous: vi.fn(), destroy: vi.fn(),
    }
    const audio = new WebAudioAdapter(() => sink, true)
    audio.unlock()
    audio.handle({ type: 'countdown', cue: 3 })
    audio.handle({ type: 'countdown', cue: 'go' })
    expect(sink.play).toHaveBeenNthCalledWith(1, 660, 0.14, 0.105, 'sine')
    expect(sink.play).toHaveBeenNthCalledWith(2, 880, 0.22, 0.105, 'sine')
    audio.setEnabled(false)
    audio.handle({ type: 'countdown', cue: 2 })
    expect(sink.play).toHaveBeenCalledTimes(2)
  })

  it('plays a short boost ignition cue only when audio is enabled', () => {
    const sink: ToneSink = {
      unlock: vi.fn(), play: vi.fn(), playLanding: vi.fn(), setEngine: vi.fn(), setSurface: vi.fn(),
      setSlip: vi.fn(), silenceContinuous: vi.fn(), destroy: vi.fn(),
    }
    const audio = new WebAudioAdapter(() => sink, true)
    audio.unlock()
    audio.handle({ type: 'boost-ignition' })
    expect(sink.play).toHaveBeenCalledTimes(2)
    audio.setEnabled(false)
    audio.handle({ type: 'boost-ignition' })
    expect(sink.play).toHaveBeenCalledTimes(2)
  })

  it('routes cone clacks through the enabled audio channel', () => {
    const sink: ToneSink = {
      unlock: vi.fn(), play: vi.fn(), playLanding: vi.fn(), playConeHit: vi.fn(), setEngine: vi.fn(), setSurface: vi.fn(),
      setSlip: vi.fn(), silenceContinuous: vi.fn(), destroy: vi.fn(),
    }
    const audio = new WebAudioAdapter(() => sink, true)
    audio.handle({ type: 'cone-hit', strength: 0.8 })
    expect(sink.playConeHit).not.toHaveBeenCalled()
    audio.unlock()
    audio.handle({ type: 'cone-hit', strength: 0.8 })
    expect(sink.playConeHit).toHaveBeenCalledOnce()
    expect(sink.playConeHit).toHaveBeenCalledWith(0.8)
    audio.setEnabled(false)
    audio.handle({ type: 'cone-hit', strength: 1 })
    expect(sink.playConeHit).toHaveBeenCalledTimes(1)
  })

  it('uses a brief strength-scaled pulse for cone contact', () => {
    const vibrate = vi.fn((_pattern: number | number[]) => true)
    const haptics = new HapticsAdapter(vibrate, true, () => 0)
    haptics.handle({ type: 'cone-hit', strength: 0 })
    haptics.handle({ type: 'cone-hit', strength: 1 })
    expect(vibrate.mock.calls).toEqual([[8], [14]])
  })

  it('uses one brief ignition vibration only when haptics are enabled', () => {
    const vibrate = vi.fn(() => true)
    const haptics = new HapticsAdapter(vibrate, true, () => 0)
    haptics.handle({ type: 'boost-ignition' })
    expect(vibrate).toHaveBeenCalledWith([18])
    haptics.setEnabled(false)
    haptics.handle({ type: 'boost-ignition' })
    expect(vibrate.mock.calls).toEqual([[[18]], [0]])
  })

  it('routes the jump release to its own sound only while enabled', () => {
    const sink: ToneSink = {
      unlock: vi.fn(), play: vi.fn(), playLanding: vi.fn(), playJumpTakeoff: vi.fn(),
      setEngine: vi.fn(), setSurface: vi.fn(), setSlip: vi.fn(), silenceContinuous: vi.fn(), destroy: vi.fn(),
    }
    const audio = new WebAudioAdapter(() => sink, true)
    audio.handle({ type: 'jump-takeoff', strength: 0.8 })
    expect(sink.playJumpTakeoff).not.toHaveBeenCalled()
    audio.unlock()
    audio.handle({ type: 'jump-takeoff', strength: 0.8 })
    expect(sink.playJumpTakeoff).toHaveBeenCalledExactlyOnceWith(0.8)
    audio.setEnabled(false)
    audio.handle({ type: 'jump-takeoff', strength: 0.8 })
    expect(sink.playJumpTakeoff).toHaveBeenCalledTimes(1)
  })

  it('routes the chain warning and jump compression through the effects channel', () => {
    const sink: ToneSink = {
      unlock: vi.fn(), play: vi.fn(), playLanding: vi.fn(), playDriftChainWarning: vi.fn(),
      setEngine: vi.fn(), setSurface: vi.fn(), setSlip: vi.fn(), silenceContinuous: vi.fn(), destroy: vi.fn(),
    }
    const audio = new WebAudioAdapter(() => sink, true)
    audio.unlock()
    audio.handle({ type: 'drift-qualified' })
    audio.handle({ type: 'drift-multiplier' })
    audio.handle({ type: 'drift-chain-warning' })
    audio.handle({ type: 'landing', strength: 0.7, jump: true })
    expect(sink.play).not.toHaveBeenCalled()
    expect(sink.playDriftChainWarning).toHaveBeenCalledOnce()
    expect(sink.playLanding).toHaveBeenCalledExactlyOnceWith(0.7, true)
    audio.setEnabled(false)
    audio.handle({ type: 'drift-chain-warning' })
    expect(sink.playDriftChainWarning).toHaveBeenCalledOnce()
  })

  it('stays locked until a gesture then maps continuous and one-shot audio', () => {
    const sink: ToneSink = {
      unlock: vi.fn(),
      play: vi.fn(),
      playLanding: vi.fn(),
      setEngine: vi.fn(),
      setSurface: vi.fn(),
      setSlip: vi.fn(),
      silenceContinuous: vi.fn(),
      destroy: vi.fn(),
    }
    const createSink = vi.fn(() => sink)
    const audio = new WebAudioAdapter(createSink, true)
    audio.handle({ type: 'countdown', cue: 'go' })
    expect(createSink).not.toHaveBeenCalled()
    expect(sink.play).not.toHaveBeenCalled()

    audio.unlock()
    audio.unlock()
    expect(createSink).toHaveBeenCalledOnce()
    expect(sink.unlock).toHaveBeenCalledOnce()
    audio.handle({
      type: 'engine',
      car: 'green',
      speedRatio: 0.7,
      throttle: 1,
      cornering: 0.6,
    })
    audio.handle({ type: 'surface', surface: 'dirt', speedRatio: 0.6 })
    audio.handle({ type: 'tire-slip', strength: 0.4 })
    audio.handle({ type: 'countdown', cue: 'go' })
    expect(sink.setEngine).toHaveBeenCalledWith('green', 0.7, 1, 0.6)
    expect(sink.setSurface).toHaveBeenCalledWith('dirt', 0.6)
    expect(sink.setSlip).toHaveBeenCalledWith(0.4, undefined, undefined)
    audio.handle({ type: 'landing', strength: 0.8 })
    expect(sink.playLanding).toHaveBeenCalledWith(0.8)
    expect(sink.play).toHaveBeenCalledWith(
      880,
      0.22,
      expect.any(Number),
      'sine',
    )
    audio.setEnabled(false)
    expect(sink.silenceContinuous).toHaveBeenCalledOnce()
    audio.handle({ type: 'finish', place: 1, newRecord: true })
    expect(sink.play).toHaveBeenCalledOnce()
    audio.silenceContinuous()
    expect(sink.silenceContinuous).toHaveBeenCalledTimes(2)
    audio.destroy()
    expect(sink.destroy).toHaveBeenCalledOnce()
  })

  it('rewards a lead and first-place finish with ascending audio and distinct haptics', () => {
    const sink: ToneSink = {
      unlock: vi.fn(), play: vi.fn(), playLanding: vi.fn(),
      setEngine: vi.fn(), setSurface: vi.fn(), setSlip: vi.fn(),
      silenceContinuous: vi.fn(), destroy: vi.fn(),
    }
    const audio = new WebAudioAdapter(() => sink, true)
    const vibrate = vi.fn(() => true)
    const haptics = new HapticsAdapter(vibrate, true, () => 0)
    audio.unlock()
    audio.handle({ type: 'position-change', direction: 'gain', place: 1 })
    haptics.handle({ type: 'position-change', direction: 'gain', place: 1 })
    expect(sink.play).toHaveBeenCalledWith(1109, 0.24, 0.058, 'triangle', 0.11)
    expect(vibrate).toHaveBeenCalledWith([18, 25, 40, 30, 48])
    vi.mocked(sink.play).mockClear()
    audio.handle({ type: 'finish', place: 1, newRecord: true })
    haptics.handle({ type: 'finish', place: 1, newRecord: true })
    expect(sink.play).toHaveBeenCalledTimes(3)
    expect(sink.play).toHaveBeenLastCalledWith(1319, 0.43, 0.085, 'triangle', 0.32)
    expect(vibrate).toHaveBeenLastCalledWith([35, 45, 45, 45, 95])

    vi.mocked(sink.play).mockClear()
    audio.handle({ type: 'position-change', direction: 'loss', place: 2 })
    haptics.handle({ type: 'position-change', direction: 'loss', place: 2 })
    expect(sink.play).toHaveBeenCalledWith(330, 0.22, 0.03, 'triangle', 0.09)
    expect(vibrate).toHaveBeenLastCalledWith([42])
  })

  it('degrades safely when vibration is unavailable or disabled', () => {
    const vibrate = vi.fn(() => true)
    const haptics = new HapticsAdapter(vibrate, true, () => 0)
    haptics.handle({ type: 'curb', speed: 100 })
    expect(vibrate).toHaveBeenCalledWith([12])
    haptics.setEnabled(false)
    haptics.handle({ type: 'finish', place: 1, newRecord: false })
    expect(vibrate.mock.calls).toEqual([[[12]], [0]])

    expect(() =>
      new HapticsAdapter(undefined, true).handle({
        type: 'curb',
        speed: 100,
      }),
    ).not.toThrow()
    haptics.destroy()
  })
})

it('uses sparse grip pulses that grow with slip and yield to curb and landing impacts', () => {
  let now = 0
  const vibrate = vi.fn((_pattern: number | number[]) => true)
  const haptics = new HapticsAdapter(vibrate, true, () => now)
  const slip = { type: 'tire-slip', strength: 0.75, gripLoss: 0.25 } as const
  haptics.handle(slip)
  expect(vibrate).toHaveBeenCalledExactlyOnceWith(10)
  now = 120
  haptics.handle({ ...slip, gripLoss: 1 })
  expect(vibrate).toHaveBeenCalledOnce()
  now = 300
  haptics.handle({ ...slip, gripLoss: 1 })
  expect(vibrate).toHaveBeenLastCalledWith(16)
  now = 500
  haptics.handle({ type: 'curb', speed: 125 })
  haptics.handle(slip)
  expect(vibrate).toHaveBeenLastCalledWith([12])
  haptics.handle({ type: 'landing', strength: 0.25, jump: true })
  now = 550
  haptics.handle(slip)
  expect(vibrate).toHaveBeenLastCalledWith([38, 18, 14])
  haptics.silenceContinuous()
  expect(vibrate).toHaveBeenLastCalledWith(0)
  haptics.handle(slip)
  expect(vibrate).toHaveBeenLastCalledWith(10)
  haptics.handle({ type: 'surface', surface: 'street', speedRatio: 0, grounded: false })
  expect(vibrate).toHaveBeenLastCalledWith(0)
})

it('uses a single beat for qualification and a double beat for the next multiplier', () => {
  const vibrate = vi.fn((_pattern: number | number[]) => true)
  const haptics = new HapticsAdapter(vibrate, true, () => 0)
  haptics.handle({ type: 'drift-qualified' })
  haptics.handle({ type: 'drift-multiplier' })
  haptics.handle({ type: 'drift-chain-warning' })
  expect(vibrate.mock.calls).toEqual([[[23]], [[18, 28, 32]]])
})

it('keeps cone clacks from replacing active landing or drift multiplier pulses', () => {
  let now = 0
  const vibrate = vi.fn((_pattern: number | number[]) => true)
  const haptics = new HapticsAdapter(vibrate, true, () => now)
  haptics.handle({ type: 'landing', strength: 0.5 })
  haptics.handle({ type: 'cone-hit', strength: 1 })
  expect(vibrate.mock.calls).toEqual([[75]])
  now = 80
  haptics.handle({ type: 'drift-multiplier' })
  haptics.handle({ type: 'cone-hit', strength: 0.5 })
  expect(vibrate.mock.calls).toEqual([[75], [[18, 28, 32]]])
  now = 159
  haptics.handle({ type: 'cone-hit', strength: 0.5 })
  expect(vibrate).toHaveBeenLastCalledWith(11)
})

it('renders the expiry warning as a brief noise burst', () => {
  const connect = (node: unknown) => node
  const buffer = {}
  const noise = { buffer: undefined, connect, start: vi.fn() }
  const filter = { type: '', frequency: { value: 0 }, Q: { value: 0 }, connect }
  const gain = { gain: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() }, connect }
  const context = {
    currentTime: 2,
    createBufferSource: () => noise,
    createBiquadFilter: () => filter,
    createGain: () => gain,
    createOscillator: vi.fn(),
  }
  const sink = new BrowserToneSink()
  Object.assign(sink, { context, output: {}, road: { buffer } })
  sink.playDriftChainWarning()
  expect(noise.buffer).toBe(buffer)
  expect(filter.type).toBe('bandpass')
  expect(noise.start).toHaveBeenCalledExactlyOnceWith(2, 0, 0.068)
  expect(context.createOscillator).not.toHaveBeenCalled()
})

it('renders cone contact as a brief hollow noise clack scaled by strength', () => {
  const connect = (node: unknown) => node
  const buffer = {}
  const noise = { buffer: undefined, connect, start: vi.fn() }
  const filter = { type: '', frequency: { value: 0, setValueAtTime: vi.fn() }, Q: { value: 0 }, connect }
  const gain = { gain: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() }, connect }
  const context = {
    currentTime: 2,
    createBufferSource: () => noise,
    createBiquadFilter: () => filter,
    createGain: () => gain,
  }
  const sink = new BrowserToneSink()
  Object.assign(sink, { context, output: {}, road: { buffer } })
  sink.playConeHit(1)
  expect(noise.buffer).toBe(buffer)
  expect(filter.type).toBe('bandpass')
  expect(filter.frequency.setValueAtTime).toHaveBeenCalledWith(800, 2)
  expect(gain.gain.setValueAtTime).toHaveBeenCalledWith(0.033, 2)
  expect(noise.start).toHaveBeenCalledExactlyOnceWith(2, 0, 0.04)
})

it('rumbles gently on grass at a speed-dependent cadence and stops on pavement', () => {
  let now = 0
  const vibrate = vi.fn((_pattern: number | number[]) => true)
  const haptics = new HapticsAdapter(vibrate, true, () => now)
  const grass = { type: 'surface', surface: 'grass', speedRatio: 0.5 } as const
  haptics.handle(grass)
  haptics.handle(grass)
  expect(vibrate).toHaveBeenCalledExactlyOnceWith([23])
  now = 169
  haptics.handle(grass)
  expect(vibrate).toHaveBeenCalledOnce()
  now = 170
  haptics.handle(grass)
  expect(vibrate).toHaveBeenCalledTimes(2)
  haptics.handle({ type: 'surface', surface: 'street', speedRatio: 0.5 })
  expect(vibrate).toHaveBeenLastCalledWith(0)
  now = 500
  haptics.handle({ type: 'surface', surface: 'street', speedRatio: 1 })
  expect(vibrate).toHaveBeenCalledTimes(3)
  haptics.handle({ ...grass, speedRatio: 1 })
  expect(vibrate).toHaveBeenLastCalledWith([28])
  now = 620
  haptics.handle({ ...grass, speedRatio: 1 })
  expect(vibrate).toHaveBeenCalledTimes(5)
})

it('keeps a landing pulse intact through grass, curb and position feedback', () => {
  let now = 0
  const vibrate = vi.fn((_pattern: number | number[]) => true)
  const haptics = new HapticsAdapter(vibrate, true, () => now)
  const grass = { type: 'surface', surface: 'grass', speedRatio: 0.8 } as const
  haptics.handle(grass)
  haptics.handle({ type: 'landing', strength: 1 })
  expect(vibrate).toHaveBeenLastCalledWith(100)
  now = 20
  haptics.handle(grass)
  haptics.handle({ type: 'curb', speed: 250 })
  haptics.handle({ type: 'position-change', direction: 'gain', place: 1 })
  haptics.handle({ type: 'surface', surface: 'street', speedRatio: 0.8 })
  expect(vibrate).toHaveBeenCalledTimes(2)
  now = 100
  haptics.handle(grass)
  expect(vibrate).toHaveBeenLastCalledWith([26])
  haptics.silenceContinuous()
  expect(vibrate).toHaveBeenLastCalledWith(0)
  haptics.handle({ ...grass, speedRatio: 0 })
  haptics.handle({ ...grass, grounded: false })
  expect(vibrate).toHaveBeenCalledTimes(4)
})

it('does not rumble at rest and resumes after silence or re-enabling', () => {
  const vibrate = vi.fn((_pattern: number | number[]) => true)
  const haptics = new HapticsAdapter(vibrate, true, () => 0)
  const grass = { type: 'surface', surface: 'grass', speedRatio: 0.5 } as const
  haptics.handle({ ...grass, speedRatio: 0 })
  expect(vibrate).not.toHaveBeenCalled()
  haptics.handle(grass)
  haptics.silenceContinuous()
  haptics.handle(grass)
  haptics.setEnabled(false)
  haptics.handle(grass)
  expect(vibrate.mock.calls).toEqual([[[23]], [0], [[23]], [0]])
  haptics.setEnabled(true)
  haptics.handle(grass)
  expect(vibrate).toHaveBeenLastCalledWith([23])
  haptics.destroy()
  expect(vibrate).toHaveBeenLastCalledWith(0)
})

it('brings the slip voice to exact silence after grip returns', () => {
  const gain = { setTargetAtTime: vi.fn(), setValueAtTime: vi.fn(), cancelScheduledValues: vi.fn() }
  const frequency = { setTargetAtTime: vi.fn() }
  const sink = new BrowserToneSink()
  Object.assign(sink, { context: { currentTime: 2 }, slipGain: { gain }, slipFilter: { frequency } })
  sink.setSlip(0, 1, 'street')
  expect(gain.setValueAtTime).toHaveBeenCalledWith(0, expect.any(Number))
})

function engineFixture() {
  const connect = (node: unknown) => node
  const parameter = () => ({ value: 0, setTargetAtTime: vi.fn() })
  const createSource = () => ({
    connect, disconnect: vi.fn(), start: vi.fn(), stop: vi.fn(), playbackRate: parameter(),
    buffer: undefined, loop: false, onended: undefined as (() => void) | undefined,
  })
  const sources: ReturnType<typeof createSource>[] = []
  const context = {
    currentTime: 0,
    createBufferSource() {
      const source = createSource()
      sources.push(source)
      return source
    },
    createBiquadFilter: () => ({ frequency: parameter(), Q: parameter(), connect, disconnect: vi.fn() }),
    createGain: () => ({ gain: parameter(), connect, disconnect: vi.fn() }),
  }
  const samples = {
    engineBuffer: vi.fn((car: string) => ({ car })),
    play: vi.fn(() => true), preload: vi.fn(), silence: vi.fn(), destroy: vi.fn(),
  }
  const sink = new BrowserToneSink()
  Object.assign(sink, { context, output: { disconnect: vi.fn() }, samples })
  return { sink, context, samples, sources }
}

it('reuses independent player and rival loops and starts a fresh gearbox after a pause', () => {
  const { sink, context, samples, sources } = engineFixture()
  sink.setEngine('blue', .1, 1, 0)
  sink.setRival(.9, -.5, .75, 'yellow')
  context.currentTime = .2
  sink.setEngine('blue', .18, 1, 0)
  sink.setRival(.8, 0, .82, 'yellow')
  expect(sources.map(source => source.buffer)).toEqual([{ car: 'blue' }, { car: 'yellow' }])
  expect(sources.every(source => source.loop)).toBe(true)
  expect(samples.play).toHaveBeenCalledExactlyOnceWith('upshift', { rate: 1 })
  sink.silenceContinuous()
  for (const source of sources) {
    expect(source.stop).toHaveBeenCalledOnce()
    source.onended?.()
    expect(source.disconnect).toHaveBeenCalledOnce()
  }
  context.currentTime = 2
  sink.setEngine('blue', .94, 1, 0)
  expect(samples.play).toHaveBeenCalledOnce()
  sink.destroy()
  expect(sources[2]?.stop).toHaveBeenCalledOnce()
})

it('releases the previous rival on a pass and silences it when alone', () => {
  const { sink, context, sources } = engineFixture()
  sink.setRival(.6, 0, .5, 'green')
  context.currentTime = .01
  sink.setRival(.7, 0, .6, 'red')
  expect(sources).toHaveLength(1)
  context.currentTime = .3
  sink.setRival(.8, 0, .7, 'red')
  expect(sources[0]?.stop).toHaveBeenCalledOnce()
  expect(sources[1]?.buffer).toEqual({ car: 'red' })
  sink.setRival(0, 0, 0, undefined)
  expect(sources[1]?.stop).toHaveBeenCalledOnce()
})
