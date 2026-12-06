// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest'
import { createAnnouncementPanel } from '@/ui/admin/announcementPanel'

afterEach(() => vi.restoreAllMocks())
describe('admin announcement composer', () => {
  it('displays the audience and retracts an announcement only after confirmation', async () => {
    const item = { id: 'b4311ce9-984a-4f0a-9158-1e7b91a0b307', title: 'Thanks', body: 'Enjoy!', sprayCans: 3, createdAt: 1800000000000, state: 'sent', audience: 9, delivered: 9 }
    const request = vi.fn().mockResolvedValueOnce({ audience: 9, items: [item] }).mockResolvedValueOnce(undefined).mockResolvedValueOnce({ audience: 9, items: [] })
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    const panel = createAnnouncementPanel(request, () => true)
    await panel.refresh()
    expect(panel.element.textContent).toContain('9 eligible players')
    expect(panel.element.textContent).toContain('3 spray cans per player')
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
  expect(request).toHaveBeenCalledTimes(1)
})
