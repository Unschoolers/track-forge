import { describe, expect, it } from 'vitest'
import { createPersonalSyncDiagnostics, recordPersonalSyncMerge } from '@/application/progression/personalSyncDiagnostics'

describe('personal sync diagnostic counters', () => {
  it('creates independent, zeroed counters for each kind and records run intent', () => {
    const diagnostics = createPersonalSyncDiagnostics(true, false)
    expect(diagnostics).toMatchObject({ status: 'running', explicit: true, recoverMissing: false,
      kinds: { track: { restored: 0 }, score: { unverifiedMerges: 0 }, ghost: { unchangedMerges: 0 } } })
    diagnostics.kinds.track.listed++
    expect(diagnostics.kinds.score.listed).toBe(0)
    expect(diagnostics.kinds.track.downloadReasons).not.toBe(diagnostics.kinds.score.downloadReasons)
  })

  it('counts unverified, unchanged, and changed merges without claiming restoration incorrectly', () => {
    const stats = createPersonalSyncDiagnostics(false, false).kinds.score
    expect(recordPersonalSyncMerge(stats, undefined, 2)).toBe('unverified')
    expect(recordPersonalSyncMerge(stats, 2, 2)).toBe('unchanged')
    expect(recordPersonalSyncMerge(stats, 2, 3)).toBe('restored')
    expect(stats).toMatchObject({ unverifiedMerges: 1, unchangedMerges: 1, restored: 1 })
  })
})
