// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { DEFAULT_ACCOUNT_CREATION_RULES } from '@/domain/progression/accountCreationRules'
import { AccountCreationPolicyConflict, createAccountCreationPolicyPanel } from '@/ui/admin/security/accountCreationPolicyPanel'

const initial = { revision: 3, rules: DEFAULT_ACCOUNT_CREATION_RULES }

function input(panel: HTMLElement, index: number): HTMLInputElement {
  const field = panel.querySelectorAll('input')[index]
  if (!field) throw new Error('Missing policy field.')
  return field
}
function change(panel: HTMLElement, index: number, value: string) {
  const field = input(panel, index)
  field.value = value
  field.dispatchEvent(new Event('input'))
}
function action(panel: HTMLElement, name: 'save' | 'reload'): HTMLButtonElement {
  const node = panel.querySelector<HTMLButtonElement>(`[data-action="admin-creation-policy-${name}"]`)
  if (!node) throw new Error('Missing policy action.')
  return node
}

it('loads the current policy and saves valid edits against its revision', async () => {
  const updated = { revision: 4, rules: { ...initial.rules, networkPerHour: 12 } }
  const request = vi.fn().mockResolvedValueOnce(initial).mockResolvedValueOnce(updated)
  const panel = createAccountCreationPolicyPanel(request, () => true)
  await vi.waitFor(() => expect(panel.textContent).toContain('Saved revision 3'))
  expect(action(panel, 'save').disabled).toBe(true)
  change(panel, 0, '12')
  expect(action(panel, 'save').disabled).toBe(false)
  action(panel, 'save').click()
  await vi.waitFor(() => expect(panel.textContent).toContain('Saved revision 4'))
  expect(request).toHaveBeenLastCalledWith({ expectedRevision: 3, rules: updated.rules })
  expect(action(panel, 'save').disabled).toBe(true)
})

it('blocks invalid integers and inconsistent limits', async () => {
  const request = vi.fn().mockResolvedValue(initial)
  const panel = createAccountCreationPolicyPanel(request, () => true)
  await vi.waitFor(() => expect(panel.textContent).toContain('Saved revision 3'))
  for (const value of ['', '0', '1001', '1.5', '101']) {
    change(panel, 0, value)
    expect(action(panel, 'save').disabled).toBe(true)
    expect(panel.textContent).toContain('Enter whole numbers')
  }
  change(panel, 0, '10')
  change(panel, 1, '6')
  expect(action(panel, 'save').disabled).toBe(true)
  action(panel, 'save').click()
  expect(request).toHaveBeenCalledTimes(1)
})

it('preserves edits after a conflict and requires an explicit reload', async () => {
  const latest = { revision: 5, rules: { ...initial.rules, networkPerHour: 11 } }
  const request = vi.fn().mockResolvedValueOnce(initial).mockRejectedValueOnce(new AccountCreationPolicyConflict())
    .mockResolvedValueOnce(latest)
  const panel = createAccountCreationPolicyPanel(request, () => true)
  await vi.waitFor(() => expect(panel.textContent).toContain('Saved revision 3'))
  change(panel, 0, '12')
  action(panel, 'save').click()
  await vi.waitFor(() => expect(panel.textContent).toContain('Reload the latest version'))
  expect(input(panel, 0).value).toBe('12')
  expect(action(panel, 'save').disabled).toBe(true)
  expect(action(panel, 'reload').textContent).toBe('Discard edits and reload')
  action(panel, 'reload').click()
  await vi.waitFor(() => expect(panel.textContent).toContain('Saved revision 5'))
  expect(input(panel, 0).value).toBe('11')
})

it('retains edits when saving fails and permits retry', async () => {
  const request = vi.fn().mockResolvedValueOnce(initial).mockRejectedValueOnce(new Error('offline'))
  const panel = createAccountCreationPolicyPanel(request, () => true)
  await vi.waitFor(() => expect(panel.textContent).toContain('Saved revision 3'))
  change(panel, 0, '12')
  action(panel, 'save').click()
  await vi.waitFor(() => expect(panel.textContent).toContain('Could not save limits'))
  expect(input(panel, 0).value).toBe('12')
  expect(action(panel, 'save').disabled).toBe(false)
})
