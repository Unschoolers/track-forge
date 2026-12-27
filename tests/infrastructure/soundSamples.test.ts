import { afterEach, expect, it, vi } from 'vitest'
import { CAR_IDS } from '@/domain/model'
import { SoundSamples } from '@/infrastructure/feedback/soundSamples'
import { WebAudioAdapter, type ToneSink } from '@/infrastructure/feedback/webAudioAdapter'

function createSource() {
  return {
    start: vi.fn(), stop: vi.fn(), disconnect: vi.fn(), connect: vi.fn((output: unknown) => output),
    playbackRate: { value: 1, setTargetAtTime: vi.fn() },
    onended: undefined as (() => void) | undefined,
    loop: false,
  }
}

function sampleFixture() {
  const sources: ReturnType<typeof createSource>[] = []
  const context = {
    currentTime: 2,
    decodeAudioData: vi.fn(async () => ({ duration: 2 })),
    createGain: () => ({ gain: { value: 0, setTargetAtTime: vi.fn() }, connect: vi.fn(), disconnect: vi.fn() }),
    createBufferSource() {
      const source = createSource()
      sources.push(source)
      return source
    },
  }
  const request = vi.fn(async () => new Response(new Uint8Array([1, 2])))
  vi.stubGlobal('fetch', request)
  const played = vi.fn()
  const samples = new SoundSamples(context as unknown as AudioContext, {} as AudioNode, played)
  return { samples, sources, context, played, request }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('loads the two banks once and never plays a missed action on late decode', async () => {
  const { samples, sources, request, played } = sampleFixture()
  const first = samples.preload('menu')
  expect(samples.preload('menu')).toBe(first)
  expect(samples.menu('open', false)).toBe(false)
  await first
  expect(request).toHaveBeenCalledTimes(13)
  expect(sources).toHaveLength(0)
  expect(samples.menu('legendary-foil', false)).toBe(true)
  expect(played.mock.calls).toEqual([['card-turn'], ['legendary-foil']])
  expect(samples.play('record')).toBe(false)
  await samples.preload('race')
  expect(request).toHaveBeenCalledTimes(26)
  expect(samples.play('record')).toBe(true)
  samples.silence()
  for (const source of sources) expect(source.stop).toHaveBeenCalledOnce()
})

it('loads one engine sample per car in the race bank and exposes each buffer by car', async () => {
  const { samples, request, context } = sampleFixture()
  expect(samples.engineBuffer('blue')).toBeUndefined()
  const first = samples.preload('race')
  expect(samples.preload('race')).toBe(first)
  await first
  const buffers = CAR_IDS.map(car => samples.engineBuffer(car))
  expect(buffers.every(buffer => buffer !== undefined)).toBe(true)
  expect(new Set(buffers).size).toBe(4)
  expect(context.decodeAudioData).toHaveBeenCalledTimes(13)
  await samples.preload('race')
  expect(request).toHaveBeenCalledTimes(13)
  expect(context.decodeAudioData).toHaveBeenCalledTimes(13)
  samples.destroy()
  expect(samples.engineBuffer('blue')).toBeUndefined()
})

it('loads the six reward cues with the menu and plays each exactly once without a layered click', async () => {
  const { samples, sources, played } = sampleFixture()
  const cues = ['paint-pop', 'paint-jackpot', 'paint-batch', 'reward-charge', 'reward-flip', 'reward-avatar'] as const
  await samples.preload('menu')
  for (const sound of cues) expect(samples.menu(sound, false)).toBe(true)
  expect(played.mock.calls).toEqual(cues.map(sound => [sound]))
  expect(sources).toHaveLength(cues.length)
  expect(sources[3]?.stop).toHaveBeenCalledOnce()
  expect(sources[4]?.stop).not.toHaveBeenCalled()
  samples.silence()
  for (const source of sources) expect(source.stop).toHaveBeenCalledOnce()
})

it('layers the Shop unlock cue from loaded samples and cancels both voices on skip', async () => {
  const { samples, sources, played } = sampleFixture()
  await samples.preload('menu')
  const scope = new AbortController()
  expect(samples.menu('shop-unlock', true, scope.signal)).toBe(true)
  expect(played.mock.calls).toEqual([['garage-lock'], ['legendary-foil']])
  scope.abort()
  for (const source of sources) expect(source.stop).toHaveBeenCalledOnce()
})

it('fades a skipped charge without silencing a newer card or replaying a tap', async () => {
  const { samples, sources, played } = sampleFixture()
  await samples.preload('menu')
  const first = new AbortController()
  const second = new AbortController()
  samples.menu('reward-charge', false, first.signal)
  samples.menu('reward-charge', false, second.signal)
  first.abort()
  expect(sources[0]?.stop).toHaveBeenCalledOnce()
  expect(sources[1]?.stop).not.toHaveBeenCalled()
  second.abort()
  expect(sources[1]?.stop).toHaveBeenCalledOnce()
  expect(played.mock.calls).toEqual([['reward-charge'], ['reward-charge']])
})

it('keeps one voice per loop, releases on silence and ignores a replaced voice ending', async () => {
  const { samples, sources } = sampleFixture()
  await samples.preload('race')
  samples.loop('asphalt', .01, .8)
  samples.loop('asphalt', .02, 1.2)
  expect(sources).toHaveLength(1)
  expect(sources[0]?.loop).toBe(true)
  expect(sources[0]?.playbackRate.setTargetAtTime).toHaveBeenLastCalledWith(1.2, 2, expect.any(Number))
  samples.loop('asphalt', 0, 1)
  expect(sources[0]?.stop).toHaveBeenCalledOnce()
  samples.loop('asphalt', .01, .9)
  sources[0]?.onended?.()
  expect(sources[0]?.disconnect).toHaveBeenCalledOnce()
  samples.silence()
  expect(sources[1]?.stop).toHaveBeenCalledOnce()
  samples.loop('ice', 0, 1)
  expect(sources).toHaveLength(2)
})

it('reports a broken asset and keeps the other sounds playable', async () => {
  const { samples, request, played } = sampleFixture()
  const report = vi.spyOn(console, 'error').mockImplementation(() => {})
  request.mockResolvedValueOnce(new Response(null, { status: 404 }))
  await samples.preload('menu')
  expect(report).toHaveBeenCalledWith('Could not load Track Forge sound', 'switch', expect.any(Error))
  expect(samples.menu('switch', false)).toBe(false)
  expect(samples.menu('open', false)).toBe(true)
  expect(played).toHaveBeenCalledExactlyOnceWith('open')
  await samples.preload('menu')
  expect(request).toHaveBeenCalledTimes(14)
  expect(samples.menu('switch', false)).toBe(true)
})

it('discards late buffers on teardown and does not restart any voice', async () => {
  const { samples, sources } = sampleFixture()
  const pending = samples.preload('race')
  samples.destroy()
  await pending
  expect(samples.play('upshift')).toBe(false)
  expect(samples.loop('grit', 1, 1)).toBe(false)
  expect(sources).toHaveLength(0)
})

it('uses the sampled turn and personal best once, falling back to tones only when needed', () => {
  const sink: ToneSink = {
    unlock: vi.fn(), destroy: vi.fn(), play: vi.fn(), playMenu: vi.fn(() => true), playRecord: vi.fn(() => true),
    setEngine: vi.fn(), setSurface: vi.fn(), setSlip: vi.fn(), playLanding: vi.fn(), silenceContinuous: vi.fn(),
  }
  const adapter = new WebAudioAdapter(() => sink, true)
  adapter.unlock()
  adapter.handle({ type: 'ui', emphasis: 'normal', sound: 'card-turn' })
  adapter.handle({ type: 'finish', place: 1, newRecord: true })
  expect(sink.playMenu).toHaveBeenCalledExactlyOnceWith('card-turn', false, undefined)
  expect(sink.playRecord).toHaveBeenCalledOnce()
  expect(sink.play).not.toHaveBeenCalled()
  adapter.handle({ type: 'ui', emphasis: 'danger' })
  expect(sink.play).toHaveBeenCalledExactlyOnceWith(210, .06, .025, 'sine')
  adapter.handle({ type: 'finish', place: 2, newRecord: true })
  expect(sink.playRecord).toHaveBeenCalledOnce()
  Object.assign(sink, { muted: true })
  adapter.handle({ type: 'ui', emphasis: 'confirm' })
  expect(sink.playMenu).toHaveBeenCalledOnce()
  Object.assign(sink, { muted: false })
  adapter.setEnabled(false)
  adapter.handle({ type: 'ui', emphasis: 'confirm' })
  expect(sink.playMenu).toHaveBeenCalledOnce()
})
