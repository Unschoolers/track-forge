import { expect, it, vi } from 'vitest'
import { TRACKFORGE_API_BASE } from '@/infrastructure/apiBase'
import { BROWSER_GAME_ORIGIN, playOnlineAction } from '@/infrastructure/browserGame'
import site from '../../config/staticwebapp.config.json'

it('keeps the standalone sign-in page out of frames and limits remote connections to the game API', () => {
  const policy = site.globalHeaders['Content-Security-Policy'].split('; ')
  expect(policy).toContain("frame-ancestors 'none'")
  expect(policy).toContain("script-src 'self'")
  expect(policy).toContain("font-src 'self' data:")
  expect(policy).toContain(`connect-src 'self' data: blob: ${new URL(TRACKFORGE_API_BASE).origin}`)
  expect(site.globalHeaders['Cross-Origin-Opener-Policy']).toBe('same-origin')
})

it('launches the pinned game from an itch upload without exposing its opener or referrer', () => {
  const open = vi.fn()
  const launch = playOnlineAction('https://html-classic.itch.zone', open)
  expect(launch).toBeTypeOf('function')
  expect(open).not.toHaveBeenCalled()
  launch?.()
  expect(open).toHaveBeenCalledWith(BROWSER_GAME_ORIGIN, '_blank', 'noopener,noreferrer')
  expect(BROWSER_GAME_ORIGIN).toBe('https://wheeligans.whatfees.ca')
})

it.each([
  'http://html-classic.itch.zone',
  'https://html-classic.itch.zone.example.com',
  'http://tauri.localhost',
  'https://trackforge.local',
  'https://localhost',
  BROWSER_GAME_ORIGIN,
])('does not offer an external launcher on %s', origin => {
  expect(playOnlineAction(origin, vi.fn())).toBeUndefined()
})
