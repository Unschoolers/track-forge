// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { playerTechnicalDetails } from '@/ui/admin/playerTechnicalDetails'
import { createTechnicalExport } from '@/ui/admin/playerTechnicalExport'

const empty = { id: 20802, counts: { build: 0, finish: 0, win: 0, multiplayer: 0, ghost: 0 }, builtTracks: [], claimed: [] }

describe('technical player details', () => {
  it('summarizes empty quests and restores zero counts without raw data', () => {
    const panel = playerTechnicalDetails({ quests: { daily: empty, weekly: empty }, ownedOutfits: [] })
    expect(panel.querySelectorAll('.admin-technical-empty')).toHaveLength(2)
    const groups = Array.from(panel.querySelectorAll<HTMLElement>('.admin-technical-group'))
    expect(groups).toHaveLength(3)
    expect(groups.every(group => group.dataset.uiSurface === 'dense')).toBe(true)
    expect(panel.querySelector('.admin-technical-counters')).toBeNull()
    expect(panel.querySelector('pre')).toBeNull()
    const toggle = panel.querySelector<HTMLInputElement>('input')
    if (!toggle) throw new Error('Missing empty fields toggle')
    panel.setAttribute('open', '')
    document.body.append(panel)
    try {
      toggle.click()
      expect(toggle.checked).toBe(true)
      expect(panel.querySelectorAll('.admin-technical-counters')).toHaveLength(2)
      expect(panel.querySelector('.admin-technical-counters')?.textContent).toContain('Win races0')
      toggle.click()
      expect(toggle.checked).toBe(false)
      expect(panel.querySelector('.admin-technical-counters')).toBeNull()
      expect(panel.querySelectorAll('.admin-technical-empty')).toHaveLength(2)
    } finally {
      panel.remove()
    }
  })

  it('distinguishes missing values from zero and keeps nonempty counters', () => {
    const panel = playerTechnicalDetails({ quests: { daily: { ...empty, counts: { finish: 2, win: 0 } } } })
    expect(panel.querySelector('.admin-technical-counters')?.textContent).toContain('Finish races2')
    expect(panel.textContent).toContain('Not recorded')
    expect(panel.querySelector('.admin-technical-counters')?.textContent).not.toContain('Win races0')
  })

  it('reports successful and rejected clipboard operations', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    try {
      const progress = { userId: 'private-account', quests: { daily: empty } }
      const panel = playerTechnicalDetails(progress)
      const copy = panel.querySelector<HTMLButtonElement>('[data-action="admin-player-copy-technical"]')
      if (!copy) throw new Error('Missing copy action')
      copy.click()
      await vi.waitFor(() => expect(panel.textContent).toContain('Diagnostic data copied.'))
      expect(writeText).toHaveBeenCalledWith(createTechnicalExport(progress))
      writeText.mockRejectedValueOnce(new Error('Clipboard denied'))
      copy.click()
      await vi.waitFor(() => expect(panel.textContent).toContain('Could not copy diagnostic data.'))
    } finally { vi.unstubAllGlobals() }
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
