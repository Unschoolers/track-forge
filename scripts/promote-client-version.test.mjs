import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { canPromoteClientRelease } from './check-client-release.mjs'

function runPromotion(scenario, contract) {
  const dir = mkdtempSync(join(tmpdir(), 'release-policy-'))
  try {
    writeFileSync(join(dir, 'az'), `#!/bin/bash
if [[ "$*" == *"config appsettings list"* ]]; then echo 3665.1; exit 0; fi
[[ "$*" == *"config appsettings set"* ]] || exit 1
case "$PROMOTION_CONTRACT" in
  cup-drift-conditions-v1) extra="MIXED LINEUP DRIFT_CONDITIONS" ;;
  cup-lineup-v2) extra="MIXED LINEUP" ;;
  cup-mixed-v1) extra="MIXED" ;;
  cup-tuned-v1) extra="" ;;
  *) exit 1 ;;
esac
for name in ADVANCE CALENDAR ROUND_RULES VERIFIED SHIFTED TUNED $extra; do
  [[ "$*" == *"TRACKFORGE_CUP_\${name}_GITHUB_BUILD=3665.1"* ]] || exit 1
done
if [[ "$PROMOTION_CONTRACT" != cup-lineup-v2 && "$PROMOTION_CONTRACT" != cup-drift-conditions-v1 && "$*" == *TRACKFORGE_CUP_LINEUP_GITHUB_BUILD=* ]]; then exit 1; fi
if [[ "$PROMOTION_CONTRACT" != cup-drift-conditions-v1 && "$*" == *TRACKFORGE_CUP_DRIFT_CONDITIONS_GITHUB_BUILD=* ]]; then exit 1; fi
echo "$*" > "$PROMOTION_STATE"
`, { mode: 0o755 })
    writeFileSync(join(dir, 'curl'), `#!/bin/bash\nif [[ "$*" == *"OPTIONS"* ]]; then printf '%s\\r\\n' '${scenario === 'missing-header' ? 'Access-Control-Allow-Headers: authorization' : 'Access-Control-Allow-Headers: authorization,x-trackforge-client'}'; elif [[ "$*" == *"X-TrackForge-Client:"* ]]; then echo '{"required":false,"minimum":"3665.1"}'; else echo '{"required":true}'; fi\n`, { mode: 0o755 })
    return spawnSync('bash', ['scripts/promote-client-version.sh', 'github', '3665.1', ...(contract ? [contract] : [])], {
      encoding: 'utf8', env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, APP_NAME: 'trackforge-api-prod',
        RESOURCE_GROUP: 'test', PROMOTION_CONTRACT: contract ?? '', PROMOTION_STATE: join(dir, 'promoted'), TRACKFORGE_API_URL: scenario === 'bad-url' ? 'https://other.azurewebsites.net' : 'https://trackforge-api-prod-b4hnfbdydqc7buf4.canadacentral-01.azurewebsites.net' },
    })
  } finally { rmSync(dir, { recursive: true, force: true }) }
}

test('checks the configured production API before accepting an unchanged minimum', () => {
  const result = runPromotion('ok')
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /Release policy already current/)
})


test('Drift conditions promotion enforces its own and all earlier floors', () => {
  const result = runPromotion('ok', 'cup-drift-conditions-v1')
  assert.equal(result.status, 0, result.stderr)
})

test('lineup promotion enforces v2 and every earlier floor', () => {
  const result = runPromotion('ok', 'cup-lineup-v2')
  assert.equal(result.status, 0, result.stderr)
})

test('mixed promotion enforces every earlier floor and the mixed client', () => {
  const result = runPromotion('ok', 'cup-mixed-v1')
  assert.equal(result.status, 0, result.stderr)
})

test('promoting a tuned client atomically promotes all prerequisite floors', () => {
  const result = runPromotion('ok', 'cup-tuned-v1')
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /Published github minimum: 3665.1/)
})

test('rejects an invalid endpoint or missing CORS header with actionable errors', () => {
  const url = runPromotion('bad-url')
  assert.notEqual(url.status, 0)
  assert.match(url.stderr, /Invalid production API URL/)
  const cors = runPromotion('missing-header')
  assert.notEqual(cors.status, 0)
  assert.match(cors.stderr, /CORS preflight/)
})

function publishedRelease(tag, overrides = {}) {
  return {
    tag_name: tag,
    draft: false,
    prerelease: false,
    assets: ['trackforge-debug.apk', 'TrackForge.exe', 'trackforge-play.aab'].map(name => ({ name, state: 'uploaded' })),
    ...overrides,
  }
}

test('a complete manual build can become latest without consulting current main or the latest marker', () => {
  const old = publishedRelease('android-build-3665-1')
  const current = publishedRelease('android-build-3673-1')
  assert.equal(canPromoteClientRelease([[old], [current]], current.tag_name), true)
})

