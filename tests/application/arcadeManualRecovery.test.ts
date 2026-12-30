import { expect, it, vi } from 'vitest'
import { canRequestManualRecovery } from '@/application/race/manualRecoveryAvailability'
import { RaceSession } from '@/application/race/raceSession'
import { asTrackId } from '@/domain/model'
import { createStarterTrack } from '@/domain/track/starterTrack'

it('blocks manual recovery and direct reset during Arcade while allowing fixed-step play', () => {
  const session = new RaceSession({
    scoreStore: { forTrack: () => [], record: vi.fn(() => true), removeTrack: vi.fn(() => true) },
    feedback: { unlock: vi.fn(), setEnabled: vi.fn(), handle: vi.fn(), silenceContinuous: vi.fn(), destroy: vi.fn() },
    random: { next: () => 0.5 },
  })
  session.start(createStarterTrack(asTrackId('arcade-recovery'), 1), {
    car: 'red', difficulty: 'normal', laps: 1, mode: 'time-trial', editorTestDrive: true, arcade: true,
  })
  session.advance(4, { steering: 0, throttle: 1, braking: false })

  expect(session.snapshot().state?.phase).toBe('running')
  expect(canRequestManualRecovery(session.snapshot())).toBe(false)
  const before = session.snapshot()
  session.resetPlayer()
  expect(session.snapshot()).toBe(before)
  session.stop()
  session.start(createStarterTrack(asTrackId('ordinary'), 1), {
    car: 'blue', difficulty: 'normal', laps: 1, mode: 'time-trial',
  })
  session.advance(5, { steering: 0, throttle: 1, braking: false })
  expect(canRequestManualRecovery(session.snapshot())).toBe(true)
  session.destroy()
})
