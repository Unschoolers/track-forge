import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

// The standalone admin site is deployed independently of the game.
const adminOnlyPath = /^(?:apps\/admin\/|src\/ui\/admin\/|\.github\/workflows\/admin-pages\.yml$)/

// QA code, test fixtures, CI orchestration and documentation do not ship in the application.
const nonProductPath = /^(?:apps\/api\/|tests\/|qa\/|docs\/|README\.md$|playwright\.(?:mobile|production)\.config\.mjs$|android\/app\/src\/(?:test|androidTest)\/|src-tauri\/tests\/|\.github\/workflows\/|scripts\/android-ci-native-required\.mjs$|scripts\/android-ci-native-required\.d\.mts$)/

// Platform-specific paths select only their owning native target. Shared bridge,
// dependency, packaging and unknown paths conservatively select both targets.
const androidPath = /^(?:android\/|capacitor\.config\.[^/]+$|scripts\/(?:android-build-policy\.mjs|VerifyApkSigner\.java|test-apk-signer\.sh|sign-play-bundle\.sh)$|\.github\/workflows\/play-aab\.yml$|src\/application\/androidBackNavigation\.ts$|src\/infrastructure\/multiplayer\/androidNearby\.ts$)/
const windowsPath = /^(?:src-tauri\/|src\/infrastructure\/updates\/windowsPortableUpdate\.ts$)/
const sharedBridge = /^src\/infrastructure\/(?:auth\/nativeCloudProgress\.ts|export\/trackExport\.ts|feedback\/hapticsAdapter\.ts|multiplayer\/(?:lanNearby|selectNearbyConnection)\.ts)$/
const webOnly = /^(?:apps\/api\/|src\/|public\/|tests\/|qa\/(?:browser|production)\/|playwright\.(?:mobile|production)\.config\.mjs$|docs\/|README\.md$|index\.html$|trackforge\.html$)/

export function nativeScope(paths) {
  let android = paths.length === 0
  let windows = android
  for (const path of paths) {
    if (adminOnlyPath.test(path)) continue
    if (androidPath.test(path)) android = true
    else if (windowsPath.test(path)) windows = true
    else if (sharedBridge.test(path) || !webOnly.test(path)) android = windows = true
  }
  return { android, windows }
}

export function requiresNative(paths) {
  const { android, windows } = nativeScope(paths)
  return android || windows
}

export function requiresRelease(paths) {
  return paths.some(path => !adminOnlyPath.test(path) && !nonProductPath.test(path))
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

// Only explicit dispatch publishes binaries. Main pushes verify the affected platforms.
export function buildPolicy(eventName, baseSha, diff = execFileSync) {
  if (eventName === 'pull_request') {
    let scope
    try { scope = nativeScope(changedPaths(baseSha, diff)) }
    catch (error) {
      console.warn('Could not determine native scope; running both native checks.', error)
      scope = { android: true, windows: true }
    }
    return { ...scope, native: scope.android || scope.windows, release: false }
  }
  if (eventName === 'workflow_dispatch') return { native: true, android: true, windows: true, release: true }
  if (eventName !== 'push') throw new Error('Unsupported build event: ' + eventName)
  const paths = changedPaths(baseSha, diff)
  const relevant = paths.filter(path => !nonProductPath.test(path) ||
    /^(?:android\/|src-tauri\/|\.github\/workflows\/build\.yml$|scripts\/android-ci-native-required\.mjs$)/.test(path))
  const scope = relevant.length ? nativeScope(relevant) : { android: false, windows: false }
  return { ...scope, native: scope.android || scope.windows, release: false }
}

// The dashboard imports shared source, UI, domain and bundled assets. Skip only
// known unrelated paths; unknown inputs and missing history must build it.
const adminUnrelatedPath = /^(?:apps\/api\/|android\/|src-tauri\/|docs\/|tests\/|qa\/|README\.md$|AGENTS\.md$|playwright\.(?:mobile|production)\.config\.mjs$)/
export function adminScope(eventName, baseSha, diff = execFileSync) {
  if (eventName === 'workflow_dispatch') return true
  try { return changedPaths(baseSha, diff).some(path => !adminUnrelatedPath.test(path)) }
  catch (error) {
    console.warn('Could not determine admin scope; building dashboard.', error)
    return true
  }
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
  const nonPhysics = /^(?:src\/domain\/community\/|src\/domain\/progression\/(?:inbox|friends|outfits|racerCards|rewardReveal)\.ts$|src\/application\/progression\/(?:completeInbox|cloudRewardQueue|cloudHttp|cloudSyncRetry|deviceSession)\.ts$|src\/(?:application|infrastructure)\/updates\/|src\/infrastructure\/feedback\/)/
  const cloudOnly = /^(?:src\/application\/progression\/(?:cloudProgress|cloudActivityQueue|personalSync|startupCloudSync)\.ts|src\/infrastructure\/auth\/[^/]+\.ts)$/
  return {
    lanes: paths.some(path => workflow.test(path) || common.test(path) || /^(?:src\/domain\/|qa\/lanes\/|tests\/domain\/ai[^/]*\.test\.ts$)/.test(path)),
    mobile: paths.some(path => !adminOnlyPath.test(path) && (workflow.test(path) || common.test(path) || /^(?:src\/|qa\/|index\.html$|playwright\.(?:mobile|production)\.config\.mjs$)/.test(path))),
    physics: paths.some(path => !cloudOnly.test(path) && !nonPhysics.test(path) && (workflow.test(path) || common.test(path) || /^(?:src\/(?:domain|application|infrastructure|adapters)\/|qa\/(?:lanes|optimization|race-analysis)\/|tests\/(?:fixtures|domain)\/|tsconfig[^/]*\.json$)/.test(path))),
  }
}

if (process.argv[1]?.endsWith('/android-ci-native-required.mjs')) {
  if (process.argv[2] === 'compare') {
    console.log(onlyNonProductChanges(JSON.parse(readFileSync(process.argv[3], 'utf8'))))
  } else {
    const policy = buildPolicy(process.env.EVENT_NAME, process.env.BASE_SHA)
    for (const [name, enabled] of Object.entries(policy)) console.log(name + '=' + enabled)
    for (const [name, enabled] of Object.entries(qaScope(process.env.EVENT_NAME, process.env.BASE_SHA))) console.log(name + '=' + enabled)
    console.log('admin=' + adminScope(process.env.EVENT_NAME, process.env.BASE_SHA))
  }
}
