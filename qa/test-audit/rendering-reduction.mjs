import { execFileSync } from 'node:child_process'
import { appendFileSync, mkdirSync, readFileSync, statSync, writeFileSync, existsSync } from 'node:fs'

const output = 'qa/results/reduction'
const base = '9abf2912588bece7f507081041d9d77b61c9dd6a'
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
const read = path => JSON.parse(readFileSync(path, 'utf8'))
const write = (path, data) => writeFileSync(path, JSON.stringify(data, null, 2) + '\n')

function plan() {
  if (git('diff', '--name-only', base, 'HEAD', '--', 'src', 'apps')) throw new Error('Experiment must not change production code')
  const files = git('diff', '--name-only', '--diff-filter=D', base, 'HEAD', '--', 'tests/phaser').split('\n').filter(Boolean)
  if (!files.length || files.some(file => !/^tests\/phaser\/[\w/-]+\.test\.ts$/.test(file))) throw new Error('Invalid removal set')
  const sources = new Set()
  for (const file of files) {
    const content = git('show', base + ':' + file)
    for (const match of content.matchAll(/['"]@\/((?:phaser|presentation)\/[^'"]+)['"]/g)) {
      const source = ['src/' + match[1] + '.ts', 'src/' + match[1] + '/index.ts'].find(path => existsSync(path))
      if (source) sources.add(source)
    }
  }
  const shards = []
  let group = []
  let bytes = 0
  for (const source of [...sources].sort()) {
    const size = statSync(source).size
    if (group.length && (group.length >= 5 || bytes + size > 12000)) {
      shards.push(group)
      group = []
      bytes = 0
    }
    group.push(source)
    bytes += size
  }
  if (group.length) shards.push(group)
  if (!shards.length) throw new Error('No mutation scopes')
  const scopes = shards.map((sources, i) => ({ id: 'scope-' + String(i).padStart(2, '0'), sources }))
  mkdirSync(output, { recursive: true })
  write(output + '/manifest.json', { base, removed: files, scopes })
  writeFileSync(output + '/removed.txt', files.join('\n') + '\n')
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, 'matrix=' + JSON.stringify({ include: scopes }) + '\n')
  console.log('Experiment: ' + files.length + ' removed test files; ' + sources.size + ' directly imported rendering/presentation modules; ' + scopes.length + ' shards.')
}

const identity = mutant => JSON.stringify([mutant.file, mutant.location, mutant.mutator, mutant.replacement])
function indexMutants(report) {
  const index = new Map()
  for (const mutant of report.mutants) {
    const key = identity(mutant)
    if (index.has(key)) throw new Error('Duplicate mutant identity: ' + key)
    index.set(key, mutant)
  }
  return index
}

function compare() {
  const baseline = read(output + '/baseline.json')
  const candidate = read(output + '/candidate.json')
  const before = indexMutants(baseline)
  const after = indexMutants(candidate)
  if (before.size !== after.size || [...before.keys()].some(key => !after.has(key))) throw new Error('Mutation inventories differ; cannot compare')
  const losses = []
  const timeoutChanges = []
  let preserved = 0
  let gained = 0
  for (const [key, mutant] of before) {
    const next = after.get(key)
    if (mutant.status === 'Killed' && next.status !== 'Killed') losses.push({ ...mutant, candidateStatus: next.status })
    else if (mutant.status === 'Killed') preserved++
    else if (next.status === 'Killed') gained++
    if (mutant.status === 'Timeout' || next.status === 'Timeout') timeoutChanges.push({ key, before: mutant.status, after: next.status })
  }
  write(output + '/comparison.json', { sources: baseline.sources, total: before.size, preserved, gained, losses, timeoutChanges })
  console.log('Comparison: ' + JSON.stringify({ sources: baseline.sources, total: before.size, preserved, gained, lost: losses.length, timeouts: timeoutChanges.length }))
}

function restorePlan(losses, removedSet) {
  const remaining = new Set(losses.map((_, i) => i))
  const hits = losses.map(loss => [...new Set(loss.killedBy.map(key => JSON.parse(key)[0]).filter(file => removedSet.has(file)))])
  const restore = []
  while (remaining.size) {
    const scores = new Map()
    for (const i of remaining) for (const file of hits[i]) scores.set(file, (scores.get(file) ?? 0) + 1)
    const best = [...scores].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]
    if (!best) break
    restore.push({ file: best[0], lostMutantsCovered: best[1] })
    for (const i of remaining) if (hits[i].includes(best[0])) remaining.delete(i)
  }
  return { restore, unresolved: [...remaining].map(i => losses[i]) }
}

function aggregate() {
  const manifest = read(output + '/input/reduction-manifest/manifest.json')
  const results = []
  const missing = []
  for (const scope of manifest.scopes) {
    const file = output + '/input/reduction-' + scope.id + '/comparison.json'
    if (!existsSync(file)) { missing.push(scope.id); continue }
    const result = read(file)
    if (JSON.stringify(result.sources) !== JSON.stringify(scope.sources)) throw new Error('Mismatched scope: ' + scope.id)
    results.push(result)
  }
  const losses = results.flatMap(result => result.losses)
  const advice = restorePlan(losses, new Set(manifest.removed))
  const baselineTiming = output + '/input/reduction-timing/baseline-summary.json'
  const candidateTiming = output + '/input/reduction-timing/candidate-summary.json'
  const timing = existsSync(baselineTiming) && existsSync(candidateTiming)
    ? { before: read(baselineTiming), after: read(candidateTiming) } : null
  const summary = {
    completed: results.length, planned: manifest.scopes.length, missing,
    removedFiles: manifest.removed.length,
    mutants: results.reduce((sum, r) => sum + r.total, 0),
    preservedKills: results.reduce((sum, r) => sum + r.preserved, 0),
    lostKills: losses.length, gainedKills: results.reduce((sum, r) => sum + r.gained, 0),
    timeoutObservations: results.reduce((sum, r) => sum + r.timeoutChanges.length, 0),
    timing: timing ? { before: timing.before.tests, after: timing.after.tests, beforeSeconds: timing.before.wallSeconds, afterSeconds: timing.after.wallSeconds } : null,
    restore: advice.restore, unresolved: advice.unresolved.length,
  }
  write(output + '/aggregate.json', { summary, manifest, results, unresolved: advice.unresolved })
  console.log('Reduction evidence: ' + JSON.stringify(summary))
  for (const item of advice.restore) console.log('Restore candidate: ' + item.file + ' (' + item.lostMutantsCovered + ' missing kills)')
  if (missing.length || !timing) throw new Error('Incomplete experiment; do not infer equivalence')
  if (losses.length) throw new Error('Previously killed mutants escaped; replace or restore the relevant contracts before merge')
}

switch (process.argv[2]) {
  case 'plan': plan(); break
  case 'compare': compare(); break
  case 'aggregate': aggregate(); break
  default: throw new Error('Unknown experiment command')
}
