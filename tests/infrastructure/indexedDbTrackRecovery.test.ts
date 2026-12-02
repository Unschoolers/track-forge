import { describe, expect, it } from 'vitest'
import { TrackRecoveryRequiredError } from '@/infrastructure/storage/trackLibraryRecovery'

describe('track library recovery diagnostics', () => {
  it('distinguishes damaged rows from an unavailable database', () => {
    const damaged = new TrackRecoveryRequiredError([{ key: 'broken-track', value: { id: 'broken-track', points: 'bad' } }])
    const unavailable = new Error('Could not open track storage.')

    expect(damaged).toBeInstanceOf(TrackRecoveryRequiredError)
    expect(damaged.rows).toHaveLength(1)
    expect(unavailable).toBeInstanceOf(Error)
    expect(unavailable).not.toBeInstanceOf(TrackRecoveryRequiredError)
  })

  it('exports readable row evidence without mutating the source row', () => {
    const source = { id: 'broken-track', points: 'bad' }
    const error = new TrackRecoveryRequiredError([{ key: 'broken-track', value: source }])
    const backup = JSON.parse(error.backupRepresentation()) as { format: string; rows: { key: string; value: typeof source }[] }

    expect(backup).toEqual({
      format: 'trackforge-undecodable-track-backup-v1',
      rows: [{ key: 'broken-track', value: source }],
    })
    expect(source).toEqual({ id: 'broken-track', points: 'bad' })
  })

  it('keeps cyclic structured-clone values exportable for diagnosis', () => {
    const source: { id: string; self?: unknown } = { id: 'broken-track' }
    source.self = source
    const error = new TrackRecoveryRequiredError([{ key: 'broken-track', value: source }])

    expect(error.backupRepresentation()).toContain('"[Circular]"')
  })
})
