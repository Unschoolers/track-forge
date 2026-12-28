import { execFileSync } from 'node:child_process'
import { access, mkdir, mkdtemp, readFile, rm, stat, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const ROOT = fileURLToPath(new URL('../..', import.meta.url))
const CAPTURE_SCRIPT = fileURLToPath(new URL('../scene-check/run.mjs', import.meta.url))
const ARGUMENTS = 2
const LOCKFILE = 'package-lock.json'
const DEPENDENCIES = 'node_modules'
const CAPTURE_OPTIONS = {
  track: { type: 'string' }, view: { type: 'string' }, viewport: { type: 'string' },
  night: { type: 'boolean' }, measure: { type: 'boolean' },
}
const OPTIONS = {
  ...CAPTURE_OPTIONS,
  base: { type: 'string' }, before: { type: 'string' }, after: { type: 'string' }, out: { type: 'string' },
  help: { type: 'boolean', short: 'h' },
}
const HELP = `Usage: node qa/visual/compare.mjs --base REV [--out NEWDIR] [capture options]
       node qa/visual/compare.mjs --before DIR [--after DIR] [--out NEWDIR]

  --base REV    Capture a verified Git revision and the current working copy.
  --before DIR  Reuse a scene-check capture as the baseline.
  --after DIR   Reuse a second scene-check capture. Requires --before.
  --out NEWDIR  Defaults to qa/results/compare/<time>.

Capture options: --track FILE --view editor|race|both --viewport 844x390 --night --measure
When reusing only --before, supply matching capture options for the current working copy.`

function sceneArguments(values, cwd) {
  const args = []
  for (const [name, { type }] of Object.entries(CAPTURE_OPTIONS)) {
    const value = values[name]
    if (value === undefined) continue
    args.push(`--${name}`)
    if (type === 'string') args.push(name === 'track' ? resolve(cwd, value) : value)
  }
  return args
}

function validateOptions(values, captureArgs) {
  for (const [name, value] of Object.entries(values)) {
    if (typeof value === 'string' && !value.trim()) throw new Error(`--${name} needs a value`)
  }
  const { base, before, after } = values
  if (after && !before) throw new Error('--after requires --before')
  if (Boolean(base) === Boolean(before)) throw new Error('Choose exactly one of --base and --before')
  if (after && captureArgs.length) throw new Error('Capture options require at least one new scene capture')
}

export function parseOptions(args, cwd = process.cwd(), now = new Date()) {
  const { values } = parseArgs({ args, options: OPTIONS, strict: true, allowPositionals: false })
  if (values.help) return null
  const captureArgs = sceneArguments(values, cwd)
  validateOptions(values, captureArgs)
  const { base, before, after, out } = values
  const timestamp = now.toISOString().replace(/[:.]/g, '-')
  return {
    base, captureArgs,
    before: before ? resolve(cwd, before) : undefined,
    after: after ? resolve(cwd, after) : undefined,
    output: out ? resolve(cwd, out) : join(ROOT, 'qa/results/compare', timestamp),
  }
}

function git(repo, args) {
  return execFileSync('git', args, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
}

function resolveCommit(repo, revision) {
  try {
    return git(repo, ['rev-parse', '--verify', '--end-of-options', `${revision}^{commit}`])
  } catch (cause) {
    throw new Error(`Could not resolve --base ${revision} to a Git commit`, { cause })
  }
}

async function shareDependencies(repo, checkout) {
  const [current, baseline] = await Promise.all([readFile(join(repo, LOCKFILE)), readFile(join(checkout, LOCKFILE))])
  if (!current.equals(baseline)) throw new Error('Baseline package-lock.json differs from the working copy. Capture each revision with its own dependencies and use --before and --after.')
  const dependencies = join(repo, DEPENDENCIES)
  if (!(await stat(dependencies)).isDirectory()) throw new Error(`Expected installed dependencies at ${dependencies}`)
  await symlink(dependencies, join(checkout, DEPENDENCIES), 'junction')
}

export async function withBaselineWorktree(repo, revision, capture) {
  const commit = resolveCommit(repo, revision)
  const scratch = await mkdtemp(join(tmpdir(), 'track-forge-compare-'))
  const checkout = join(scratch, 'baseline')
  let added = false
  try {
    git(repo, ['worktree', 'add', '--detach', checkout, commit])
    added = true
    await shareDependencies(repo, checkout)
    return await capture(checkout)
  } finally {
    try {
      if (added) git(repo, ['worktree', 'remove', '--force', checkout])
    } finally {
      await rm(scratch, { recursive: true, force: true })
    }
  }
}

function captureScene(repo, output, args) {
  execFileSync(process.execPath, [CAPTURE_SCRIPT, '--repo', repo, '--out', output, ...args], { stdio: 'inherit' })
}

async function runComparison(options) {
  const before = options.before ?? join(options.output, 'before')
  const after = options.after ?? join(options.output, 'after')
  await Promise.all([options.before, options.after].filter(Boolean).map(folder => access(join(folder, 'report.json'))))
  await mkdir(dirname(options.output), { recursive: true })
  await mkdir(options.output)
  if (options.base) await withBaselineWorktree(ROOT, options.base, checkout => captureScene(checkout, before, options.captureArgs))
  if (!options.after) captureScene(ROOT, after, options.captureArgs)
  const { writeComparison } = await import('./compare-report.mjs')
  const report = join(options.output, 'index.html')
  await writeComparison(before, after, report)
  console.log(`Visual comparison saved to ${report}`)
}

if (import.meta.main) {
  try {
    const options = parseOptions(process.argv.slice(ARGUMENTS))
    if (options) await runComparison(options)
    else console.log(HELP)
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
