import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vitest'
import { digest } from '../../src/tracks/trackBackup.js'
import { deletionPage, parseDeletionRequest, ownsCupRecord } from '../../src/account/accountDeletionContract.js'

describe('account deletion contract', () => {
  it('requires explicit confirmation and rejects a supplied identity', () => {
    expect(parseDeletionRequest({ confirm: true })).toBe(true)
    expect(parseDeletionRequest({ confirm: true, userId: '123' })).toBe(false)
    expect(parseDeletionRequest({ confirm: false })).toBe(false)
  })

  it('matches an old Cup result only by its exact account-specific hash', () => {
    const leaderboardId = 'a'.repeat(64)
    const row = { id: digest(JSON.stringify(['casual-cup-best', leaderboardId, '123'])), leaderboardId, kind: 'casual-cup-best' }
    expect(ownsCupRecord(row, '123')).toBe(true)
    expect(ownsCupRecord(row, '321')).toBe(false)
    expect(ownsCupRecord({ ...row, userId: '321' }, '123')).toBe(false)
  })

  it('renders a public action and a separate explicit confirmation after Google sign-in', () => {
    const html = deletionPage('123-example.apps.googleusercontent.com', 'exampleNonce')
    expect(html).toContain('<h1>Delete your Wheeligans account</h1>')
    expect(html).not.toContain('Track Forge')
    expect(html).toContain('Sign in with the Google account')
    expect(html).toContain('id="confirm-delete"')
    expect(html).toContain('https://accounts.google.com/gsi/client')
    expect(html).not.toContain('mailto:')
  })
})


it('only submits the browser request after sign-in and explicit form submission', async () => {
  const html = deletionPage('123-example.apps.googleusercontent.com', 'exampleNonce')
  const script = /<script nonce="exampleNonce">([\s\S]+?)<\/script>/.exec(html)?.[1]
  if (!script) throw new Error('Missing public deletion script.')
  let load: () => void = () => undefined
  let choose: (credentials: { credential: string }) => void = () => undefined
  let submit: (event: { preventDefault(): void }) => Promise<void> = async () => undefined
  const status = { textContent: '' }
  const idle = { hidden: false, addEventListener: () => undefined }
  const button = { disabled: false }
  const form = { hidden: true, addEventListener: (_event: string, listener: typeof submit) => { submit = listener } }
  const identity = { accounts: { id: {
    initialize: (options: { callback: typeof choose }) => { choose = options.callback },
    renderButton: () => undefined,
  } } }
  const requests: unknown[][] = []
  runInNewContext(script, {
    window: { google: identity, addEventListener: (_event: string, listener: typeof load) => { load = listener } },
    google: identity,
    document: { getElementById: (id: string) => (new Map<string, unknown>([['status', status], ['confirm-delete', button], ['delete-form', form], ['email-form', idle], ['code-form', idle], ['google-sign-in', idle]])).get(id) },
    location: { pathname: '/api/trackforge/account-deletion' },
    fetch: async (...args: unknown[]) => { requests.push(args); return { status: 202 } },
  })
  load()
  expect(form.hidden).toBe(true)
  await submit({ preventDefault() {} })
  expect(requests).toHaveLength(0)
  choose({ credential: 'synthetic-credential' })
  expect(form.hidden).toBe(false)
  expect(requests).toHaveLength(0)
  await submit({ preventDefault() {} })
  expect(form.hidden).toBe(true)
  expect(requests).toHaveLength(1)
  expect(requests[0]).toEqual(['/api/trackforge/account-deletion', {
    method: 'POST', credentials: 'omit',
    headers: { Authorization: 'Bearer synthetic-credential', 'Content-Type': 'application/json' },
    body: '{"confirm":true}',
  }])
  expect(status.textContent).toContain('Account deletion requested.')
})

it('verifies email in memory before explicit deletion confirmation', async () => {
  const html = deletionPage('123-example.apps.googleusercontent.com', 'exampleNonce')
  const script = /<script nonce="exampleNonce">([\s\S]+?)<\/script>/.exec(html)?.[1]
  if (!script) throw new Error('Missing public deletion script.')
  type Submit = (event: { preventDefault(): void }) => Promise<void>
  const listeners = new Map<string, Submit>()
  const elements = new Map<string, { hidden: boolean; disabled: boolean; value: string; textContent: string; addEventListener: (event: string, listener: Submit) => void }>()
  for (const id of ['status', 'delete-form', 'confirm-delete', 'email-form', 'code-form', 'email', 'code', 'google-sign-in', 'send-code', 'verify-code']) {
    elements.set(id, { hidden: ['delete-form', 'code-form'].includes(id), disabled: false, value: '', textContent: '',
      addEventListener: (_event, listener) => { listeners.set(id, listener) } })
  }
  const get = (id: string) => {
    const element = elements.get(id)
    if (!element) throw new Error('Missing element.')
    return element
  }
  const submit = async (id: string) => {
    const listener = listeners.get(id)
    if (!listener) throw new Error('Missing listener.')
    await listener({ preventDefault() {} })
  }
  let load: () => void = () => undefined
  const requests: { url: string; options: { headers: Record<string, string>; body: string } }[] = []
  runInNewContext(script, {
    window: { addEventListener: (_event: string, listener: typeof load) => { load = listener } },
    document: { getElementById: get }, location: { pathname: '/api/trackforge/account-deletion' },
    fetch: async (url: string, options: { headers: Record<string, string>; body: string }) => {
      requests.push({ url, options })
      return { ok: true, status: 202, json: async () => url.endsWith('/start')
        ? { challengeId: 'challenge' } : { accessToken: 'tf1a.synthetic', refreshToken: 'unused' } }
    },
  })
  load()
  get('email').value = 'test@example.com'
  await submit('email-form')
  get('code').value = '123456'
  await submit('code-form')
  expect(requests.map(r => [r.url, JSON.parse(r.options.body)])).toEqual([
    ['/api/trackforge/auth/email/start', { email: 'test@example.com', existingOnly: true }],
    ['/api/trackforge/auth/email/verify', { challengeId: 'challenge', code: '123456', existingOnly: true }],
  ])
  expect(get('delete-form').hidden).toBe(false)
  await submit('delete-form')
  expect(requests[2]?.options.headers.Authorization).toBe('Bearer tf1a.synthetic')
  expect(JSON.parse(requests[2]?.options.body ?? '{}')).toEqual({ confirm: true })
})
