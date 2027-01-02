// @vitest-environment jsdom
import { adminDialogs } from '@/ui/admin/adminDialog'
import { describe, it, expect, vi, afterEach } from 'vitest'
import { createAnnouncementPanel } from '@/ui/admin/announcementPanel'

afterEach(() => { vi.restoreAllMocks(); document.body.replaceChildren() })
describe('admin announcement composer', () => {
  it('displays the audience and retracts an announcement only after confirmation', async () => {
    const item = { id: 'b4311ce9-984a-4f0a-9158-1e7b91a0b307', title: 'Thanks', body: 'Enjoy!', sprayCans: 3, createdAt: 1800000000000, state: 'sent', audience: 9, delivered: 0 }
    const request = vi.fn().mockResolvedValueOnce({ audience: 9, items: [item] }).mockResolvedValueOnce(undefined).mockResolvedValueOnce({ audience: 9, items: [] })
    const confirm = vi.spyOn(adminDialogs, 'confirm').mockResolvedValue(false)
    const panel = createAnnouncementPanel(request, () => true)
    await panel.refresh()
    expect(panel.element.textContent).toContain('9 eligible players')
    expect(panel.element.textContent).toContain('3 spray cans per player')
    expect(panel.element.querySelector('.admin-announcement-history h2')?.textContent).toBe('Announcement history')
    expect(panel.element.textContent).toContain('Published · 9 eligible')
    panel.element.querySelector<HTMLElement>('.admin-announcement-row-summary')?.click()
    panel.element.querySelector<HTMLButtonElement>('[data-action="admin-announcement-delete"]')?.click()
    expect(request).toHaveBeenCalledTimes(1)
    confirm.mockResolvedValue(true)
    panel.element.querySelector<HTMLButtonElement>('[data-action="admin-announcement-delete"]')?.click()
    await vi.waitFor(() => expect(panel.element.textContent).toContain('Announcement deleted.'))
    expect(request).toHaveBeenCalledWith({ action: 'retract', id: item.id })
  })
})

it('shows a brief disclosure row and preserves the full bilingual message on expansion', async () => {
  const body = `${'Discover the next Cup round and its featured courses. '.repeat(3)}\n\nDécouvrez la prochaine manche et les circuits en vedette.`
  const item = { id: 'b4311ce9-984a-4f0a-9158-1e7b91a0b307', title: 'Cup update', body, sprayCans: 0,
    createdAt: 1800000000000, state: 'sent', audience: 7, delivered: 0 }
  const request = vi.fn().mockResolvedValue({ audience: 7, items: [item] })
  const panel = createAnnouncementPanel(request, () => true)
  await panel.refresh()
  const row = panel.element.querySelector<HTMLDetailsElement>('.admin-announcement-disclosure')
  const summary = row?.querySelector('summary')
  if (!row || !summary) throw new Error('Missing announcement disclosure')
  expect(row.open).toBe(false)
  expect(summary.textContent).toContain('Cup update')
  expect(summary.textContent).toContain('Published · 7 eligible')
  expect(summary.textContent).toContain('featured courses')
  expect(summary.textContent).not.toContain('Découvrez')
  expect(summary.querySelector('button, details')).toBeNull()
  summary.click()
  expect(row.open).toBe(true)
  expect(row.querySelector('.admin-announcement-history-body')?.textContent).toBe(body)
  expect(row.querySelector('[data-action="admin-announcement-edit"]')).not.toBeNull()
  expect(row.querySelector('[data-action="admin-announcement-delete"]')).not.toBeNull()
  expect(request).toHaveBeenCalledOnce()
})

