import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import ts from 'typescript'

const root = 'qa/results/recovery'
const read = file => JSON.parse(readFileSync(file, 'utf8'))
const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 })
const manifest = read(root + '/input/reduction-manifest/manifest.json')
const expectedBase = '9abf2912588bece7f507081041d9d77b61c9dd6a'
if (manifest.base !== expectedBase) throw new Error('Unexpected baseline')
if (git('diff', '--name-only', expectedBase, 'HEAD', '--', 'src', 'apps').trim()) throw new Error('Production source changed')
const removed = new Set(manifest.removed)
const normalized = file => file.replaceAll('\\', '/').replace(/^\.\//, '')
const observed = new Map()
const missing = new Set()
const losses = []
const uncertain = []
const testedSources = new Set()
let completed = 0

for (const scope of manifest.scopes) {
  const dir = root + '/input/reduction-' + scope.id
  if (!existsSync(dir + '/comparison.json') || !existsSync(dir + '/baseline.json')) {
    for (const source of scope.sources) missing.add(source)
    continue
  }
  const before = read(dir + '/baseline.json')
  const comparison = read(dir + '/comparison.json')
  if (JSON.stringify(before.sources) !== JSON.stringify(scope.sources) ||
      JSON.stringify(comparison.sources) !== JSON.stringify(scope.sources)) throw new Error('Source mismatch: ' + scope.id)
  completed++
  for (const mutant of before.mutants) {
    testedSources.add(mutant.file)
    if (mutant.status === 'Timeout') uncertain.push(mutant)
  }
  losses.push(...comparison.losses)
  for (const test of before.tests) {
    const file = normalized(test.file)
    if (!removed.has(file)) continue
    const key = JSON.stringify([test.file, test.name, test.location ?? null])
    const prior = observed.get(key)
    observed.set(key, { ...test, file, covered: (prior?.covered ?? 0) + test.covered })
  }
}
if (!completed) throw new Error('No complete comparison reports')
const files = new Map()
const groups = new Map()
const byKey = new Map()
const mandatory = new Set()
const protectedFiles = new Map()

function declarations(file, content) {
  const ast = ts.createSourceFile(file, content, ts.ScriptTarget.Latest, true)
  const cases = []
  function visit(node) {
    if (ts.isExpressionStatement(node) && ts.isCallExpression(node.expression)) {
      const call = node.expression
      if (ts.isIdentifier(call.expression) && ['it', 'test'].includes(call.expression.text) &&
          call.arguments[0] && ts.isStringLiteralLike(call.arguments[0])) {
        cases.push({ name: call.arguments[0].text, start: node.getFullStart(), end: node.end })
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(ast)
  return cases
}

function addGroup(file, id, testKeys, candidate) {
  groups.set(id, { file, testKeys, candidate })
  for (const key of testKeys) byKey.set(key, id)
}
function protect(file, reason) {
  protectedFiles.set(file, reason)
  for (const [id, group] of groups) if (group.file === file) mandatory.add(id)
}

for (const file of removed) {
  const content = git('show', expectedBase + ':' + file)
  const imports = [...content.matchAll(/['"]@\/((?:phaser|presentation)\/[^'"]+)['"]/g)]
    .map(match => ['src/' + match[1] + '.ts', 'src/' + match[1] + '/index.ts'].find(path => existsSync(path)))
    .filter(Boolean)
  const keys = [...observed].filter(([, test]) => test.file === file).map(([key]) => key)
  const cases = declarations(file, content)
  files.set(file, { content, imports, keys, cases })
  const mapped = new Map()
  let ambiguous = !cases.length || !keys.length
  for (const key of keys) {
    const name = observed.get(key).name
    const matches = cases.filter(c => name === c.name || name.endsWith(' > ' + c.name) || name.endsWith(' ' + c.name))
    if (matches.length !== 1) { ambiguous = true; break }
    const c = matches[0]
    if (!mapped.has(c)) mapped.set(c, [])
    mapped.get(c).push(key)
  }
  // Keep a whole file for dynamic/parameterized declarations or any ambiguous mapping.
  // Unmapped test declarations and helper setup are never silently dropped.
  if (ambiguous || mapped.size !== cases.length || /\b(?:it|test)\.(?:each|skip|todo|concurrent|only)\b/.test(content)) {
    addGroup(file, file, keys, null)
  } else {
    for (const [c, matching] of mapped) addGroup(file, file + ':' + c.start, matching, c)
  }
  if (!imports.length || imports.some(source => missing.has(source) || !testedSources.has(source))) {
    protect(file, 'failed, unfinished, or unmeasured direct source')
  } else if (!keys.length || /wetRoadShader|environmentPolishAtlas/.test(file)) {
    protect(file, 'unattributed or source/asset contract')
  } else {
    // No observed coverage is not evidence of redundancy.
    for (const key of keys) if (!observed.get(key).covered) mandatory.add(byKey.get(key))
  }
}

const required = []
for (const mutant of losses) {
  const candidates = [...new Set(mutant.killedBy.map(key => byKey.get(key)).filter(Boolean))]
  if (!candidates.length) {
    // Static or unmapped attribution: conservatively restore all direct users.
    const direct = [...files].filter(([, item]) => item.imports.includes(mutant.file)).map(([file]) => file)
    if (!direct.length) throw new Error('Unattributed lost mutant has no direct test owner: ' + mutant.file)
    for (const file of direct) protect(file, 'unattributed lost mutant')
  } else required.push(candidates)
}
for (const mutant of uncertain) {
  for (const key of mutant.coveredBy) if (byKey.has(key)) mandatory.add(byKey.get(key))
}
const selected = new Set(mandatory)
let pending = required.filter(candidates => !candidates.some(id => selected.has(id)))
while (pending.length) {
  const counts = new Map()
  for (const candidates of pending) for (const id of candidates) counts.set(id, (counts.get(id) ?? 0) + 1)
  const cost = id => Math.max(1, groups.get(id).testKeys.length)
  const best = [...counts].sort((a, b) => b[1] / cost(b[0]) - a[1] / cost(a[0]) || a[0].localeCompare(b[0]))[0]
  if (!best) throw new Error('Cannot cover all attributed lost detections')
  selected.add(best[0])
  pending = pending.filter(candidates => !candidates.includes(best[0]))
}

const partial = []
const deleted = []
for (const [file, item] of files) {
  const candidates = [...groups].filter(([, group]) => group.file === file)
  const keep = candidates.filter(([id]) => selected.has(id))
  if (!keep.length) { deleted.push(file); continue }
  let content = item.content
  if (keep.length < candidates.length) {
    for (const [, group] of candidates.filter(([id]) => !selected.has(id)).sort((a, b) => b[1].candidate.start - a[1].candidate.start)) {
      content = content.slice(0, group.candidate.start) + content.slice(group.candidate.end)
    }
    partial.push(file)
  }
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, content)
}
const report = { completedScopes: completed, unverifiedSources: [...missing], originalRemovedFiles: files.size,
  lostMutants: losses.length, attributedLosses: required.length, selectedGroups: selected.size,
  protectedFiles: Object.fromEntries(protectedFiles), deleted, partial,
  selected: [...selected].map(id => ({ file: groups.get(id).file, tests: groups.get(id).testKeys.map(key => observed.get(key).name) })) }
writeFileSync(root + '/selection.json', JSON.stringify(report, null, 2) + '\n')
writeFileSync(root + '/partial.txt', partial.join('\n') + (partial.length ? '\n' : ''))
console.log('Selection: ' + JSON.stringify({ ...report, selected: undefined }))
