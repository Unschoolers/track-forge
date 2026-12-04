import { test } from 'node:test'
import assert from 'node:assert/strict'
import { requiresFeatureLabCoverage, inspectSeasonalBoundaries } from './verify-feature-lab.mjs'

test('seasonal reward, event, card and artwork changes require lab coverage', () => {
  for (const path of ['src/domain/progression/racerCards.ts', 'src/domain/progression/vehicleSkins.ts',
    'src/domain/race/weeklyEvents.ts', 'apps/api/src/seasonal.ts', 'apps/api/src/cupPodium.ts',
    'src/assets/avatars/s2-red.webp']) {
    assert.equal(requiresFeatureLabCoverage([path]), true)
    assert.equal(requiresFeatureLabCoverage([path, 'docs/admin-dashboard.md']), true)
    assert.equal(requiresFeatureLabCoverage([path, 'tests/ui/featureLab.test.ts']), false)
  }
  assert.equal(requiresFeatureLabCoverage(['src/domain/track/pathBuilder.ts']), false)
})

test('rejects direct grant imports in new API subsystems, even if the filename is unknown', () => {
  assert.equal(inspectSeasonalBoundaries('apps/api/src/newMechanic.ts', "import { grantRacerCard as give } from './progress.js'").length, 1)
  assert.equal(inspectSeasonalBoundaries('apps/api/src/newMechanic.ts', "import * as progress from './progress.js'").length, 1)
  assert.equal(inspectSeasonalBoundaries('apps/api/src/newMechanic.ts', "import { commitVerifiedOutfit } from './repository.js'").length, 1)
  assert.deepEqual(inspectSeasonalBoundaries('apps/api/src/newMechanic.ts', "import type { PlayerProgress } from './progress.js'"), [])
  assert.deepEqual(inspectSeasonalBoundaries('apps/api/src/seasonal.ts', "import { grantVerifiedOutfit } from './progress.js'"), [])
})
test('rejects a duplicate card or avatar reveal surface regardless of UI filename', () => {
  assert.equal(inspectSeasonalBoundaries('src/ui/newAvatar.ts', "const card = createUiSurface('div', 'racer-reveal-card', 'artwork')").length, 1)
  assert.deepEqual(inspectSeasonalBoundaries('src/ui/newAvatar.ts', "const reveal = createRewardReveal(reward, close)"), [])
  assert.deepEqual(inspectSeasonalBoundaries('src/ui/components/racerReveal.ts', "const card = createUiSurface('div', 'racer-reveal-card', 'artwork')"), [])
})
