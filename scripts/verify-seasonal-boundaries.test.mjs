import { test } from 'node:test'
import assert from 'node:assert/strict'
import { inspectSeasonalBoundaries } from './verify-seasonal-boundaries.mjs'

test('allows ordinary seasonal refactoring without requiring cosmetic test edits', () => {
  const source = [
    "import { grantVerifiedOutfit } from './progress.js'",
    "import { HTTP_STATUS } from './httpStatus.js'",
    "export const invalidRequestStatus = HTTP_STATUS.badRequest",
  ].join('\n')
  assert.deepEqual(inspectSeasonalBoundaries('apps/api/src/progression/seasonal.ts', source), [])
})

test('rejects direct grant imports in new API subsystems, even if the filename is unknown', () => {
  assert.equal(inspectSeasonalBoundaries('apps/api/src/newMechanic.ts', "import { grantRacerCard as give } from './progress.js'").length, 1)
  assert.equal(inspectSeasonalBoundaries('apps/api/src/newMechanic.ts', "import * as progress from './progress.js'").length, 1)
  assert.equal(inspectSeasonalBoundaries('apps/api/src/newMechanic.ts', "import { commitVerifiedOutfit } from './repository.js'").length, 1)
  assert.deepEqual(inspectSeasonalBoundaries('apps/api/src/newMechanic.ts', "import type { PlayerProgress } from './progress.js'"), [])
  assert.deepEqual(inspectSeasonalBoundaries('apps/api/src/progression/seasonal.ts', "import { grantVerifiedOutfit } from './progress.js'"), [])
})
test('rejects a duplicate card or avatar reveal surface regardless of UI filename', () => {
  assert.equal(inspectSeasonalBoundaries('src/ui/newAvatar.ts', "const card = createUiSurface('div', 'racer-reveal-card', 'artwork')").length, 1)
  assert.deepEqual(inspectSeasonalBoundaries('src/ui/newAvatar.ts', "const reveal = createRewardReveal(reward, close)"), [])
  const privateCard = "const card = createUiSurface('div', 'racer-reveal-card', 'artwork')"
  assert.equal(inspectSeasonalBoundaries('src/ui/components/racerReveal.ts', privateCard).length, 1)
  assert.deepEqual(inspectSeasonalBoundaries('src/ui/components/racerCard.ts', privateCard), [])
})

test('only the verified vehicle gift owner may import the skin grant primitive', () => {
  const source = "import { grantVehicleSkin } from './progress.js'"
  assert.deepEqual(inspectSeasonalBoundaries('apps/api/src/progression/vehicleGiftStore.ts', source), [])
  assert.equal(inspectSeasonalBoundaries('apps/api/src/admin/giftRoutes.ts', source).length, 1)
})

test('allows the verified outfit gift owner but not an arbitrary gift route to import the outfit grant', () => {
  const source = "import { grantVerifiedOutfit } from './progress.js'"
  assert.deepEqual(inspectSeasonalBoundaries('apps/api/src/progression/outfitGiftStore.ts', source), [])
  assert.equal(inspectSeasonalBoundaries('apps/api/src/admin/giftRoutes.ts', source).length, 1)
})