test('a higher published run or retry attempt prevents a downgrade regardless of page order', () => {
  const current = publishedRelease('android-build-3673-2')
  for (const newer of ['android-build-3674-1', 'android-build-3673-10']) {
    assert.equal(canPromoteClientRelease([[publishedRelease(newer)], [current]], current.tag_name), false)
  }
  assert.equal(canPromoteClientRelease([[publishedRelease('android-build-3673-1'), current]], current.tag_name), true)
})

test('draft, prerelease and unrelated tags cannot supersede a stable client release', () => {
  const current = publishedRelease('android-build-3673-1')
  const ignored = [
    publishedRelease('android-build-3674-1', { draft: true }),
    publishedRelease('android-build-3675-1', { prerelease: true }),
    publishedRelease('other-release'),
  ]
  assert.equal(canPromoteClientRelease([[...ignored, current]], current.tag_name), true)
})

test('publication fails closed if the requested release is absent or an asset is missing or not uploaded', () => {
  const tag = 'android-build-3673-1'
  assert.throws(() => canPromoteClientRelease([[]], tag), /Missing published/)
  const current = publishedRelease(tag)
  assert.throws(() => canPromoteClientRelease([[{ ...current, assets: current.assets.slice(1) }]], tag), /Incomplete/)
  current.assets[0].state = 'starter'
  assert.throws(() => canPromoteClientRelease([[current]], tag), /Incomplete/)
})

test('only an uploaded Play bundle can complete the APK and EXE release', () => {
  const tag = 'android-build-3673-1'
  const current = publishedRelease(tag)
  const [apk, exe, bundle] = current.assets
  const preview = { name: 'trackforge-preview.apk', state: 'uploaded' }
  for (const assets of [
    [apk, exe],
    [apk, exe, preview],
    [apk, exe, { ...bundle, state: 'starter' }],
    [apk, exe, { ...bundle, name: 'trackforge-play-unsigned.aab' }],
    [apk, exe, bundle, preview],
    [apk, exe, apk],
  ]) {
    assert.throws(() => canPromoteClientRelease([[{ ...current, assets }]], tag), /Incomplete/)
  }
})

test('an incomplete higher published build still prevents downgrading the latest marker', () => {
  const current = publishedRelease('android-build-3673-1')
  const incomplete = publishedRelease('android-build-3674-1', { assets: [] })
  assert.equal(canPromoteClientRelease([[current, incomplete]], current.tag_name), false)
})

test('a higher published tag prevents promotion even when it retains a legacy preview asset', () => {
  const current = publishedRelease('android-build-3673-1')
  const newer = publishedRelease('android-build-3674-1')
  newer.assets[2].name = 'trackforge-preview.apk'
  assert.equal(canPromoteClientRelease([[current, newer]], current.tag_name), false)
})

test('first Play promotion accepts only the explicit unreleased state and verifies the published minimum', () => {
  const dir = mkdtempSync(join(tmpdir(), 'play-policy-'))
  try {
    writeFileSync(join(dir, 'az'), `#!/bin/bash\nif [[ "$*" == *"config appsettings list"* ]]; then if [[ -f "$PROMOTION_STATE" ]]; then echo 10050; fi; elif [[ "$*" == *"config appsettings set"* && "$*" == *"TRACKFORGE_MIN_PLAY_VERSION_CODE=10050"* ]]; then touch "$PROMOTION_STATE"; else exit 1; fi\n`, { mode: 0o755 })
    writeFileSync(join(dir, 'curl'), `#!/bin/bash\nif [[ "$*" == *"OPTIONS"* ]]; then printf '%s\\r\\n' 'Access-Control-Allow-Headers: authorization,x-trackforge-client'; elif [[ "$*" == *"X-TrackForge-Client:"* ]]; then if [[ -f "$PROMOTION_STATE" ]]; then echo '{"required":false,"minimum":"10050"}'; else echo "$INITIAL_POLICY"; fi; else echo '{"required":true}'; fi\n`, { mode: 0o755 })
    const state = join(dir, 'promoted')
    const run = (channel, version, initial) => spawnSync('bash', ['scripts/promote-client-version.sh', channel, version], {
      encoding: 'utf8', env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, APP_NAME: 'trackforge-api-prod',
        RESOURCE_GROUP: 'test', TRACKFORGE_API_URL: 'https://trackforge-api-prod-b4hnfbdydqc7buf4.canadacentral-01.azurewebsites.net',
        PROMOTION_STATE: state, INITIAL_POLICY: JSON.stringify(initial) },
    })
    const outdated = run('play', '10050', { required: true, minimum: '10051' })
    assert.notEqual(outdated.status, 0)
    assert.match(outdated.stderr, /Published client is not accepted/)
    const wrongChannel = run('github', '4040.1', { required: true, unreleased: true })
    assert.notEqual(wrongChannel.status, 0)
    assert.match(wrongChannel.stderr, /Published client is not accepted/)
    const first = run('play', '10050', { required: true, unreleased: true })
    assert.equal(first.status, 0, first.stderr)
    assert.match(first.stdout, /Published play minimum: 10050/)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
