import { expect, it, vi } from 'vitest'
import { TRACKFORGE_API_BASE } from '@/infrastructure/apiBase'
import { BROWSER_GAME_ORIGIN, playOnlineAction } from '@/infrastructure/browserGame'
import { MODEL_URL } from '@/infrastructure/dialogue/modelCache'
import site from '../../config/staticwebapp.config.json'
import { FIREBASE_WEB_SDK, WEB_PUSH_WORKER } from '@/infrastructure/notifications/webPushConfig'

it('keeps sign-in out of frames and limits connections to the API, messaging and pinned model delivery', () => {
  const policy = site.globalHeaders['Content-Security-Policy'].split('; ')
  expect(policy).toContain("frame-ancestors 'none'")
  expect(policy).toContain(`script-src 'self' 'wasm-unsafe-eval' ${FIREBASE_WEB_SDK}`)
  expect(policy).toContain("worker-src 'self' blob:")
  expect(site.globalHeaders['Content-Security-Policy']).not.toContain("'unsafe-eval'")
  expect(MODEL_URL).toMatch(/^https:\/\/huggingface\.co\/bartowski\/SmolLM2-135M-Instruct-GGUF\/resolve\/[a-f0-9]{40}\/SmolLM2-135M-Instruct-Q4_K_M\.gguf$/)
  expect(policy).toContain("font-src 'self' data:")
  expect(policy).toContain(`connect-src 'self' data: blob: ${new URL(TRACKFORGE_API_BASE).origin} https://firebaseinstallations.googleapis.com https://fcmregistrations.googleapis.com ${MODEL_URL} https://us.aws.cdn.hf.co`)
  expect(site.routes).toContainEqual({ route: WEB_PUSH_WORKER, headers: { 'Cache-Control': 'no-cache' } })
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
