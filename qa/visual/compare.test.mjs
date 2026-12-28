import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { access, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { parseOptions, withBaselineWorktree } from './compare.mjs'

const SCRIPT = fileURLToPath(new URL('./compare.mjs', import.meta.url))
const NOW = new Date('2026-01-02T03:04:05Z')

test('compares a pinned baseline and the working copy with the same capture flags', () => {
  const cwd = join(tmpdir(), 'caller folder')
  const parsed = parseOptions([
    '--base', 'origin/main', '--out', 'compare result', '--track', 'my track.json', '--night', '--measure', '--view', 'race', '--viewport', '844x390',
  ], cwd, NOW)
  assert.deepEqual(parsed, {
    base: 'origin/main', before: undefined, after: undefined, output: join(cwd, 'compare result'),
    captureArgs: ['--track', join(cwd, 'my track.json'), '--view', 'race', '--viewport', '844x390', '--night', '--measure'],
  })
})

test('reuses both existing captures or accepts options for recapturing just the after side', () => {
  const cwd = join(tmpdir(), 'caller folder')
  const reused = parseOptions(['--before', 'baseline', '--after', 'candidate'], cwd, NOW)
  assert.equal(reused.before, join(cwd, 'baseline'))
  assert.equal(reused.after, join(cwd, 'candidate'))
  assert.match(reused.output, /qa[\\/]results[\\/]compare[\\/]2026-01-02T03-04-05-000Z$/)
  assert.deepEqual(reused.captureArgs, [])
  assert.deepEqual(parseOptions(['--before', 'baseline', '--night'], cwd, NOW).captureArgs, ['--night'])
})

test('CLI validates incompatible flags and presents help without loading the capture tools', () => {
  const cases = [
    [[], /Choose exactly one/],
    [['--base', 'origin/main', '--before', 'baseline'], /Choose exactly one/],
    [['--after', 'candidate'], /--after requires --before/],
    [['--before', 'baseline', '--after', 'candidate', '--night'], /Capture options require at least one new scene capture/],
    [['--base', 'origin/main', '--out='], /--out needs a value/],
  ]
  for (const [args, issue] of cases) {
    const result = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' })
    assert.equal(result.status, 1, result.stderr)
    assert.match(result.stderr, issue)
  }
  const help = spawnSync(process.execPath, [SCRIPT, '--help'], { encoding: 'utf8' })
  assert.equal(help.status, 0, help.stderr)
  assert.match(help.stdout, /qa\/visual\/compare\.mjs --base REV/)
})

function git(cwd, ...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
}

async function testRepository(context) {
  const repo = await mkdtemp(join(tmpdir(), 'track-forge-compare-test-'))
  context.after(() => rm(repo, { recursive: true, force: true }))
  git(repo, 'init', '--quiet')
  await mkdir(join(repo, 'node_modules'))
  await writeFile(join(repo, 'package-lock.json'), '{}\n')
  await writeFile(join(repo, 'revision.txt'), 'baseline')
  git(repo, 'add', 'package-lock.json', 'revision.txt')
  git(repo, '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false',
    '-c', 'core.hooksPath=disabled-hooks', 'commit', '--quiet', '--message', 'Temporary comparison fixture')
  return repo
}

test('captures the verified detached commit with shared dependencies and cleans up on failure', async context => {
  const repo = await testRepository(context)
  const worktrees = git(repo, 'worktree', 'list', '--porcelain')
  const baseline = git(repo, 'rev-parse', 'HEAD')
  await writeFile(join(repo, 'revision.txt'), 'working copy')
  let checkout
  await assert.rejects(withBaselineWorktree(repo, baseline, async directory => {
    checkout = directory
    assert.equal(git(checkout, 'rev-parse', 'HEAD'), baseline)
    assert.equal(git(checkout, 'rev-parse', '--abbrev-ref', 'HEAD'), 'HEAD')
    assert.equal(await readFile(join(checkout, 'revision.txt'), 'utf8'), 'baseline')
    assert.equal(await realpath(join(checkout, 'node_modules')), await realpath(join(repo, 'node_modules')))
    throw new Error('Capture failed')
  }), /Capture failed/)
  assert.ok(checkout)
  await assert.rejects(access(checkout), { code: 'ENOENT' })
  assert.equal(git(repo, 'worktree', 'list', '--porcelain'), worktrees)
  assert.equal(await readFile(join(repo, 'revision.txt'), 'utf8'), 'working copy')
})

test('rejects a changed lockfile before capture and removes the scratch checkout', async context => {
  const repo = await testRepository(context)
  const worktrees = git(repo, 'worktree', 'list', '--porcelain')
  await writeFile(join(repo, 'package-lock.json'), '{}\n\n')
  await assert.rejects(withBaselineWorktree(repo, 'HEAD', () => assert.fail('Capture started')), /package-lock.json differs/)
  assert.equal(git(repo, 'worktree', 'list', '--porcelain'), worktrees)
})
