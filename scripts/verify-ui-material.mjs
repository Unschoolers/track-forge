import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'

const sharedOpticalStyles = new Set([
  'src/styles/menu-glass.css',
  'src/styles/editor-live-glass.css',
])
const rawButton = /\b(?:element|document\.createElement)\s*\(\s*['"]button['"]/
const rawSemanticSurface = /\b(?:element|document\.createElement)\s*\(\s*['"](?:section|article)['"]/
const rawNamedSurface = /\belement\s*\(\s*['"](?:div|ol|ul|nav|fieldset)['"]\s*,\s*['"][^'"]*\b[\w-]*(?:-panel|-card|-hero|-group|modal-overlay)\b/
const rawOptics = /(?:\bbackdrop-filter\s*:\s*(?!none\b)[\w-]+|\bfilter\s*:\s*url\s*\()/i

// Inspect additions only: legacy UI is migrated in focused slices, but new
// bypasses are rejected. Paths and line numbers make failures actionable.
export function inspectUiDiff(diff) {
  const failures = []
  let path = ''
  let line = 0
  let additions = []
  const flush = () => {
    if (!additions.length) return
    const source = additions.map(item => item.text).join('\n')
    const fail = (message, pattern) => {
      const index = source.search(pattern)
      if (index < 0) return
      const offset = source.slice(0, index).split('\n').length - 1
      failures.push(path + ':' + additions[offset].line + ': ' + message)
    }
    if (path.startsWith('src/ui/') && path.endsWith('.ts') && path !== 'src/ui/dom.ts' && path !== 'src/ui/modals/modalFrame.ts') {
      fail('Use the shared button() primitive.', rawButton)
      fail('Classify content via createUiSurface() (glass by default).', rawSemanticSurface)
      fail('Use createUiSurface() or createModalFrame() for visual panels.', rawNamedSurface)
    }
    if (path.startsWith('src/styles/') && path.endsWith('.css') && !sharedOpticalStyles.has(path)) {
      fail('Use the shared LiquidGlass.dev adapter; do not author custom optical filters.', rawOptics)
    }
    additions = []
  }
  for (const row of diff.split('\n')) {
    if (row.startsWith('+++ b/')) {
      flush()
      path = row.slice(6)
    } else if (row.startsWith('@@')) {
      flush()
      const match = /\+(\d+)/.exec(row)
      line = Number(match?.[1] ?? 0)
    } else if (row.startsWith('+') && !row.startsWith('+++')) {
      additions.push({ line, text: row.slice(1) })
      line++
    } else if (row.startsWith(' ')) {
      flush()
      line++
    } else if (row.startsWith('diff --git')) {
      flush()
      path = ''
    }
  }
  flush()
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
