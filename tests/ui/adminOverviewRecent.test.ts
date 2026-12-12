// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { overviewRecent } from '@/ui/admin/overviewRecent'

const flush = async () => { await Promise.resolve(); await Promise.resolve() }

describe('admin overview recent summaries', () => {
  it('loads marketplace and announcements independently and shows at most three compact summaries', async () => {
    const request = vi.fn((route: string) => Promise.resolve(route === 'market'
      ? { items: Array.from({ length: 4 }, (_, index) => ({ name: `Track ${index}`, author: 'Driver', publishedAt: 1_700_000_000_000, shortCode: 'ABC12', score: 4, hidden: false })) }
      : { items: Array.from({ length: 4 }, (_, index) => ({ title: `Notice ${index}`, body: 'Private message content', createdAt: 1_700_000_000_000, sprayCans: 2, audience: 15, state: 'sent' })) }))
    const open = vi.fn()
    const panel = overviewRecent(request as never, open)
    await flush()

    expect(request).toHaveBeenCalledWith('market', { action: 'list' })
    expect(request).toHaveBeenCalledWith('inbox')
    expect(panel.querySelectorAll('.admin-overview-recent-row')).toHaveLength(6)
    expect(panel.textContent).toContain('ABC12 · 4 votes')
    expect(panel.textContent).toContain('15 eligible · 2 cans · sent')
    expect(panel.textContent).not.toContain('Private message content')
    expect(panel.textContent).not.toContain('Notice 3')
    panel.querySelector<HTMLButtonElement>('[data-action="admin-overview-recent-market"]')?.click()
    panel.querySelector<HTMLButtonElement>('[data-action="admin-overview-recent-announcements"]')?.click()
    expect(open.mock.calls).toEqual([['market'], ['announcements']])
  })

  it('keeps one request failure separate from the other section and presents accessible empty states', async () => {
    const request = vi.fn((route: string) => route === 'market'
      ? Promise.reject(new Error('Marketplace offline.'))
      : Promise.resolve({ items: [] }))
    const panel = overviewRecent(request as never, vi.fn())
    await flush()

    const statuses = panel.querySelectorAll('[role="alert"], [role="status"]')
    expect(statuses[0]?.textContent).toBe('Marketplace offline.')
    expect(statuses[0]?.getAttribute('role')).toBe('alert')
    expect(panel.textContent).toContain('No announcements yet.')
    expect(statuses[1]?.getAttribute('role')).toBe('status')
  })
})
