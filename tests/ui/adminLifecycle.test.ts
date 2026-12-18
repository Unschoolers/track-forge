// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { AdminDecisionFeedback, AdminPanelCache } from '@/ui/admin/lifecycle'

describe('admin panel lifecycle', () => {
  it('reuses detached panels so local form state survives navigation', () => {
    const cache = new AdminPanelCache<'players' | 'races', HTMLElement>()
    let creations = 0
    const create = () => {
      creations++
      const panel = document.createElement('section')
      const field = document.createElement('input')
      field.value = 'saved search'
      panel.append(field)
      return panel
    }

    const players = cache.get('players', create)
    players.remove()
    expect(cache.get('players', create)).toBe(players)
    expect(players.querySelector('input')?.value).toBe('saved search')
    expect(creations).toBe(1)
  })

  it('refreshing Race Inspector leaves the Players panel cached', () => {
    const cache = new AdminPanelCache<'players' | 'races', HTMLElement>()
    const players = document.createElement('section')
    const races = document.createElement('section')
    cache.get('players', () => players)
    cache.get('races', () => races)

    cache.delete('races')

    expect(cache.get('players', () => document.createElement('div'))).toBe(players)
    expect(cache.get('races', () => document.createElement('article'))).not.toBe(races)
  })


})

describe('moderation decision feedback', () => {
  it('retains action outcomes through queue refresh and reports refresh failures too', () => {
    const feedback = new AdminDecisionFeedback()
    feedback.set('Decision saved.')
    expect(feedback.current).toBe('Decision saved.')
    expect(feedback.queueRefreshFailure('Network unavailable.')).toBe('Decision saved. Queue refresh failed: Network unavailable.')

    feedback.set('Revision changed; retry review.')
    expect(feedback.queueRefreshFailure('Queue unavailable.')).toBe('Revision changed; retry review. Queue refresh failed: Queue unavailable.')
  })

  it('uses the queue refresh error when there is no pending action feedback', () => {
    const feedback = new AdminDecisionFeedback()
    expect(feedback.queueRefreshFailure('Queue unavailable.')).toBe('Queue unavailable.')
  })
})
