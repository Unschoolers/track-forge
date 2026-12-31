import { mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { expect } from '@playwright/test'
import { withOwnerHome } from './ownerSession.mjs'

const { values } = parseArgs({ options: {
  out: { type: 'string', default: 'qa/results/owner' },
  promotions: { type: 'string', default: 'seen' },
  drift: { type: 'boolean' },
} })
const out = resolve(values.out)
await mkdir(out, { recursive: true })
await withOwnerHome(async page => {
  const promotion = page.locator('.promotion-modal:visible')
  const solo = page.locator('[data-screen="home"]').getByRole('button', { name: 'Solo', exact: true })
  await expect(solo).toBeVisible()
  await page.screenshot({ path: join(out, 'home.png') })
  console.log('Home ready. Promotion visible:', await promotion.isVisible())
  if (!values.drift) return
  if (values.promotions === 'normal' && await promotion.isVisible()) {
    await promotion.getByRole('button', { name: 'Close', exact: true }).tap()
  }
  await solo.tap()
  const { checkDrift } = await import('./drift/owner.mjs')
  await checkDrift(page, out)
}, { out, promotions: values.promotions, owner: !values.drift })
