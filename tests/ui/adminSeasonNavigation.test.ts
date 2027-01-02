// @vitest-environment jsdom
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { requireFixture } from '../fixtures/requireFixture'

const studio = { element: document.createElement('section'), suspend: vi.fn(), resume: vi.fn(), dispose: vi.fn() }
const createSeasonSimulator = vi.fn(() => studio)
const send = vi.fn(async () => Response.json({ items: [], total: 0, needsReview: 0 }))
const button = (action: string) => requireFixture(document.querySelector<HTMLButtonElement>(`[data-action="${action}"]`))

beforeAll(async () => {
  vi.resetModules()
  const { AdminSessionClient } = await import('@/ui/admin/adminSessionClient')
  localStorage.setItem('wheeligans:admin:shortcuts', JSON.stringify(['seasons']))
  vi.doMock('@/ui/admin/seasonStudio/panel', () => ({ createSeasonSimulator }))
  vi.stubEnv('VITE_TRACKFORGE_ADMIN_GOOGLE_CLIENT_ID', 'owner')
  vi.stubEnv('VITE_TRACKFORGE_ADMIN_API_URL', 'https://admin.example')
  vi.spyOn(AdminSessionClient.prototype, 'restore').mockResolvedValue(true)
  vi.spyOn(AdminSessionClient.prototype, 'token').mockResolvedValue('owner')
  vi.spyOn(AdminSessionClient.prototype, 'logout').mockResolvedValue()
  vi.stubGlobal('fetch', send)
  document.body.innerHTML = '<div id="app"></div>'
  await import('@/ui/admin/main')
  await vi.waitFor(() => expect(document.querySelector('.admin-status')?.textContent).toContain('Updated'))
})

afterAll(() => {
  localStorage.removeItem('wheeligans:admin:shortcuts')
  vi.doUnmock('@/ui/admin/seasonStudio/panel')
  vi.resetModules()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  document.body.replaceChildren()
})

it('keeps Season Studio local across tab changes and discards it when the owner signs out', async () => {
  expect(createSeasonSimulator).not.toHaveBeenCalled()
  send.mockClear()

  button('admin-overview-seasons').click()
  expect(studio.element.isConnected).toBe(true)
  expect(button('admin-refresh').hidden).toBe(false)
  await vi.waitFor(() => expect(document.querySelector('[data-action="admin-season-retry"]')).toBeTruthy())
  expect(studio.element.closest<HTMLElement>(".season-simulation")?.hidden).toBe(true)
  button('admin-season-view-2').click()
  expect(studio.element.closest<HTMLElement>(".season-simulation")?.hidden).toBe(false)
  expect(studio.resume).toHaveBeenCalledOnce()
  expect(button('admin-refresh').hidden).toBe(true)
  send.mockClear()
  document.dispatchEvent(new Event('visibilitychange'))
  await Promise.resolve()
  expect(send).not.toHaveBeenCalled()

  button('admin-overview').click()
  expect(studio.suspend).toHaveBeenCalledOnce()
  button('admin-season-studio').click()
  expect(createSeasonSimulator).toHaveBeenCalledOnce()
  expect(studio.element.isConnected).toBe(true)
  button('admin-signout').click()
  await vi.waitFor(() => expect(studio.dispose).toHaveBeenCalledOnce())
  button('admin-season-studio').click()
  expect(studio.element.isConnected).toBe(false)
  expect(createSeasonSimulator).toHaveBeenCalledOnce()
})
