// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest'
import { createAnnouncementPanel } from '@/ui/admin/announcementPanel'

afterEach(() => vi.restoreAllMocks())
describe('admin announcement composer', () => {
  it('displays the audience and retracts an announcement only after confirmation', async () => {
    const item = { id: 'b4311ce9-984a-4f0a-9158-1e7b91a0b307', title: 'Thanks', body: 'Enjoy!', sprayCans: 3, createdAt: 1800000000000, state: 'sent', audience: 9, delivered: 0 }
    const request = vi.fn().mockResolvedValueOnce({ audience: 9, items: [item] }).mockResolvedValueOnce(undefined).mockResolvedValueOnce({ audience: 9, items: [] })
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    const panel = createAnnouncementPanel(request, () => true)
    await panel.refresh()
    expect(panel.element.textContent).toContain('9 eligible players')
    expect(panel.element.textContent).toContain('3 spray cans per player')
    expect(panel.element.querySelector('.admin-announcement-history h2')?.textContent).toBe('Announcement history')
    expect(panel.element.textContent).toContain('Published · 9 eligible')
    panel.element.querySelector<HTMLButtonElement>('[data-action="admin-announcement-delete"]')?.click()
    expect(request).toHaveBeenCalledTimes(1)
    confirm.mockReturnValue(true)
    panel.element.querySelector<HTMLButtonElement>('[data-action="admin-announcement-delete"]')?.click()
    await vi.waitFor(() => expect(panel.element.textContent).toContain('Announcement deleted.'))
    expect(request).toHaveBeenCalledWith({ action: 'retract', id: item.id })
  })
})

it('keeps the composer closed by default and previews message and gift without sending', async () => {
  const request = vi.fn().mockResolvedValue({ audience: 5, items: [] })
  const panel = createAnnouncementPanel(request, () => true)
  await panel.refresh()
  const compose = panel.element.querySelector<HTMLElement>('.admin-case')
  expect(compose?.hidden).toBe(true)
  panel.element.querySelector<HTMLButtonElement>('[data-action="admin-announcements-new"]')?.click()
  expect(compose?.hidden).toBe(false)
  const title = compose?.querySelector<HTMLInputElement>('input:not([type="number"])')
  const body = compose?.querySelector<HTMLTextAreaElement>('textarea')
  const cans = compose?.querySelector<HTMLInputElement>('input[type="number"]')
  if (!title || !body || !cans) throw new Error('Missing composer fields')
  title.value = 'Race weekend'
  body.value = 'Enjoy the Cup!'
  cans.value = '2'
  for (const field of [title, body, cans]) field.dispatchEvent(new Event('input'))
  const preview = compose?.querySelector('.admin-message-preview')
  expect(preview?.textContent).toContain('Race weekend')
  expect(preview?.textContent).toContain('Enjoy the Cup!')
  expect(preview?.textContent).toContain('2 random spray cans')
  expect(compose?.querySelector('.admin-announcement-fields')).not.toBeNull()
  expect(panel.element.querySelector('.admin-announcement-history')).not.toBeNull()
  expect(request).toHaveBeenCalledTimes(1)
})

describe('announcement submission validation', () => {
  async function openComposer() {
    const request = vi.fn().mockResolvedValue({ audience: 5, items: [] })
    const panel = createAnnouncementPanel(request, () => true)
    await panel.refresh()
    const open = panel.element.querySelector<HTMLButtonElement>('[data-action="admin-announcements-new"]')
    open?.click()
    const compose = panel.element.querySelector<HTMLElement>('.admin-case')
    const title = compose?.querySelector<HTMLInputElement>('input:not([type="number"])')
    const body = compose?.querySelector<HTMLTextAreaElement>('textarea')
    const cans = compose?.querySelector<HTMLInputElement>('input[type="number"]')
    const send = compose?.querySelector<HTMLButtonElement>('[data-action="admin-announcements-send"]')
    if (!compose || !title || !body || !cans || !send) throw new Error('Missing composer fields')
    title.value = 'Thanks'
    return { request, panel, compose, title, body, cans, send }
  }

  it('explains the invalid 300-can reward and missing message next to the submit button', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    const { request, compose, body, cans, send } = await openComposer()
    cans.value = '300'
    cans.dispatchEvent(new Event('input'))
    expect(compose.querySelector('.admin-message-preview')?.textContent).toContain('Invalid reward')
    expect(cans.getAttribute('aria-invalid')).toBe('true')
    expect(cans.parentElement?.querySelector('.admin-announcement-field-error')?.textContent).toContain('0–100')
    send.click()
    const status = compose.querySelector('[role="status"]')
    expect(status?.classList.contains('admin-announcement-error-summary')).toBe(true)
    expect(status?.textContent).toContain('Cannot send announcement.')
    expect(body.getAttribute('aria-invalid')).toBe('true')
    expect(status?.textContent).toContain('Enter a message.')
    expect(status?.textContent).toContain('0–100 whole spray cans')
    expect(status?.nextElementSibling?.contains(send)).toBe(true)
    expect(confirm).not.toHaveBeenCalled()
    expect(request).toHaveBeenCalledTimes(1)
    cans.value = '100'
    body.value = 'Enjoy!'
    for (const field of [cans, body]) field.dispatchEvent(new Event('input'))
    expect(cans.hasAttribute('aria-invalid')).toBe(false)
    expect(body.hasAttribute('aria-invalid')).toBe(false)
    expect(status?.textContent).toBe('')
    expect(status?.classList.contains('admin-announcement-error-summary')).toBe(false)
  })

  it.each(['', '100'])('allows a valid message with optional reward quantity "%s"', async (quantity) => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    const { request, panel, compose, body, cans, send } = await openComposer()
    body.value = 'Enjoy!'
    cans.value = quantity
    request.mockResolvedValueOnce({
      id: 'b4311ce9-984a-4f0a-9158-1e7b91a0b307', title: 'Thanks', body: 'Enjoy!',
      sprayCans: Number(quantity), createdAt: 1800000000000, state: 'sent', audience: 5, delivered: 0,
    })
    send.click()
    await vi.waitFor(() => expect(panel.element.textContent).toContain('Published for 5 eligible players.'))
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(request).toHaveBeenCalledWith(expect.objectContaining({
      action: 'send', title: 'Thanks', body: 'Enjoy!', sprayCans: Number(quantity),
    }))
    expect(compose.hidden).toBe(true)
    expect(panel.element.querySelector('[role="status"]')?.closest('.admin-case')).toBeNull()
  })
})
