import { describe, expect, it } from 'vitest'
import { AdminNavigationCoordinator } from '@/ui/admin/navigationCoordinator'

describe('admin navigation coordinator', () => {
  it('allows navigation while a request is pending and rejects its stale result', () => {
    const navigation = new AdminNavigationCoordinator<'overview' | 'market'>('overview')
    const pendingOverview = navigation.begin()

    expect(navigation.select('market')).toBe(true)
    expect(navigation.current).toBe('market')
    expect(navigation.isCurrent('overview', pendingOverview)).toBe(false)
  })

  it('invalidates older refreshes on the same destination', () => {
    const navigation = new AdminNavigationCoordinator('health')
    const firstRefresh = navigation.begin()
    const secondRefresh = navigation.begin()

    expect(navigation.isCurrent('health', firstRefresh)).toBe(false)
    expect(navigation.isCurrent('health', secondRefresh)).toBe(true)
  })
})
