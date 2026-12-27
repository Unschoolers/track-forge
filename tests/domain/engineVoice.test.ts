import { describe, expect, it } from 'vitest'
import { CAR_IDS } from '@/domain/model'
import { EngineVoice, type EngineInput } from '@/domain/audio/engineVoice'

function input(speedRatio: number, overrides: Partial<EngineInput> = {}): EngineInput {
  return { speedRatio, throttle: 1, cornering: 0, boosting: false, ...overrides }
}

describe('sampled engine voice', () => {
  it('lets auto-throttle settle into a quieter, darker cruise, then softens further on lift', () => {
    const engine = new EngineVoice('blue')
    engine.update(input(.83), 0)
    const pull = engine.update(input(.97), .1)
    const cruise = engine.update(input(.97), 2)
    const lift = engine.update(input(.97, { throttle: 0 }), 2.1)
    expect(pull.gain).toBeGreaterThan(cruise.gain * 1.5)
    expect(pull.cutoff).toBeGreaterThan(cruise.cutoff)
    expect(cruise.gain).toBeGreaterThan(lift.gain)
    expect(cruise.cutoff).toBeGreaterThan(lift.cutoff)
    expect(lift.rate).toBe(cruise.rate)
    expect(lift.gain).toBeGreaterThan(0)
  })

  it('cuts torque once on an upshift, drops revs and progressively reconnects under power', () => {
    const engine = new EngineVoice('blue')
    engine.update(input(0), 0)
    const before = engine.update(input(.14), .15)
    const shift = engine.update(input(.16), .18)
    const engaging = engine.update(input(.19), .26)
    const pulling = engine.update(input(.22), .32)
    expect(before.accent).toBe(false)
    expect(shift.accent).toBe(true)
    expect(shift.rate).toBeLessThan(before.rate)
    expect(shift.gain).toBeLessThan(before.gain * .6)
    expect(engaging.gain).toBeGreaterThan(shift.gain)
    expect(pulling.gain).toBeGreaterThan(engaging.gain)
    expect(pulling.accent).toBe(false)
  })

  it('matches revs briefly under braking without playing the upshift sample', () => {
    const engine = new EngineVoice('yellow')
    const braking = input(.12, { throttle: 0 })
    engine.update(input(.23), 0)
    const shift = engine.update(braking, .1)
    const peak = engine.update(braking, .18)
    const coast = engine.update(braking, .28)
    expect(shift.accent).toBe(false)
    expect(peak.rate).toBeGreaterThan(coast.rate)
    expect(peak.gain).toBeGreaterThan(coast.gain)
    expect(coast.rate).toBeCloseTo(shift.rate)
  })

  it('does not chatter across rapid gear changes or accent coasting or boosted shifts', () => {
    const engine = new EngineVoice('red')
    expect(engine.update(input(.1), 0).accent).toBe(false)
    expect(engine.update(input(.2), .1).accent).toBe(true)
    expect(engine.update(input(.32), .2).accent).toBe(false)
    expect(engine.update(input(.5, { boosting: true }), .55).accent).toBe(false)
    expect(engine.update(input(.7, { throttle: 0 }), 1).accent).toBe(false)
    expect(engine.update(input(.9), 1.5).accent).toBe(true)
  })

  it('ignores a momentary steering spike and only kicks down on a sustained hard corner', () => {
    const engine = new EngineVoice('red')
    const straight = engine.update(input(.90), 0)
    const corner = input(.90, { cornering: 1 })
    expect(engine.update(corner, .016).rate).toBe(straight.rate)
    expect(engine.update(corner, .25).rate).toBeGreaterThan(straight.rate)
  })

  it('keeps the per-car voices distinct and finite even with out-of-range inputs', () => {
    const rates = new Set<number>()
    for (const car of CAR_IDS) {
      const engine = new EngineVoice(car)
      const invalid = engine.update(input(NaN, { throttle: Infinity, cornering: -2 }), 0)
      expect([invalid.rate, invalid.gain, invalid.cutoff].every(Number.isFinite)).toBe(true)
      expect(invalid.rate).toBeGreaterThan(0)
      expect(invalid.accent).toBe(false)
      const full = engine.update(input(1), 1)
      expect(full.rate).toBeGreaterThan(invalid.rate)
      rates.add(full.rate)
    }
    expect(rates.size).toBe(CAR_IDS.length)
  })
})
