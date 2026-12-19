import assert from 'node:assert/strict'
import { test } from 'node:test'
import { candidatePullRequests, generatePlayerReleaseNotes } from './player-release-notes.mjs'

const repo = 'Unschoolers/track-forge'
const generic = 'Additional game improvements and fixes.'
const bullet = (number, title = 'Untrusted title', owner = repo) => `* ${title} by @contributor in https://github.com/${owner}/pull/${number}`
const file = filename => ({ filename, status: 'modified' })
const metadata = (number, title, files, body = null) => ({ number, title, body, changed_files: files.length, merged: true })

function fixture(number, title, paths, body = null, pages) {
  const files = paths.map(path => typeof path === 'string' ? file(path) : path)
  return { metadata: metadata(number, title, files, body), pages: pages ?? [files] }
}

function requestFor(fixtures, calls = []) {
  return (endpoint, paginate = false) => {
    calls.push({ endpoint, paginate })
    const match = /^repos\/Unschoolers\/track-forge\/pulls\/(\d+)(\/files\?per_page=100)?$/.exec(endpoint)
    assert.ok(match, `Unexpected endpoint: ${endpoint}`)
    const item = fixtures[Number(match[1])]
    assert.ok(item, `Unexpected PR: ${match[1]}`)
    assert.equal(paginate, Boolean(match[2]))
    return match[2] ? item.pages : item.metadata
  }
}

test('takes only same-repository canonical GitHub generated pull request bullets, uniquely and in order', () => {
  const notes = [
    "## What's Changed",
    bullet(12),
    bullet(13, 'Change a file'),
    bullet(12, 'Repeated'),
    bullet(14, 'Change UI', 'another/repo'),
    '* [Improve tire grip](https://github.com/Unschoolers/track-forge/pull/20)',
    '* Fix by @somebody in https://github.com/Unschoolers/track-forge/pull/14?secret=1',
    '* https://github.com/Unschoolers/track-forge/pull/15',
    '* A reference in https://github.com/Unschoolers/track-forge/pull/16',
    '**Full Changelog**: https://github.com/Unschoolers/track-forge/compare/a...b',
    '## New Contributors',
    bullet(21),
  ].join('\n')
  assert.deepEqual(candidatePullRequests(notes, repo), [12, 13, 20])
  assert.throws(() => candidatePullRequests(notes, '../../bad'), /Invalid GitHub/)
})

test('does not publish server, operator, tooling, tests, declarations, or shared operator contract changes', () => {
  const paths = [
    'apps/api/src/auth/accountCreationStore.ts',
    'apps/admin/index.html',
    'src/ui/admin/security/accountCreationPolicyPanel.ts',
    'src/domain/progression/accountCreationRules.ts',
    'src/domain/progression/giftCatalog.ts',
    'src/domain/progression/paintEconomyAudit.ts',
    'src/domain/race/adminCupCalendar.ts',
    'src/domain/race/cupPublicationPolicy.ts',
    'docs/architecture.md',
    '.github/workflows/build.yml',
    'scripts/player-release-notes.mjs',
    'package-lock.json',
    'tests/ui/game.test.ts',
    'src/ui/modal.test.tsx',
    'src/declaration.d.ts',
    'src/ui/README.md',
    'public/licenses/open-sans-title.txt',
    'android/app/src/test/java/io/trackforge/app/Foo.java',
    'src-tauri/tests/update.rs',
    'unrecognized/path',
  ]
  const items = Object.fromEntries(paths.map((path, index) => [index + 1, fixture(index + 1, `Internal PR ${index}`, [path], 'Player release note: Not eligible')]))
  const generated = generatePlayerReleaseNotes(paths.map((_, index) => bullet(index + 1)).join('\n'), repo, requestFor(items))
  assert.equal(generated, "## What's Changed\n\nNo player-facing changes in this build.\n")
})

test('game sources, assets, and native runtime changes qualify; metadata title replaces generated text', () => {
  const paths = [
    'src/ui/modals/garage.ts',
    'src/domain/race/physics.ts',
    'public/icons/icon-192.png',
    'android/app/src/main/java/io/trackforge/app/MainActivity.java',
    'src-tauri/src/desktop_update.rs',
    'src-tauri/tauri.conf.json',
    'index.html',
  ]
  const items = Object.fromEntries(paths.map((path, index) => [index + 1, fixture(index + 1, `Game improvement ${index + 1}`, [path, 'tests/game.test.ts', 'docs/changelog.md', 'package.json', 'apps/api/tests/auth/accountCreationPolicy.test.ts', 'apps/admin/README.md'])]))
  const notes = [...paths.map((_, index) => bullet(index + 1)), '**Full Changelog**: https://github.com/Unschoolers/track-forge/compare/a...b'].join('\n')
  const generated = generatePlayerReleaseNotes(notes, repo, requestFor(items))
  assert.equal(generated, `## What's Changed\n\n${paths.map((_, index) => `* Game improvement ${index + 1}`).join('\n')}\n`)
  assert.doesNotMatch(generated, /github\.com|@contributor|Untrusted title/)
})

