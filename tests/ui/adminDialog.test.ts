// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { adminDialogs, dismissAdminDialog, reviewingAdminChange } from '@/ui/admin/adminDialog'
import { installTestDialogs } from '../fixtures/testDialogs'

beforeEach(installTestDialogs)
afterEach(() => { dismissAdminDialog(); document.body.replaceChildren(); vi.restoreAllMocks() })

it('makes cancellation the default, blocks competing approvals and restores focus', async () => {
  const source = document.createElement('button')
  document.body.append(source)
  source.focus()
  const decision = adminDialogs.confirm('Change prices?', 'Publish', ['10 → 20 coins'])
  expect(document.activeElement?.textContent).toBe('Go back')
  expect(document.querySelector('dialog li')?.textContent).toBe('10 → 20 coins')
  expect(await adminDialogs.confirm('Other request', 'Delete')).toBe(false)
  document.querySelector<HTMLButtonElement>('[data-action="admin-review-accept"]')?.click()
  expect(await decision).toBe(true)
  expect(document.activeElement).toBe(source)
  expect(reviewingAdminChange()).toBe(false)
})

it('rejects a pending mutation on escape or session invalidation', async () => {
  const decision = adminDialogs.confirm('Remove?', 'Delete')
  document.querySelector('dialog')?.dispatchEvent(new Event('cancel'))
  expect(await decision).toBe(false)
  const next = adminDialogs.confirm('Change?', 'Publish')
  dismissAdminDialog()
  expect(await next).toBe(false)
  expect(document.querySelector('dialog')).toBeNull()
})
