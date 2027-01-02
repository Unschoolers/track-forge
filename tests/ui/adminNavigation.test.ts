// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { createAdminNavigation } from '@/ui/admin/adminNavigation'

const destinations = [
  { id: 'overview', label: 'Overview', action: 'admin-overview' },
  { id: 'players', label: 'Players', action: 'admin-players' },
  { id: 'races', label: 'Race Inspector', action: 'admin-races' },
  { id: 'health', label: 'Health', action: 'admin-health' },
  { id: 'analytics', label: 'Activity', action: 'admin-analytics' },
  { id: 'market', label: 'Marketplace', action: 'admin-market' },
  { id: 'moderation', label: 'Moderation', action: 'admin-moderation' },
  { id: 'content', label: 'Content Studio', action: 'admin-content-studio' },
  { id: 'seasons', label: 'Season Studio', action: 'admin-season-studio' },
  { id: 'cups', label: 'Cup Studio', action: 'admin-cups' },
  { id: 'shop', label: 'Shop Studio', action: 'admin-shop-studio' },
  { id: 'announcements', label: 'Notifications', action: 'admin-notifications' },
] as const

describe('admin navigation', () => {
  it('renders grouped destinations and preserves action identifiers', () => {
    const navigation = createAdminNavigation(destinations, vi.fn())

    expect(navigation.element.getAttribute('aria-label')).toBe('Admin navigation')
    expect([...navigation.element.querySelectorAll('.admin-nav-group-title')].map(node => node.textContent)).toEqual([
      'Players', 'Live events', 'Content', 'Operations', 'Players', 'Live events', 'Content', 'Operations',
    ])
    for (const destination of destinations) {
      expect(navigation.element.querySelector(`[data-action="${destination.action}"]`)).not.toBeNull()
    }
    expect(navigation.element.querySelectorAll('.admin-nav-dock-link')).toHaveLength(3)
    expect(navigation.element.querySelector('.admin-nav-more')?.textContent).toBe('More')
  })

  it('opens destinations and marks the selected destination current', () => {
    const open = vi.fn()
    const navigation = createAdminNavigation(destinations, open)

    navigation.element.querySelector<HTMLButtonElement>('[data-action="admin-market"]')?.click()
    expect(open).toHaveBeenCalledWith('market')
    expect(navigation.element.querySelectorAll('[data-destination-id="market"][aria-current="page"]')).toHaveLength(2)
    expect(navigation.element.querySelectorAll('[aria-current="page"]')).toHaveLength(2)
    expect(navigation.element.querySelector('.admin-nav-more')?.hasAttribute('data-current')).toBe(true)

    navigation.select('overview')
    expect(navigation.element.querySelectorAll('[aria-current="page"]')).toHaveLength(2)
    expect(navigation.element.querySelector('.admin-nav-more')?.hasAttribute('data-current')).toBe(false)
  })

  it('makes all tools reachable across the dock and More and closes with Escape, restoring focus', () => {
    const navigation = createAdminNavigation(destinations, vi.fn())
    document.body.append(navigation.element)
    const more = navigation.element.querySelector<HTMLButtonElement>('.admin-nav-more')
    const panel = navigation.element.querySelector<HTMLElement>('.admin-nav-mobile-panel')

    more?.click()
    expect(panel?.hidden).toBe(false)
    expect(more?.getAttribute('aria-expanded')).toBe('true')
    const mobile = navigation.element.querySelectorAll<HTMLElement>('.admin-nav-mobile [data-destination-id]')
    expect([...mobile].map(item => item.dataset.destinationId).sort()).toEqual(destinations.map(item => item.id).sort())
    expect(document.activeElement).toBe(panel?.querySelector('.admin-nav-link'))

    panel?.querySelector('.admin-nav-link')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(panel?.hidden).toBe(true)
    expect(more?.getAttribute('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(more)
  })
})