test('mixed and integration PRs publish only explicitly approved player release notes or one generic fallback', () => {
  const items = {
    1: fixture(1, 'Integrate backend security and data changes (#1078–1080)', ['src/app.ts', 'apps/api/src/auth/accountCreationPolicy.ts'], '## Summary\nPlayer release note: Choose the profile you want to keep.\nInternal: HMAC etc.'),
    2: fixture(2, 'Expose admin quotas and secrets', ['src/ui/admin/security/editor.ts', 'src/infrastructure/auth/installationId.ts']),
    3: fixture(3, 'Internal backend internals', ['apps/api/src/index.ts', 'src/ui/app.ts'], 'Technical notes, no explicit summary'),
    4: fixture(4, 'Private admin calendar', ['src/domain/race/adminCupCalendar.ts', 'src/ui/admin/cupCalendarPanel.ts'], 'Player release note: No game paths'),
    5: fixture(5, 'Front-end title', ['src/ui/modal.ts'], 'Player release note: Smoother profile selection.'),
  }
  const generated = generatePlayerReleaseNotes(Object.keys(items).map(number => bullet(number)).join('\n'), repo, requestFor(items))
  assert.equal(generated, `## What's Changed\n\n* Choose the profile you want to keep.\n* ${generic}\n* Smoother profile selection.\n`)
})

test('paginates file metadata, checks renamed paths and deduplicates repeated PRs', () => {
  const first = Array.from({ length: 100 }, (_, index) => file(`tests/${index}.test.ts`))
  const last = [{ filename: 'docs/renamed.ts', previous_filename: 'src/ui/old.ts', status: 'renamed' }]
  const item = fixture(19, 'Removed old game layout', [...first, ...last], null, [first, last])
  const calls = []
  const notes = generatePlayerReleaseNotes([bullet(19), bullet(19)].join('\n'), repo, requestFor({ 19: item }, calls))
  assert.equal(notes, "## What's Changed\n\n* Removed old game layout\n")
  assert.deepEqual(calls, [
    { endpoint: `repos/${repo}/pulls/19`, paginate: false },
    { endpoint: `repos/${repo}/pulls/19/files?per_page=100`, paginate: true },
  ])
})

test('never propagates malformed titles, Markdown links, multiline text, references or ambiguous explicit notes', () => {
  const unsafeTitles = ['Read https://github.com/u/r/pull/10', '[Click](https://evil.test)', '<script>', 'Title\n* Private backend', 'Title #1234', 'Thanks @contributor', 'Title\u202E']
  const items = Object.fromEntries(unsafeTitles.map((title, index) => [index + 1, fixture(index + 1, title, ['src/game.ts'])]))
  const ambiguous = unsafeTitles.length + 1
  items[ambiguous] = fixture(ambiguous, 'Old internal title', ['src/game.ts', 'apps/api/src/index.ts'], 'Player release note: First\nPlayer release note: Second')
  const generated = generatePlayerReleaseNotes(Object.keys(items).map(number => bullet(number)).join('\n'), repo, requestFor(items))
  assert.equal(generated, `## What's Changed\n\n* ${generic}\n`)
})

test('fails closed when GitHub metadata, pagination or renamed file data is incomplete', () => {
  const valid = fixture(1, 'Game improvement', ['src/ui/game.ts'])
  const scenarios = [
    [{ ...valid.metadata, changed_files: 3001 }, valid.pages, /unsupported file count/],
    [{ ...valid.metadata, changed_files: 2 }, valid.pages, /Incomplete pull request file list/],
    [{ ...valid.metadata, merged: false }, valid.pages, /Invalid merged pull request metadata/],
    [{ ...valid.metadata, number: 2 }, valid.pages, /Invalid merged pull request metadata/],
    [valid.metadata, valid.pages.flat(), /Invalid paginated/],
    [valid.metadata, [[{ filename: 'src/ui/current.ts', status: 'renamed' }]], /missing its previous path/],
    [valid.metadata, [[{ filename: 'src/../apps/api/index.ts', status: 'modified' }]], /Invalid pull request file response/],
  ]
  for (const [metadata, pages, message] of scenarios) {
    assert.throws(() => generatePlayerReleaseNotes(bullet(1), repo, requestFor({ 1: { metadata, pages } })), message)
  }
  assert.throws(() => generatePlayerReleaseNotes(bullet(1), repo, () => { throw new Error('API unavailable') }), /API unavailable/)
  assert.throws(() => generatePlayerReleaseNotes(bullet(1), repo, endpoint => {
    if (endpoint.endsWith('/1')) return valid.metadata
    throw new Error('Files page unavailable')
  }), /Files page unavailable/)
})
