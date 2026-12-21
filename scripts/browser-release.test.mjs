import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rmdir, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { stageBrowserRelease, verifyBrowserCompatibility, verifyBrowserRelease } from './browser-release.mjs'

const commit = 'a'.repeat(40)
const otherCommit = 'b'.repeat(40)
const page = '<!doctype html><title>Wheeligans</title>\n'
const origin = 'https://wheeligans.whatfees.ca'
const { globalHeaders } = JSON.parse(await readFile(new URL('../config/staticwebapp.config.json', import.meta.url), 'utf8'))

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'wheeligans-release-'))
  t.after(async () => {
    for (const name of await readdir(directory)) await unlink(join(directory, name))
    await rmdir(directory)
  })
  await writeFile(join(directory, 'index.html'), page)
  return directory
}

function hosted(version, { sha = commit, html = page, headers = globalHeaders } = {}) {
  return async (url, options) => {
    assert.equal(options.redirect, 'error')
    assert.equal(options.cache, 'no-store')
    assert.equal(new URL(url).origin, origin)
    switch (new URL(url).pathname) {
      case '/wheeligans-release.json': return Response.json({ version, commit: sha })
      case '/': return new Response(html, { headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8' } })
      default: throw new Error(`Unexpected release request: ${url}`)
    }
  }
}

test('stages a newer release using numeric run and attempt ordering', async t => {
  const directory = await fixture(t)
  assert.equal(await stageBrowserRelease(directory, '100', '10', commit, hosted('99.999999')), true)
  assert.deepEqual(JSON.parse(await readFile(join(directory, 'wheeligans-release.json'), 'utf8')), { version: '100.10', commit })
  assert.equal(await stageBrowserRelease(directory, '100', '10', commit, hosted('100.9')), true)
  assert.equal(await stageBrowserRelease(directory, '100', '10', commit, hosted('100.10')), false)
  assert.equal(await stageBrowserRelease(directory, '100', '10', commit, hosted('100.11')), false)
})

test('refuses to stage against an invalid or ambiguous hosted release', async t => {
  const directory = await fixture(t)
  await assert.rejects(stageBrowserRelease(directory, '100', '1', commit, hosted('100.1', { sha: otherCommit })), /different commit/i)
  await assert.rejects(stageBrowserRelease(directory, '100', '1', commit, hosted('99.01')), /invalid.*stamp/i)
  await assert.rejects(stageBrowserRelease(directory, '100', '1', commit,
    async () => new Response(null, { status: 302, headers: { Location: 'https://other.example' } })), /HTTP 302/)
  await assert.rejects(stageBrowserRelease(directory, '100', '1', commit, async () => new Response(null, { status: 404 })), /HTTP 404/)
  await assert.rejects(stageBrowserRelease(directory, '100', '1', commit, async () => { throw new TypeError('network down') }), /network down/)
  assert.deepEqual(await readdir(directory), ['index.html'])
})

test('rejects malformed candidate metadata before fetching', async t => {
  const directory = await fixture(t)
  for (const [run, attempt, sha] of [['001', '1', commit], ['100', '0', commit], ['100', '1', 'bad-sha']]) {
    let requests = 0
    await assert.rejects(stageBrowserRelease(directory, run, attempt, sha, async () => { requests += 1 }), /invalid.*candidate/i)
    assert.equal(requests, 0)
  }
})

test('verifies the exact deployed release and page after propagation', async t => {
  const directory = await fixture(t)
  let retries = 0
  const stale = hosted('99.1', { html: '<title>Previous build</title>' })
  const current = hosted('100.1')
  await verifyBrowserRelease(directory, '100', '1', commit, {
    fetcher: (url, options) => (retries === 0 ? stale : current)(url, options),
    wait: async () => { retries += 1 },
  })
  assert.equal(retries, 1)
})

test('fails bounded verification if the browser serves the wrong page or policy', async t => {
  const directory = await fixture(t)
  let retries = 0
  const verify = fetcher => verifyBrowserRelease(directory, '100', '1', commit, {
    fetcher,
    wait: async () => { retries += 1; assert.ok(retries <= 5) },
  })
  await assert.rejects(verify(hosted('100.2')), /expected.*100\.1/i)
  assert.equal(retries, 5)
  retries = 0
  await assert.rejects(verify(hosted('100.1', { html: '<title>Stale index</title>' })), /index\.html/i)
  retries = 0
  await assert.rejects(verify(hosted('100.1', { headers: {} })), /content-security-policy/i)
})

test('requires the hosted release to meet the promotion candidate and enforce the CSP', async () => {
  await verifyBrowserCompatibility('100', '1', commit, hosted('100.1'))
  await verifyBrowserCompatibility('100', '1', commit, hosted('100.2', { sha: otherCommit }))
  await assert.rejects(verifyBrowserCompatibility('100', '1', commit, hosted('99.20')), /older/i)
  await assert.rejects(verifyBrowserCompatibility('100', '1', commit, hosted('100.1', { sha: otherCommit })), /different commit/i)
  await assert.rejects(verifyBrowserCompatibility('100', '1', commit, hosted('100.1', { headers: {} })), /content-security-policy/i)
})
