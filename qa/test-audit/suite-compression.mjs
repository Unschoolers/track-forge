import { appendFileSync, readFileSync, writeFileSync, readdirSync } from 'node:fs'
import { resolve, relative } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { execFileSync } from 'node:child_process'
import ts from 'typescript'

const dir = 'qa/results/suite-compression'
const root = process.cwd()
const read = file => JSON.parse(readFileSync(file, 'utf8'))
const write = (file, data) => writeFileSync(file, JSON.stringify(data, null, 2) + '\n')
const normalize = path => relative(root, path).replaceAll('\\', '/')
const key = (file, title) => JSON.stringify([file, title])
const risk = /account|auth|cloud|credit|reward|quest|wallet|ranked|cup|ghost|protocol|nearby|network|storage|migration|persist|save|delete|import|export|signatur|signing|security|payment|replay|physics|vehicle|carHandling|carSpeed|\bai\b|recovery|checkpoint|collision|water|ramp|bridge|native|android|deploy|update|parity|destroy|dispose|cleanup|teardown|disconnect|timeout|subscription|listener/i

// Duplicate generated parameter names are valid. Preserve every occurrence and
// its status; only unique plain declarations are eligible for deletion.
export function inventory(report) {
  if (!report.success || !report.testResults?.length) throw Error('Incomplete Vitest run')
  const tests = new Map()
  const occurrences = new Map()
  for (const result of report.testResults) {
    const file = normalize(result.name)
    for (const test of result.assertionResults) {
      const nameKey = key(file, test.fullName)
      const ordinal = occurrences.get(nameKey) ?? 0
      occurrences.set(nameKey, ordinal + 1)
      const id = JSON.stringify([file, test.fullName, ordinal])
      tests.set(id, { file, title: test.title, name: test.fullName, status: test.status, id })
    }
  }
  return tests
}

// GitHub artifact uploads can preserve a directory prefix when multiple
// paths share an ancestor. Keep relative paths; never flatten or overwrite.
export function traceFiles(path) {
  return readdirSync(path, { recursive: true }).filter(name => name.endsWith('.json.gz')).sort()
}

function traces(path, tests) {
  const result = new Map()
  const counts = new Map()
  for (const test of tests.values()) {
    if (test.status !== 'passed') continue
    const id = key(test.file, test.title)
    counts.set(id, (counts.get(id) ?? 0) + 1)
  }
  const seen = new Map()
  const names = traceFiles(path)
  console.log('Reading ' + names.length + ' trace files from ' + path)
  if (!names.length) throw Error('No trace files found in artifact: ' + path)
  for (const name of names) {
    const trace = JSON.parse(gunzipSync(readFileSync(resolve(path, name))))
    for (const test of trace.cases) {
      if (test.file !== trace.file) throw Error('Trace file mismatch')
      const id = key(test.file, test.title)
      seen.set(id, (seen.get(id) ?? 0) + 1)
      if (!counts.has(id)) throw Error('Unexpected trace: ' + id)
      const previous = result.get(id) ?? new Set()
      for (const i of test.ranges) {
        if (typeof trace.keys[i] !== 'string') throw Error('Invalid range index')
        previous.add(trace.keys[i])
      }
      result.set(id, previous)
    }
  }
  for (const [id, count] of counts) {
    if (seen.get(id) !== count) throw Error('Missing or duplicate trace: ' + id + '; expected ' + count + ', observed ' + (seen.get(id) ?? 0))
  }
  const observed = [...result.values()].filter(ranges => ranges.size).length
  if (observed < 100) throw Error('Trace instrumentation did not observe enough production-exercising cases: ' + observed)
  return result
}