it('keeps the composer closed by default and previews message and gift without sending', async () => {
  const request = vi.fn().mockResolvedValue({ audience: 5, items: [] })
  const panel = createAnnouncementPanel(request, () => true)
  await panel.refresh()
  const compose = panel.element.querySelector<HTMLElement>('.admin-announcement-compose')
  if (!compose) throw new Error('Missing announcement composer')
  expect(compose.hidden).toBe(true)
  panel.element.querySelector<HTMLButtonElement>('[data-action="admin-announcements-new"]')?.click()
  expect(compose.hidden).toBe(false)
  const title = compose.querySelector<HTMLInputElement>('input:not([type="number"])')
  const body = compose.querySelector<HTMLTextAreaElement>('textarea')
  const cans = compose.querySelector<HTMLInputElement>('input[type="number"]')
  if (!title || !body || !cans) throw new Error('Missing composer fields')
  title.value = 'Race weekend'
  body.value = 'Enjoy the Cup!'
  cans.value = '2'
  for (const field of [title, body, cans]) field.dispatchEvent(new Event('input'))
  const preview = compose.querySelector('.admin-message-preview')?.textContent
  expect(preview).toContain('Race weekend')
  expect(preview).toContain('Enjoy the Cup!')
  expect(preview).toContain('2 random spray cans')
  expect(compose.querySelector('.admin-announcement-fields')).not.toBeNull()
  expect(panel.element.querySelector<HTMLElement>('.admin-announcement-browse')?.hidden).toBe(true)
  expect(request).toHaveBeenCalledTimes(1)
})

it('returns from the dedicated composer only after confirming discard of a changed draft', async () => {
  const confirm = vi.spyOn(adminDialogs, 'confirm').mockResolvedValue(false)
  const request = vi.fn().mockResolvedValue({ audience: 5, items: [] })
  const panel = createAnnouncementPanel(request, () => true)
  document.body.append(panel.element)
  await panel.refresh()
  const history = panel.element.querySelector<HTMLElement>('.admin-announcement-browse')
  const compose = panel.element.querySelector<HTMLElement>('.admin-announcement-compose')
  const title = compose?.querySelector('input')
  const back = compose?.querySelector<HTMLButtonElement>('[data-action="admin-announcements-close"]')
  if (!history || !compose || !title || !back) throw new Error('Missing announcement navigation')
  history.querySelector<HTMLButtonElement>('[data-action="admin-announcements-new"]')?.click()
  expect(history.hidden).toBe(true)
  expect(document.activeElement).toBe(compose.querySelector('h2'))
  title.value = 'Draft'
  back.click()
  expect(confirm).toHaveBeenCalledWith('Discard this draft?', expect.any(String))
  expect(history.hidden).toBe(true)
  expect(title.value).toBe('Draft')
  confirm.mockResolvedValue(true)
  back.click()
  await vi.waitFor(() => expect(history.hidden).toBe(false))
  expect(compose.hidden).toBe(true)
  expect(title.value).toBe('')
  expect(document.activeElement).toBe(history.querySelector('h2'))
  expect(request).toHaveBeenCalledOnce()
})

