import { test } from 'node:test'
import assert from 'node:assert/strict'
import { requiresFeatureLabCoverage } from './verify-feature-lab.mjs'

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
