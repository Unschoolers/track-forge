import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { parseSync } from 'rolldown/utils'

const sharedOpticalStyles = new Set([
  'src/styles/menu-glass.css',
  'src/styles/editor-live-glass.css',
])
const rawNamedSurface = /\b[\w-]*(?:-panel|-card|-hero|-group|modal-overlay)\b/
const rawOptics = /(?:\bbackdrop-filter\s*:\s*(?!none\b)[\w-]+|\bfilter\s*:\s*url\s*\()/i

function stringArgument(node) {
  return node?.type === 'Literal' && typeof node.value === 'string' ? node.value : undefined
}

function callViolation(node) {
  if (node.type !== 'CallExpression') return undefined
  const callee = node.callee
  const element = callee.type === 'Identifier' && callee.name === 'element'
  const native = callee.type === 'MemberExpression' && !callee.computed &&
    callee.object.type === 'Identifier' && callee.object.name === 'document' &&
    callee.property.type === 'Identifier' && callee.property.name === 'createElement'
  if (!element && !native) return undefined
  const tag = stringArgument(node.arguments[0])
  if (tag === 'button') return 'Use the shared button() primitive.'
  if (tag === 'section' || tag === 'article') return 'Classify content via createUiSurface() (glass by default).'
  if (element && ['div', 'ol', 'ul', 'nav', 'fieldset'].includes(tag) &&
    rawNamedSurface.test(stringArgument(node.arguments[1]) ?? '')) {
    return 'Use createUiSurface() or createModalFrame() for visual panels.'
  }
  return undefined
}

function inspectCalls(path, source, additions) {
  // Vite's existing Rolldown parser handles TypeScript syntax. TypeScript 7's
  // native compiler no longer exposes the old JavaScript compiler API.
  const { program, errors } = parseSync(path, source, { lang: 'ts' })
  if (errors.length) throw new Error('Cannot parse ' + path + ': ' + errors.map(error => error.message).join('; '))
  const lines = additions.map(item => item.line)
  const lineAt = offset => source.slice(0, offset).split('\n').length
  const failures = []
  const visit = node => {
    if (!node || typeof node !== 'object') return
    const message = callViolation(node)
    if (message) {
      const start = lineAt(node.start)
      const end = lineAt(node.end - 1)
      const changed = lines.find(line => line >= start && line <= end)
      if (changed !== undefined) failures.push(path + ':' + changed + ': ' + message)
    }
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) for (const child of value) visit(child)
      else if (value && typeof value === 'object' && typeof value.type === 'string') visit(value)
    }
  }
  visit(program)
  return failures
}

function inspectOpticalStyles(file, additions) {
  const failures = []
  // Keep contiguous additions together for multiline CSS declarations.
  const blocks = []
  for (const item of additions) {
    const block = blocks.at(-1)
    if (block && block.at(-1).line + 1 === item.line) block.push(item)
    else blocks.push([item])
  }
  for (const block of blocks) {
    const source = block.map(item => item.text).join('\n')
    const index = source.search(rawOptics)
    if (index >= 0) {
      const offset = source.slice(0, index).split('\n').length - 1
      failures.push(file + ':' + block[offset].line + ': Use the shared LiquidGlass.dev adapter; do not author custom optical filters.')
    }
  }
  return failures
}

function inspectableUi(file) {
  return file.startsWith('src/ui/') && file.endsWith('.ts') &&
    file !== 'src/ui/dom.ts' && file !== 'src/ui/modals/modalFrame.ts'
}

// Inspect complete calls whose source ranges intersect added/changed lines,
// not comments, strings, isolated diff fragments or untouched legacy calls.
export function inspectUiDiff(diff, readSource = path => readFileSync(path, 'utf8')) {
  const failures = []
  const changed = new Map()
  let path = ''
  let line = 0
  for (const row of diff.split('\n')) {
    if (row.startsWith('diff --git')) {
      path = ''
    } else if (row.startsWith('+++ b/')) {
      path = row.slice(6)
    } else if (row.startsWith('@@')) {
      line = Number(/\+(\d+)/.exec(row)?.[1] ?? 0)
    } else if (path && row.startsWith('+') && !row.startsWith('+++')) {
      if (!changed.has(path)) changed.set(path, [])
      changed.get(path).push({ line, text: row.slice(1) })
      line++
    } else if (row.startsWith(' ')) {
      line++
    }
  }
  for (const [file, additions] of changed) {
    if (inspectableUi(file)) {
      failures.push(...inspectCalls(file, readSource(file), additions))
    }
    if (file.startsWith('src/styles/') && file.endsWith('.css') && !sharedOpticalStyles.has(file)) {
      failures.push(...inspectOpticalStyles(file, additions))
    }
  }
  return failures
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const base = process.argv[2] ?? 'HEAD'
  // Compare against a commit, never execute an untrusted revision as a command.
  const commit = execFileSync('git', ['rev-parse', '--verify', '--end-of-options', base + '^{commit}'], { encoding: 'utf8' }).trim()
  const diff = execFileSync('git', ['diff', '--no-ext-diff', '--unified=0', commit, '--', 'src/ui', 'src/styles'], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 })
  const failures = inspectUiDiff(diff)
  if (failures.length) {
    console.error(failures.join('\n'))
    process.exitCode = 1
  } else console.log('Shared UI material: no new recognized bypasses.')
}