it('keeps confirmed deletion available in the composer after an uncertain send', async () => {
  const confirm = vi.spyOn(adminDialogs, 'confirm').mockResolvedValue(true)
  const request = vi.fn().mockResolvedValueOnce({ audience: 5, items: [] }).mockRejectedValueOnce(new Error('No response.'))
  const panel = createAnnouncementPanel(request, () => true)
  await panel.refresh()
  panel.element.querySelector<HTMLButtonElement>('[data-action="admin-announcements-new"]')?.click()
  const title = panel.element.querySelector<HTMLInputElement>('.admin-announcement-input')
  const body = panel.element.querySelector<HTMLTextAreaElement>('textarea')
  const retract = panel.element.querySelector<HTMLButtonElement>('[data-action="admin-announcement-delete-pending"]')
  if (!title || !body || !retract) throw new Error('Missing pending announcement controls')
  title.value = 'Cup update'
  body.value = 'Join the next round.'
  panel.element.querySelector<HTMLButtonElement>('[data-action="admin-announcements-send"]')?.click()
  await vi.waitFor(() => expect(panel.element.textContent).toContain('Unable to send.'))
  expect(retract.hidden).toBe(true)
  const id = request.mock.calls[1]?.[0]?.id
  request.mockResolvedValueOnce({ audience: 5, items: [{ id, title: title.value, body: body.value, sprayCans: 0,
    createdAt: 1800000000000, state: 'sending', audience: 5, delivered: 0 }] })
  await panel.refresh()
  expect(retract.hidden).toBe(false)
  confirm.mockResolvedValue(false)
  retract.click()
  expect(request).toHaveBeenCalledTimes(3)
  confirm.mockResolvedValue(true)
  request.mockResolvedValueOnce(undefined).mockResolvedValueOnce({ audience: 5, items: [] })
  retract.click()
  await vi.waitFor(() => expect(panel.element.textContent).toContain('Announcement deleted.'))
  expect(request).toHaveBeenCalledWith({ action: 'retract', id })
  expect(panel.element.querySelector<HTMLElement>('.admin-announcement-browse')?.hidden).toBe(false)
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
    const confirm = vi.spyOn(adminDialogs, 'confirm').mockResolvedValue(true)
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
    const confirm = vi.spyOn(adminDialogs, 'confirm').mockResolvedValue(true)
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

describe('live challenge announcements', () => {
  const challenge = {
    objective: 'finish' as const, car: 'red' as const, target: 10, durationHours: 72,
    rewardColor: 'gold' as const, rewardCount: 1,
  }
  const item = {
    id: 'b4311ce9-984a-4f0a-9158-1e7b91a0b307', title: 'Red Fury', body: 'Take on the challenge.',
    sprayCans: 0, createdAt: 1800000000000, state: 'sent' as const, audience: 5, delivered: 5, challenge,
  }

  it('previews the shared Red Fury definition and validates challenge fields inline', async () => {
    const request = vi.fn().mockResolvedValue({ audience: 5, items: [] })
    const panel = createAnnouncementPanel(request, () => true)
    await panel.refresh()
    panel.element.querySelector<HTMLButtonElement>('[data-action="admin-announcements-new"]')?.click()
    const enabled = panel.element.querySelector<HTMLInputElement>('#admin-live-challenge-enabled')
    const fieldset = panel.element.querySelector<HTMLFieldSetElement>('.admin-live-challenge-fields')
    if (!enabled || !fieldset) throw new Error('Missing live challenge controls')
    expect(fieldset.hidden).toBe(true)
    enabled.checked = true
    enabled.dispatchEvent(new Event('change', { bubbles: true }))
    expect(fieldset.hidden).toBe(false)
    expect(panel.element.textContent).toContain('Finish 10 races with Red car within 72 hours.')
    expect(panel.element.textContent).toContain('1 guaranteed Super rare Gold paint can.')
    expect(panel.element.textContent).toContain('random spray cans cannot be combined')
    const target = panel.element.querySelector<HTMLInputElement>('[aria-label="Race target"]')
    if (!target) throw new Error('Missing race target')
    target.value = '0'
    target.dispatchEvent(new Event('input', { bubbles: true }))
    expect(target.getAttribute('aria-invalid')).toBe('true')
    expect(target.parentElement?.querySelector('.admin-announcement-field-error')?.textContent).toContain('1 to 100')
    expect(request).toHaveBeenCalledTimes(1)
  })

  it('publishes the typed challenge snapshot with no random cans', async () => {
    const request = vi.fn()
      .mockResolvedValueOnce({ audience: 5, items: [] })
      .mockResolvedValueOnce({ ...item, state: 'sent', delivered: 0 })
      .mockResolvedValueOnce({ audience: 5, items: [item] })
    vi.spyOn(adminDialogs, 'confirm').mockResolvedValue(true)
    const panel = createAnnouncementPanel(request, () => true)
    await panel.refresh()
    panel.element.querySelector<HTMLButtonElement>('[data-action="admin-announcements-new"]')?.click()
    const title = panel.element.querySelector<HTMLInputElement>('.admin-announcement-input')
    const message = panel.element.querySelector<HTMLTextAreaElement>('textarea')
    const enabled = panel.element.querySelector<HTMLInputElement>('#admin-live-challenge-enabled')
    if (!title || !message || !enabled) throw new Error('Missing live challenge composer fields')
    title.value = 'Red Fury'
    message.value = 'Take on the challenge.'
    enabled.checked = true
    enabled.dispatchEvent(new Event('change', { bubbles: true }))
    panel.element.querySelector<HTMLButtonElement>('[data-action="admin-announcements-send"]')?.click()
    await vi.waitFor(() => expect(panel.element.textContent).toContain('Published for 5 eligible players.'))
    expect(request).toHaveBeenNthCalledWith(2, expect.objectContaining({
      action: 'send', title: 'Red Fury', body: 'Take on the challenge.', sprayCans: 0, challenge,
    }))
  })

  it('keeps sent challenge rules read-only when editing announcement text', async () => {
    const request = vi.fn()
      .mockResolvedValueOnce({ audience: 5, items: [item] })
      .mockResolvedValueOnce(item)
      .mockResolvedValueOnce({ audience: 5, items: [item] })
    const panel = createAnnouncementPanel(request, () => true)
    await panel.refresh()
    panel.element.querySelector<HTMLElement>('.admin-announcement-row-summary')?.click()
    panel.element.querySelector<HTMLButtonElement>('[data-action="admin-announcement-edit"]')?.click()
    const enabled = panel.element.querySelector<HTMLInputElement>('#admin-live-challenge-enabled')
    const fieldset = panel.element.querySelector<HTMLFieldSetElement>('.admin-live-challenge-fields')
    const send = panel.element.querySelector<HTMLButtonElement>('[data-action="admin-announcements-send"]')
    const title = panel.element.querySelector<HTMLInputElement>('.admin-announcement-input')
    if (!enabled || !fieldset || !send || !title) throw new Error('Missing edit controls')
    expect(enabled.checked).toBe(true)
    expect(enabled.disabled).toBe(true)
    expect(fieldset.disabled).toBe(true)
    expect(panel.element.querySelector<HTMLElement>('.admin-announcement-browse')?.hidden).toBe(true)
    expect(panel.element.querySelector<HTMLButtonElement>('[data-action="admin-announcement-cancel-edit"]')?.hidden).toBe(false)
    title.value = 'Updated Red Fury'
    title.dispatchEvent(new Event('input', { bubbles: true }))
    send.click()
    await vi.waitFor(() => expect(panel.element.textContent).toContain('Announcement updated for everyone.'))
    expect(request).toHaveBeenNthCalledWith(2, expect.objectContaining({
      action: 'edit', id: item.id, title: 'Updated Red Fury', body: item.body, previousTitle: item.title, previousBody: item.body,
    }))
    expect(request.mock.calls[1]?.[0]).not.toHaveProperty('challenge')
    expect(panel.element.querySelector<HTMLElement>('.admin-announcement-browse')?.hidden).toBe(false)
  })

  it('freezes a challenge draft after a failed send and retries the same definition', async () => {
    const request = vi.fn()
      .mockResolvedValueOnce({ audience: 5, items: [] })
      .mockRejectedValueOnce(new Error('network unavailable'))
      .mockResolvedValueOnce({ ...item, state: 'sent', delivered: 0 })
      .mockResolvedValueOnce({ audience: 5, items: [item] })
    vi.spyOn(adminDialogs, 'confirm').mockResolvedValue(true)
    const panel = createAnnouncementPanel(request, () => true)
    await panel.refresh()
    panel.element.querySelector<HTMLButtonElement>('[data-action="admin-announcements-new"]')?.click()
    const title = panel.element.querySelector<HTMLInputElement>('.admin-announcement-input')
    const message = panel.element.querySelector<HTMLTextAreaElement>('textarea')
    const enabled = panel.element.querySelector<HTMLInputElement>('#admin-live-challenge-enabled')
    const send = panel.element.querySelector<HTMLButtonElement>('[data-action="admin-announcements-send"]')
    if (!title || !message || !enabled || !send) throw new Error('Missing live challenge composer fields')
    title.value = 'Red Fury'
    message.value = 'Take on the challenge.'
    enabled.checked = true
    enabled.dispatchEvent(new Event('change', { bubbles: true }))
    send.click()
    await vi.waitFor(() => expect(panel.element.textContent).toContain('Unable to send. network unavailable'))
    expect(enabled.disabled).toBe(true)
    expect(panel.element.querySelector<HTMLButtonElement>('[data-action="admin-announcements-close"]')?.disabled).toBe(true)
    expect(panel.element.querySelector<HTMLSelectElement>('[aria-label="Required car"]')?.disabled).toBe(true)
    send.click()
    await vi.waitFor(() => expect(panel.element.textContent).toContain('Published for 5 eligible players.'))
    expect(request).toHaveBeenNthCalledWith(3, expect.objectContaining({
      action: 'send', challenge, sprayCans: 0,
    }))
    expect(request.mock.calls[1]?.[0]).toMatchObject({ id: expect.any(String), challenge })
    expect(request.mock.calls[2]?.[0]).toEqual(request.mock.calls[1]?.[0])
  })
})
