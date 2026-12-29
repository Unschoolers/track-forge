import { describe, expect, it } from 'vitest'
import { CRANE_LOOP_MS, CranePose, TRANSFER_MS, YARD } from '@/presentation/environments/craneMotion'

describe('dock transfer', () => {
  it('grips the parked box, clears both beds before crossing, then retracts empty', () => {
    const pose = new CranePose()
    pose.sample(0, 0)
    expect(pose).toMatchObject({ offset: -YARD.bay, lift: 0, clearance: YARD.release, locked: false })
    pose.sample(650, 0)
    expect(pose).toMatchObject({ offset: -YARD.bay, lift: 0, clearance: 0, locked: true })
    pose.sample(TRANSFER_MS / 2, 0)
    expect(pose).toMatchObject({ offset: 0, lift: 1, clearance: 0, locked: true })
    pose.sample(TRANSFER_MS - 650, 0)
    expect(pose).toMatchObject({ offset: YARD.bay, lift: 0, clearance: 0, locked: true })
    pose.sample(TRANSFER_MS, 0)
    expect(pose).toMatchObject({ offset: YARD.bay, lift: 0, clearance: YARD.release, locked: false })
  })

  it('moves the load only when locked and traverses only at full lift in both directions', () => {
    const pose = new CranePose()
    for (let ms = 0; ms < CRANE_LOOP_MS; ms += 27) {
      pose.sample(ms, 0)
      if (Math.abs(pose.offset) < YARD.bay) expect(pose.lift).toBe(1)
      if (pose.lift > 0) expect(pose.locked && pose.clearance === 0).toBe(true)
      expect(pose.offset).toBeGreaterThanOrEqual(-YARD.bay)
      expect(pose.offset).toBeLessThanOrEqual(YARD.bay)
    }
  })

  it('resumes on the same pose across loops, late binding and phase offsets', () => {
    const pose = new CranePose()
    const expected = new CranePose()
    expected.sample(2050, 0)
    pose.sample(2050 + CRANE_LOOP_MS, 0)
    expect(pose).toEqual(expected)
    pose.sample(2050 + TRANSFER_MS, .5)
    expect(pose).toEqual(expected)
    pose.sample(0, 0)
    expected.sample(CRANE_LOOP_MS, 0)
    expect(pose).toEqual(expected)
  })
})
