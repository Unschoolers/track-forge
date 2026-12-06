import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

// Offline art tools and their independent workflows are not game runtime inputs.
const offlineArtPath = /^(?:scripts\/(?:generate-normal-maps|validate-normal-maps|test_normal_maps)\.py|\.github\/workflows\/normal-map-(?:generation|validation)\.yml)$/

// QA code, test fixtures, CI orchestration and documentation do not ship in the application.
const nonProductPath = /^(?:apps\/api\/|tests\/|qa\/|docs\/|README\.md$|playwright\.(?:mobile|production)\.config\.mjs$|android\/app\/src\/(?:test|androidTest)\/|src-tauri\/tests\/|\.github\/workflows\/|scripts\/android-ci-native-required\.mjs$|scripts\/android-ci-native-required\.d\.mts$)/

// Only paths known to contain web content, tests, or documentation may skip
// native verification on PRs. Unknown paths intentionally require it.
export function requiresNative(paths) {
  return paths.length === 0 || paths.some((path) => !offlineArtPath.test(path) && !/^(?:apps\/api\/|src\/|public\/|tests\/|qa\/(?:browser|production)\/|playwright\.(?:mobile|production)\.config\.mjs$|docs\/|README\.md$|index\.html$|trackforge\.html$)/.test(path))
}

export function requiresRelease(paths) {
  return paths.some(path => !offlineArtPath.test(path) && !nonProductPath.test(path))
}

function changedPaths(baseSha, diff) {
  if (!/^[a-f0-9]{40}$/.test(baseSha ?? '') || /^0+$/.test(baseSha)) {
    throw new Error('A valid previous commit is required to determine changed paths.')
  }
  // Disabling rename detection checks both old and new names, including deletions.
  return diff('git', ['diff', '--no-renames', '--name-only', '-z', baseSha, 'HEAD'], {
    encoding: 'utf8',
    maxBuffer: 100 * 1024 * 1024,
  }).split('\0').filter(Boolean)
}

export function nativeRequired(eventName, baseSha, diff = execFileSync) {
  if (eventName !== 'pull_request') return true
  try {
    return requiresNative(changedPaths(baseSha, diff))
  } catch {
    // Missing history, oversized output, or any diff error must run native checks.
    return true
  }
}

// GitHub compare responses expose at most 300 changed files. Do not promote an
// older release if the comparison may be truncated or the commits diverged.
export function onlyNonProductChanges(comparison) {
  if (comparison?.status !== 'ahead' || !Array.isArray(comparison.files) || comparison.files.length >= 300) return false
  const paths = []
  for (const file of comparison.files) {
    if (typeof file.filename !== 'string' || !file.filename) return false
    paths.push(file.filename)
    if (file.status === 'renamed') {
      if (typeof file.previous_filename !== 'string' || !file.previous_filename) return false
      paths.push(file.previous_filename)
    }
  }
  return !requiresRelease(paths)
}

// Publication is a separate decision from verification. An uncertain push
// must fail visibly rather than accidentally publishing a test-only change.
export function buildPolicy(eventName, baseSha, diff = execFileSync) {
  if (eventName === 'pull_request') {
    return { native: nativeRequired(eventName, baseSha, diff), release: false }
  }
  if (eventName === 'workflow_dispatch') return { native: true, release: true }
  if (eventName !== 'push') throw new Error('Unsupported build event: ' + eventName)
  const paths = changedPaths(baseSha, diff)
  const release = requiresRelease(paths)
  return { native: release || paths.some(path => !offlineArtPath.test(path) && /^(?:android\/|src-tauri\/|\.github\/workflows\/|scripts\/android-ci-native-required\.mjs$)/.test(path)), release }
}

// These scopes replace separate PR workflows. Failed diff detection runs all
// regression checks instead of treating an uncertain change as irrelevant.
export function qaScope(eventName, baseSha, diff = execFileSync) {
  if (eventName === 'workflow_dispatch') return { lanes: true, mobile: true, physics: false }
  if (eventName !== 'pull_request') return { lanes: false, mobile: false, physics: false }
  let paths
  try { paths = changedPaths(baseSha, diff) }
  catch (error) {
    console.warn('Could not determine regression scope; running all checks.', error)
    return { lanes: true, mobile: true, physics: true }
  }
  const workflow = /^(?:\.github\/workflows\/build\.yml|scripts\/android-ci-native-required\.mjs)$/
  const common = /^(?:package(?:-lock)?\.json|vite\.config\.ts)$/
  const cloudOnly = /^(?:src\/application\/progression\/(?:cloudProgress|cloudActivityQueue|personalSync|startupCloudSync)\.ts|src\/infrastructure\/auth\/[^/]+\.ts)$/
  return {
    lanes: paths.some(path => workflow.test(path) || common.test(path) || /^(?:src\/domain\/|qa\/lanes\/|tests\/domain\/ai[^/]*\.test\.ts$)/.test(path)),
    mobile: paths.some(path => workflow.test(path) || common.test(path) || /^(?:src\/|qa\/|index\.html$|playwright\.(?:mobile|production)\.config\.mjs$)/.test(path)),
    physics: paths.some(path => !cloudOnly.test(path) && (workflow.test(path) || common.test(path) || /^(?:src\/(?:domain|application|infrastructure|adapters)\/|qa\/(?:lanes|optimization|race-analysis)\/|tests\/(?:fixtures|domain)\/|tsconfig[^/]*\.json$)/.test(path))),
  }
}

if (process.argv[1]?.endsWith('/android-ci-native-required.mjs')) {
  if (process.argv[2] === 'compare') {
    console.log(onlyNonProductChanges(JSON.parse(readFileSync(process.argv[3], 'utf8'))))
  } else {
    const policy = buildPolicy(process.env.EVENT_NAME, process.env.BASE_SHA)
    console.log(`native=${policy.native}\nrelease=${policy.release}`)
    for (const [name, enabled] of Object.entries(qaScope(process.env.EVENT_NAME, process.env.BASE_SHA))) console.log(name + '=' + enabled)
  }
}