function declarations(file) {
  const source = readFileSync(file, 'utf8')
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true)
  if (tree.parseDiagnostics.length) throw Error('Parse errors: ' + file)
  const declarations = new Map()
  function visit(node) {
    if (ts.isExpressionStatement(node) && ts.isCallExpression(node.expression)) {
      const call = node.expression
      const [title, body] = call.arguments
      if (ts.isIdentifier(call.expression) && ['it', 'test'].includes(call.expression.text) &&
          title && ts.isStringLiteralLike(title) && body && (ts.isArrowFunction(body) || ts.isFunctionExpression(body))) {
        const oracles = new Set()
        function collect(child) {
          if (ts.isCallExpression(child) && ts.isPropertyAccessExpression(child.expression)) {
            const expression = child.getText(tree)
            if (/^expect(?:\.soft)?\(/.test(expression)) oracles.add(expression.replace(/\s+/g, ' '))
          }
          ts.forEachChild(child, collect)
        }
        collect(body)
        const start = node.getStart(tree)
        const lineStart = source.lastIndexOf('\n', start - 1) + 1
        const begin = /^\s*$/.test(source.slice(lineStart, start)) ? lineStart : start
        const end = node.getEnd()
        const newline = source.indexOf('\n', end)
        const finish = newline >= 0 && /^\s*$/.test(source.slice(end, newline)) ? newline + 1 : end
        const record = { title: title.text, start: begin, end: finish, oracles }
        declarations.set(title.text, declarations.has(title.text) ? null : record)
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(tree)
  return { source, declarations }
}

function overlap(left, right) {
  if (!left.size || !right.size) return 0
  let common = 0
  for (const value of left) if (right.has(value)) common++
  return common / (left.size + right.size - common)
}

function removable(test, counts, remaining) {
  return remaining > 1 && test.ranges.size > 0 && [...test.ranges].every(range => counts.get(range) > 1)
}

// Greedy set-cover elimination with the original file's complete trace union
// retained. The model is necessary evidence, not semantic equivalence.
export function select(cases, cap) {
  const files = new Map()
  for (const test of cases) {
    const group = files.get(test.file) ?? { cases: [], counts: new Map(), remaining: 0 }
    group.cases.push(test)
    group.remaining++
    for (const range of test.ranges) group.counts.set(range, (group.counts.get(range) ?? 0) + 1)
    files.set(test.file, group)
  }
  const ranked = []
  for (const group of files.values()) {
    for (const test of group.cases) {
      if (!test.eligible || !removable(test, group.counts, group.remaining)) continue
      let closest = null
      for (const peer of group.cases) {
        if (peer === test || !peer.oracles?.size) continue
        const oracleSimilarity = overlap(test.oracles, peer.oracles)
        const traceSimilarity = overlap(test.ranges, peer.ranges)
        const score = oracleSimilarity * 2 + traceSimilarity
        if (!closest || score > closest.score) closest = { title: peer.title, oracleSimilarity, traceSimilarity, score }
      }
      ranked.push({ test, closest, score: closest?.score ?? 0 })
    }
  }
  ranked.sort((a, b) => b.score - a.score || a.test.ranges.size - b.test.ranges.size ||
    a.test.file.localeCompare(b.test.file) || a.test.title.localeCompare(b.test.title))
  const selected = []
  for (const item of ranked) {
    if (selected.length >= cap) break
    const { test } = item
    const group = files.get(test.file)
    if (!removable(test, group.counts, group.remaining)) continue
    for (const range of test.ranges) group.counts.set(range, group.counts.get(range) - 1)
    group.remaining--
    selected.push({ file: test.file, title: test.title, name: test.name, id: test.id, start: test.start, end: test.end,
      ranges: test.ranges.size, closest: item.closest })
  }
  return selected
}

// Rank mutation scopes by how specifically they are exercised by the proposed
// deletions. This is a bounded fault portfolio, not full-product equivalence.
function mutationPortfolio(cases, selected) {
  const chosen = new Set(selected.map(test => key(test.file, test.title)))
  const coverage = new Map()
  for (const test of cases) {
    const sources = new Set([...test.ranges].map(range => JSON.parse(range)[0]))
    for (const source of sources) {
      if (!/^src\/[\w/-]+\.ts$/.test(source) || /\.(d|test|spec)\.ts$/.test(source)) continue
      const data = coverage.get(source) ?? { source, total: 0, removed: 0, direct: 0 }
      data.total++
      if (chosen.has(key(test.file, test.title))) {
        data.removed++
        if (test.file.endsWith('/' + source.split('/').at(-1).replace(/\.ts$/, '.test.ts'))) data.direct++
      }
      coverage.set(source, data)
    }
  }
  return [...coverage.values()].filter(source => source.removed > 0)
    .map(source => ({ ...source, score: source.removed ** 2 / source.total + 4 * source.direct }))
    .sort((a, b) => b.score - a.score || a.source.localeCompare(b.source))
    .slice(0, 6)
}

// Roll back an entire affected test file, not just the apparent last owner.
// Intra-file shared setup and test ordering can influence coverage fingerprints.
export function recoverSelection(selected, lost) {
  const affected = new Set(lost.map(item => item.file))
  const restored = selected.filter(test => affected.has(test.file))
  const remaining = selected.filter(test => !affected.has(test.file))
  const changed = new Set(selected.map(test => test.file))
  return { remaining, restored, affected: [...affected].sort(),
    unexplained: [...affected].filter(file => !changed.has(file)).sort() }
}

function fileUnion(tests, observations) {
  const files = new Map()
  for (const test of tests.values()) {
    if (test.status !== 'passed') continue
    const ranges = files.get(test.file) ?? new Set()
    for (const range of observations.get(key(test.file, test.title)) ?? []) ranges.add(range)
    files.set(test.file, ranges)
  }
  return files
}

export function traceDifferences(before, after) {
  const lost = []
  for (const [file, ranges] of before) {
    for (const range of ranges) if (!after.get(file)?.has(range)) lost.push({ file, range })
  }
  return lost
}

function assertInventoryEqual(before, after) {
  if (before.size !== after.size) throw Error('Control test count changed')
  for (const [id, test] of before) if (after.get(id)?.status !== test.status) throw Error('Control case changed: ' + id)
}

function controlEvidence(tests, observed) {
  const control = inventory(read(dir + '/control.json'))
  assertInventoryEqual(tests, control)
  const tracesByCase = traces(dir + '/control-traces', control)
  const first = fileUnion(tests, observed)
  const second = fileUnion(control, tracesByCase)
  const lost = traceDifferences(first, second)
  const gained = traceDifferences(second, first)
  const unstable = new Set([...lost, ...gained].map(item => item.file))
  return { unstable, lost, gained, tracesByCase }
}

function plan() {
  const tests = inventory(read(dir + '/baseline.json'))
  const tracesByCase = traces(dir + '/baseline-traces', tests)
  const control = controlEvidence(tests, tracesByCase)
  const files = new Map()
  const names = new Map()
  for (const test of tests.values()) {
    const id = key(test.file, test.title)
    names.set(id, (names.get(id) ?? 0) + 1)
  }
  const cases = []
  for (const test of tests.values()) {
    if (test.status !== 'passed') continue
    if (!files.has(test.file)) files.set(test.file, declarations(test.file))
    const decl = files.get(test.file).declarations.get(test.title)
    const id = key(test.file, test.title)
    const unique = names.get(id) === 1
    const ranges = new Set([...(tracesByCase.get(id) ?? []), ...(control.tracesByCase.get(id) ?? [])])
    const eligible = Boolean(!control.unstable.has(test.file) && decl?.oracles.size && unique && ranges.size && !risk.test(test.file) && !risk.test(test.title) &&
      /^tests\/(application|domain|ui|phaser)\//.test(test.file))
    cases.push({ ...test, ...(decl ?? {}), ranges, eligible })
  }
  const maximum = select(cases, Infinity)
  const initial = select(cases, 100)
  const priors = process.argv.slice(3).map(path => read(path))
  const recovery = priors.length ? recoverSelection(initial, priors.flatMap(prior => prior.lost)) : null
  const selected = recovery?.remaining ?? initial
  if (recovery) console.log(JSON.stringify({ restored: recovery.restored.length, affected: recovery.affected, unexplained: recovery.unexplained }))
  const portfolio = mutationPortfolio(cases, selected)
  const report = { portfolio, recovery, control: { unstableFiles: [...control.unstable].sort(), lost: control.lost, gained: control.gained }, baselineExecuted: cases.length, target: Math.floor(cases.length / 2), observedCases: cases.filter(t => t.ranges.size).length,
    eligible: cases.filter(t => t.eligible).length, modeledRemovals: maximum.length, selected,
    strictOracleMatches: selected.filter(t => t.closest?.oracleSimilarity === 1).length,
    disclaimer: 'Exploratory physical deletion only. Coverage preservation does not prove unique assertions or boundary contracts; no automatic merge.' }
  write(dir + '/plan.json', report)
  console.log('Baseline control: ' + control.unstable.size + ' unstable files protected; ' + control.lost.length + ' lost and ' + control.gained.length + ' gained features')
  console.log('Executed baseline: ' + report.baselineExecuted + '; observed: ' + report.observedCases + '; eligible: ' + report.eligible)
  console.log('Model suggests ' + report.modeledRemovals + ' removals; trial deletes ' + selected.length + '; exact oracle matches: ' + report.strictOracleMatches)
  if (!selected.length || !portfolio.length) throw Error('No deletion candidates satisfied trace preservation')
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, 'matrix=' + JSON.stringify({ include: portfolio.map(item => ({ source: item.source })) }) + '\n')
  for (const file of new Set(selected.map(test => test.file))) {
    let { source } = files.get(file)
    for (const test of selected.filter(test => test.file === file).sort((a, b) => b.start - a.start)) {
      source = source.slice(0, test.start) + source.slice(test.end)
    }
    writeFileSync(file, source)
  }
  const patch = execFileSync('git', ['diff', '--', 'tests'], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 })
  if (!patch) throw Error('Expected actual test source deletions')
  writeFileSync(dir + '/candidate.patch', patch)
}

function verify() {
  const baseline = inventory(read(dir + '/baseline.json'))
  const candidate = inventory(read(dir + '/candidate.json'))
  const plan = read(dir + '/plan.json')
  const removed = new Set(plan.selected.map(test => test.id))
  if (baseline.size - candidate.size !== removed.size) throw Error('Unexpected test inventory delta')
  for (const [id, test] of baseline) {
    if (removed.has(id)) {
      if (candidate.has(id) || test.status !== 'passed') throw Error('Unexpected removal: ' + id)
    } else if (candidate.get(id)?.status !== test.status) throw Error('Unexpected change to retained test: ' + id)
  }
  for (const id of candidate.keys()) if (!baseline.has(id)) throw Error('Unexpected new test: ' + id)
  const before = traces(dir + '/baseline-traces', baseline)
  const after = traces(dir + '/traces', candidate)

  const control = controlEvidence(baseline, before)
  const changed = new Set(plan.selected.map(test => test.file))
  const oldUnion = fileUnion(baseline, before)
  const newUnion = fileUnion(candidate, after)
  const differences = traceDifferences(oldUnion, newUnion)
  const lost = differences.filter(item => changed.has(item.file))
  const unchangedDifferences = differences.filter(item => !changed.has(item.file))
  const actualChanged = execFileSync('git', ['diff', '--name-only', '--', 'tests'], { encoding: 'utf8' }).trim().split('\n').filter(Boolean)
  if (actualChanged.length !== changed.size || actualChanged.some(file => !changed.has(file))) throw Error('Changed-file inventory mismatch')
  if ([...changed].some(file => control.unstable.has(file))) throw Error('A nondeterministic baseline file was changed')
  const summary = { executedBefore: plan.baselineExecuted, executedAfter: [...candidate.values()].filter(test => test.status === 'passed').length,
    removed: removed.size, lostTraceFeatures: lost.length, lost, unchangedDifferences,
    baselineUnstableFiles: [...control.unstable].sort(), status: lost.length ? 'coverage-regression' : 'changed-file-coverage-preserved' }
  write(dir + '/verification.json', summary)
  console.log(JSON.stringify({ ...summary, lost: lost.slice(0, 5), unchangedDifferences: unchangedDifferences.length }))
  if (lost.length) throw Error('Observed trace features lost in changed files; candidate not validated')

}

if (process.argv[2] === 'plan') plan()
else if (process.argv[2] === 'verify') verify()
