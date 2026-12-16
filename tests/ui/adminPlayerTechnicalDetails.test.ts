// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { playerTechnicalDetails } from '@/ui/admin/playerTechnicalDetails'
import { createTechnicalExport } from '@/ui/admin/playerTechnicalExport'

const empty = { id: 20802, counts: { build: 0, finish: 0, win: 0, multiplayer: 0, ghost: 0 }, builtTracks: [], claimed: [] }

describe('technical player details', () => {
  it('summarizes empty quests and restores zero counts without raw data', () => {
    const panel = playerTechnicalDetails({ quests: { daily: empty, weekly: empty }, ownedOutfits: [] })
    expect(panel.querySelectorAll('.admin-technical-empty')).toHaveLength(2)
    expect(panel.querySelector('.admin-technical-counters')).toBeNull()
    expect(panel.querySelector('pre')).toBeNull()
    panel.querySelector<HTMLInputElement>('input')?.click()
    expect(panel.querySelectorAll('.admin-technical-counters')).toHaveLength(2)
    expect(panel.querySelector('.admin-technical-counters')?.textContent).toContain('Win races0')
  })

  it('distinguishes missing values from zero and keeps nonempty counters', () => {
    const panel = playerTechnicalDetails({ quests: { daily: { ...empty, counts: { finish: 2, win: 0 } } } })
    expect(panel.querySelector('.admin-technical-counters')?.textContent).toContain('Finish races2')
    expect(panel.textContent).toContain('Not recorded')
    expect(panel.querySelector('.admin-technical-counters')?.textContent).not.toContain('Win races0')
  })

  it('allows only the documented export projection and materializes raw data on demand', async () => {
    const progress = { quests: { daily: { ...empty, builtTracks: ['private-track'], claimed: ['finish', 'private-claim'] } },
      userId: 'private-account', driverProgress: { totalXp: 0, mastery: {}, active: { token: 'private-ticket' } },
      seasonalProgress: [{ secret: 'private-secret' }] }
    const raw = createTechnicalExport(progress)
    expect(raw).not.toContain('private-')
    expect(raw).toContain('"builtTrackCount": 1')
    const panel = playerTechnicalDetails(progress)
    const disclosure = Array.from(panel.querySelectorAll('details')).find(item => item.querySelector('summary')?.textContent === 'Raw technical payload (sanitized)')
    expect(panel.querySelector('pre')).toBeNull()
    if (!disclosure) throw new Error('Missing raw disclosure')
    disclosure.open = true
    await vi.waitFor(() => expect(panel.querySelector('pre')?.textContent).toBe(raw))
  })
})
