// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { AdminDecisionFeedback, AdminPanelCache, shouldLoadFeatureLab } from '@/ui/admin/lifecycle'

describe('admin panel lifecycle', () => {
  it('reuses detached panels so local form and simulation state survives navigation', () => {
    const cache = new AdminPanelCache<'players' | 'lab', HTMLElement>()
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

  it('refreshing Feature Lab leaves the Players panel cached', () => {
    const cache = new AdminPanelCache<'players' | 'lab', HTMLElement>()
    const players = document.createElement('section')
    const lab = document.createElement('section')
    cache.get('players', () => players)
    cache.get('lab', () => lab)

    cache.delete('lab')

    expect(cache.get('players', () => document.createElement('div'))).toBe(players)
    expect(cache.get('lab', () => document.createElement('article'))).not.toBe(lab)
  })

  it('reloads Feature Lab only before initial data or on explicit refresh', () => {
    expect(shouldLoadFeatureLab(false, false)).toBe(true)
    expect(shouldLoadFeatureLab(true, false)).toBe(false)
    expect(shouldLoadFeatureLab(true, true)).toBe(true)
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
