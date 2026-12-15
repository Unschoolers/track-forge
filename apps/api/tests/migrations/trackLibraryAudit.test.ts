import { expect, it } from 'vitest'
import { summarizeTrackLibrary } from '../../src/migrations/trackLibraryAudit.js'
import type { PrivateTrackInspection } from '../../src/tracks/publicationValidation.js'

const row = (overrides: Partial<PrivateTrackInspection> = {}): PrivateTrackInspection => ({
  imported: true, inbox: 'none', numbered: false, layoutHash: 'same', signedFingerprint: 'author-a', ...overrides,
})

it('counts duplicate signed originals even when their legacy inbox marker is missing', () => {
  expect(summarizeTrackLibrary([
    row({ inbox: 'canonical' }), row({ numbered: true }), row({ inbox: 'legacy', numbered: true }),
    row({ signedFingerprint: 'author-b' }), row({ imported: false, signedFingerprint: undefined }),
    row({ inbox: 'legacy', signedFingerprint: undefined }),
  ])).toMatchObject({ signedDuplicateGroups: 1, signedDuplicateExcessRows: 2,
    unmarkedRowsInSignedDuplicateGroups: 1, possibleOwnedImportGroups: 1, numberedImports: 2, unverifiedInboxTracks: 1 })
})
