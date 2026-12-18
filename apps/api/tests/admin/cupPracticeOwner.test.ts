import { afterEach, expect, it, vi } from 'vitest'
import { isCupPracticeOwner } from '../../src/admin/adminIdentity.js'

afterEach(() => vi.unstubAllEnvs())
it('allows only the configured owner when the admin audience and subject are valid', () => {
  vi.stubEnv('TRACKFORGE_ADMIN_GOOGLE_CLIENT_ID', 'admin-audience')
  vi.stubEnv('TRACKFORGE_ADMIN_GOOGLE_SUB', '123')
  expect(isCupPracticeOwner('123')).toBe(true)
  expect(isCupPracticeOwner('456')).toBe(false)
  vi.stubEnv('TRACKFORGE_ADMIN_GOOGLE_CLIENT_ID', '')
  expect(isCupPracticeOwner('123')).toBe(false)
  vi.stubEnv('TRACKFORGE_ADMIN_GOOGLE_CLIENT_ID', 'admin-audience')
  vi.stubEnv('TRACKFORGE_ADMIN_GOOGLE_SUB', 'bad-subject')
  expect(isCupPracticeOwner('bad-subject')).toBe(false)
})
