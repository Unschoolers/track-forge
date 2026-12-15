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
    expect(html).toContain('Delete your Track Forge account')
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
    document: { getElementById: (id: string) => (new Map<string, unknown>([['status', status], ['confirm-delete', button], ['delete-form', form]])).get(id) },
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
