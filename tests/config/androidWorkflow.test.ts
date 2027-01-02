import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { buildPolicy, nativeScope, nativeRequired, onlyNonProductChanges, requiresNative, requiresRelease, qaScope, adminScope } from '../../scripts/android-ci-native-required.mjs'

const baseSha = 'a'.repeat(40)

describe('Android CI selection', () => {
  it('skips native only for known web, test, and documentation paths', () => {
    expect(requiresNative(['src/game.ts', 'public/icon.png', 'tests/game.test.ts', 'docs/guide.md'])).toBe(false)
    for (const path of ['android/app/build.gradle', 'package.json', 'package-lock.json', 'capacitor.config.json', 'vite.config.ts', 'scripts/build.mjs', '.github/workflows/build.yml', 'new-directory/file']) {
      expect(requiresNative([path]), path).toBe(true)
    }
    expect(requiresNative([])).toBe(true)
  })

  it('does not trigger native compilation for browser-only QA and configuration changes', () => {
    const webAndQa = ['src/ui/components/raceFlyover.ts', 'tests/ui/raceFlyoverRenderer.test.ts',
      'qa/browser/race-picker.spec.mjs', 'qa/production/race-start.spec.mjs',
      'playwright.mobile.config.mjs', 'playwright.production.config.mjs']
    expect(requiresNative(webAndQa)).toBe(false)
    for (const path of ['android/app/src/main/AndroidManifest.xml', 'src-tauri/Cargo.toml',
      'scripts/android-ci-native-required.mjs',
      'playwright.mobile.config.mjs.backup', '.github/workflows/build.yml', 'package-lock.json']) {
      expect(requiresNative([...webAndQa, path]), path).toBe(true)
    }
  })

  it('skips unrelated QA, documentation and CI on PRs and main pushes', () => {
    const files = ['qa/lanes/fixture.json', 'qa/optimization/worker.mjs', 'qa/unknown/build.mjs',
      'docs/guide.md', 'AGENTS.md', '.github/workflows/coverage.yml', '.github/workflows/deploy-api.yml',
      'scripts/android-ci-native-required.d.mts']
    for (const event of ['pull_request', 'push']) {
      for (const file of files) {
        expect(buildPolicy(event, baseSha, () => `${file}\0`), file)
          .toEqual({ native: false, android: false, windows: false, release: false })
      }
      expect(buildPolicy(event, baseSha, () => [...files, 'src-tauri/src/main.rs'].join('\0')))
        .toEqual({ native: true, android: false, windows: true, release: false })
      expect(buildPolicy(event, baseSha, () => [...files, '.github/workflows/build.yml'].join('\0')))
        .toEqual({ native: true, android: true, windows: true, release: false })
      expect(buildPolicy(event, baseSha, () => '.github/workflows/play-aab.yml\0'))
        .toEqual({ native: true, android: true, windows: false, release: false })
    }
  })

  it('keeps the PR native fallback for invalid bases or failed diffs', () => {
    expect(nativeRequired('push', baseSha)).toBe(true)
    expect(nativeRequired('workflow_dispatch', baseSha)).toBe(true)
    expect(nativeRequired('pull_request', 'invalid')).toBe(true)
    expect(nativeRequired('pull_request', baseSha, () => { throw new Error('missing base') })).toBe(true)
  })

  it('checks both names of renamed files and handles NUL-delimited names', () => {
    const diff = vi.fn(() => 'src/old name.ts\0android/new name.ts\0')
    expect(nativeRequired('pull_request', baseSha, diff)).toBe(true)
    expect(diff).toHaveBeenCalledWith('git', ['diff', '--no-renames', '--name-only', '-z', baseSha, 'HEAD'], expect.any(Object))
    expect(nativeRequired('pull_request', baseSha, () => 'src/a.ts\0')).toBe(false)
  })
})

describe('Independent native targets', () => {
  it.each([
    ['android/app/build.gradle', true, false],
    ['capacitor.config.json', true, false],
    ['src/infrastructure/multiplayer/androidNearby.ts', true, false],
    ['src-tauri/src/main.rs', false, true],
    ['src/infrastructure/updates/windowsPortableUpdate.ts', false, true],
    ['src/infrastructure/multiplayer/lanNearby.ts', true, true],
    ['src/infrastructure/auth/cloudSessionFetch.ts', true, true],
    ['src/infrastructure/auth/browserCloudProgress.ts', false, false],
    ['package-lock.json', true, true],
    ['vite.config.ts', true, true],
    ['unknown/path', true, true],
    ['src/main.ts', false, false],
    ['qa/browser/music.spec.mjs', false, false],
    ['src/ui/game.ts', false, false],
    ['public/icon.png', false, false],
    ['scripts/android-build-policy.mjs', true, false],
    ['unknown/new-file', true, true],
  ] as const)('scopes %s to Android=%s and Windows=%s without publishing on PR or push', (path, android, windows) => {
    expect(nativeScope([path])).toEqual({ android, windows })
    const diff = () => `${path}\0`
    const expected = { native: android || windows, android, windows, release: false }
    expect(buildPolicy('pull_request', baseSha, diff)).toEqual(expected)
    expect(buildPolicy('push', baseSha, diff)).toEqual(expected)
  })

  it('combines platform changes and keeps native-test-only pushes platform-specific', () => {
    expect(nativeScope(['android/app/build.gradle', 'src-tauri/Cargo.toml'])).toEqual({ android: true, windows: true })
    expect(buildPolicy('push', baseSha, () => 'android/app/src/test/a.java\0'))
      .toEqual({ native: true, android: true, windows: false, release: false })
    expect(buildPolicy('push', baseSha, () => 'src-tauri/tests/a.rs\0'))
      .toEqual({ native: true, android: false, windows: true, release: false })
  })
})

describe('Explicit release eligibility', () => {
  const testPaths = ['tests/ui/a.test.ts', 'qa/browser/a.spec.mjs', 'qa/production/a.spec.mjs',
    'qa/lanes/fixture.json', 'docs/testing-guidelines.md', 'scripts/android-ci-native-required.d.mts', 'README.md', 'playwright.mobile.config.mjs']
  const diffOf = (paths: string[]) => () => `${paths.join('\0')}\0`

  it('verifies test/docs-only and empty main pushes without releasing', () => {
    expect(buildPolicy('push', baseSha, diffOf(testPaths))).toEqual({ native: false, android: false, windows: false, release: false })
    expect(buildPolicy('push', baseSha, diffOf([]))).toEqual({ native: false, android: false, windows: false, release: false })
    expect(requiresRelease(testPaths)).toBe(false)
  })

  it('verifies CI changes without publishing a new game version', () => {
    expect(buildPolicy('push', baseSha, diffOf([...testPaths, '.github/workflows/build.yml',
      'scripts/android-ci-native-required.mjs'])))
      .toEqual({ native: true, android: true, windows: true, release: false })
    expect(requiresRelease(['.github/workflows/build.yml', 'scripts/android-ci-native-required.mjs'])).toBe(false)
  })

  it('runs native tests without publishing when only native tests change', () => {
    expect(buildPolicy('push', baseSha, diffOf(['android/app/src/test/a.java', 'src-tauri/tests/a.rs'])))
      .toEqual({ native: true, android: true, windows: true, release: false })
  })

  it('does not release a PR, including an unknown or failing diff, and permits explicit manual builds', () => {
    expect(buildPolicy('pull_request', baseSha, diffOf(['src/game.ts']))).toEqual({ native: false, android: false, windows: false, release: false })
    expect(buildPolicy('pull_request', baseSha, () => { throw new Error('missing base') }))
      .toEqual({ native: true, android: true, windows: true, release: false })
    expect(buildPolicy('workflow_dispatch', '')).toEqual({ native: true, android: true, windows: true, release: true })
  })

  it('allows an in-flight verified release to remain latest after test-only commits', () => {
    const testFile = { filename: 'tests/ui/a.test.ts', status: 'modified' }
    const comparison = { status: 'ahead', files: [testFile] }
    expect(onlyNonProductChanges(comparison)).toBe(true)
    expect(onlyNonProductChanges({ ...comparison, files: [] })).toBe(true)
    expect(onlyNonProductChanges({ ...comparison, status: 'diverged' })).toBe(false)
    expect(onlyNonProductChanges({ ...comparison, files: undefined })).toBe(false)
    expect(onlyNonProductChanges({ ...comparison, files: Array.from({ length: 300 }, () => testFile) })).toBe(false)
    expect(onlyNonProductChanges({ ...comparison, files: [testFile, { filename: 'src/game.ts' }] })).toBe(false)
    expect(onlyNonProductChanges({ ...comparison, files: [
      { filename: 'tests/game.ts', status: 'renamed', previous_filename: 'src/game.ts' },
    ] })).toBe(false)
    expect(onlyNonProductChanges({ ...comparison, files: [
      { filename: 'tests/game.ts', status: 'renamed' },
    ] })).toBe(false)
  })

  it('fails visibly instead of publishing when the previous main revision cannot be resolved', () => {
    expect(() => buildPolicy('push', '0'.repeat(40), diffOf(testPaths))).toThrow()
    expect(() => buildPolicy('push', baseSha, () => { throw new Error('missing base') })).toThrow('missing base')
  })
})

it('keeps full web checks and gates publishing on Android, JavaScript, and Windows verification', () => {
  const workflow = readFileSync('.github/workflows/build.yml', 'utf8')
  expect(workflow).toMatch(/\n {2}push:\s*\n {4}branches: \[main\]\s*\n {2}pull_request:\s*\n {4}types:.*\n {2}workflow_dispatch:/)
  // CI typechecks once up front, then bundles the same verified sources.
  expect(workflow.match(/^ +run: npx --no-install vite build[ \t]*$/gm)).toHaveLength(1)
  const verifyJob = workflow.split('\n  frontend-checks:\n')[1]?.split('\n  web-build:')[0] ?? ''
  expect(verifyJob.match(/npm ci/g)).toHaveLength(1)
  expect(verifyJob).toContain('npm run test:ai:matrix')
  expect(workflow).not.toContain('\n  verify:\n')
  expect(workflow).not.toContain('\n  ai-matrix:\n')
  const seasonalGate = verifyJob.split(/\n {6}- /).find(step => /^[ \t]+npm run verify:seasonal-boundaries[ \t]*$/m.test(step)) ?? ''
  expect(seasonalGate).not.toBe('')
  // This check must run after successful installation even when another static gate fails.
  expect(seasonalGate.match(/^ {8}if:.*$/gm)).toEqual([`        if: \${{ !cancelled() && steps.install.outcome == 'success' }}`])
  expect(seasonalGate).toContain('node --test scripts/verify-seasonal-boundaries.test.mjs')
  // The complete fast suite already includes every Content Studio component test.
  expect(verifyJob).not.toContain('run: npm run test:content-studio')
  expect(verifyJob).toContain('run: npm run build:admin')
  expect(workflow.match(/npm run test:fast -- --maxWorkers=4/g)).toHaveLength(1)
  const scripts = JSON.parse(readFileSync('package.json', 'utf8')).scripts
  expect(scripts['test:fast']).not.toContain('--pool=vmForks')
  expect(scripts['test:fast']).not.toContain('--pool=vmThreads')
  expect(scripts['test:fast']).not.toContain('--vmMemoryLimit')
  expect(scripts['test:fast']).not.toContain('--no-isolate')
  expect(scripts['test:fast']).toContain('--exclude tests/domain/aiFourCarHardImprovements.test.ts')
  expect(workflow.match(/npm run test:ai:matrix/g)).toHaveLength(1)
  expect(workflow.match(/npm run lint/g)).toHaveLength(1)
  expect(workflow).toContain('needs: [web-build, android, windows, mobile-chromium, production-smoke, lanes]')
  expect(workflow).toContain("needs.web-build.outputs.release == 'true'")
  expect(workflow).toContain("if: github.ref == 'refs/heads/main' && needs.web-build.outputs.release == 'true' && github.event_name == 'workflow_dispatch'")
  expect(workflow).toContain('github.event.pull_request.number || github.run_id')
  expect(workflow).toContain('group: android-release-main')
  expect(workflow).toContain('github.event.pull_request.base.sha || github.event.before')
  expect(workflow).toContain("if: needs.web-assets.outputs.android == 'true'")
  expect(workflow).toContain("if: needs.web-assets.outputs.windows == 'true'")
  expect(workflow).toContain(`artifact-ids: \${{ needs.web-build.outputs.web_artifact_id }}`)
  expect(workflow).toContain('bash ../scripts/gradle-ci-retry.sh testDebugUnitTest assembleDebug --build-cache')
  expect(readFileSync('.github/workflows/play-aab.yml', 'utf8')).toContain('bash ../scripts/gradle-ci-retry.sh :app:bundleRelease --build-cache')
  expect(workflow).toContain('Nearby LAN multiplayer supports Windows and Android')
  expect(workflow).toContain('GitHub release-notes API failed after three attempts.')
  expect(workflow).toContain('GitHub release creation failed after three attempts.')
  expect(workflow).toContain('runs-on: windows-latest')
  expect(workflow).toContain('cargo build --manifest-path src-tauri/Cargo.toml --release --locked --timings')
  expect(workflow).toContain(`artifact-ids: \${{ needs.windows.outputs.exe_artifact_id }}`)

  expect(workflow).toContain('assets=(trackforge-debug.apk windows-exe/TrackForge.exe play-bundle/trackforge-play.aab)')
  expect(workflow).toContain(`gh release create "$tag" "\${assets[@]}" --repo`)
  expect(workflow).toContain(`for file in "\${assets[@]}"`)
  expect(workflow).toContain('gh release upload "$tag" "$file" --repo')
  expect(workflow).not.toContain('--clobber')
  expect(workflow).toContain('VITE_TRACKFORGE_UPDATE_CHANNEL: production')
  expect(workflow).not.toMatch(/TRACKFORGE_UPDATE_CHANNEL: preview|dist-preview|preview_web_artifact_id|preview_apk_artifact_id|trackforge-preview/)
  expect(workflow).not.toContain('VITE_TRACKFORGE_CLOUD_PREVIEW:')
  expect(workflow).not.toContain('VITE_TRACKFORGE_CLOUD_INVENTORY_PREVIEW:')
  expect(workflow).not.toContain('inputs.auth_preview')
  expect(workflow).toContain('actions/upload-artifact@')
})

it('publishes the same production artifact to itch.io only on verified manual main releases', () => {
  const workflow = readFileSync('.github/workflows/build.yml', 'utf8').replace(/\r\n/g, '\n')
  const job = workflow.split('\n  deploy-itch:\n')[1]?.split(/\n {2}[a-z-]+:\n/)[0] ?? ''
  expect(job).toContain('needs: [web-build, mobile-chromium, production-smoke, lanes]')
  expect(job).toContain("if: github.ref == 'refs/heads/main' && needs.web-build.outputs.release == 'true' && github.event_name == 'workflow_dispatch'")
  expect(job).toContain('environment: itch-production')
  expect(job).toContain('group: wheeligans-itch-html5')
  expect(job).toContain('cancel-in-progress: false')
  expect(job).toContain(`artifact-ids: \${{ needs.web-build.outputs.web_artifact_id }}`)
  expect(job).toContain('path: dist')
  expect(job).toContain('merge-multiple: true')
  expect(job).not.toMatch(/: write|azure\/login|npm (ci|run build)|vite build|continue-on-error/)
  expect(workflow).toContain(`version_name: \${{ steps.version.outputs.TRACKFORGE_VERSION_NAME }}`)
  expect(job).toContain(`VERSION_NAME: \${{ needs.web-build.outputs.version_name }}`)
  expect(job).toMatch(/butler\/releases\/download\/v\d+\.\d+\.\d+\/butler-linux-amd64\.zip/)
  expect(job).toMatch(/[0-9a-f]{64} +butler\.zip/)
  expect(job).toContain(`BUTLER_PATH: \${{ runner.temp }}/itch-tools/linux-amd64/butler`)
  const upload = job.indexOf('node scripts/itch-release.mjs dist "$VERSION_NAME"')
  expect(job.indexOf('sha256sum --check')).toBeGreaterThan(0)
  expect(upload).toBeGreaterThan(job.indexOf('sha256sum --check'))
  const step = job.split('\n      - ').find(value => value.includes('node scripts/itch-release.mjs'))
  expect(step).toContain(`BUTLER_API_KEY: \${{ secrets.BUTLER_API_KEY }}`)
  expect(workflow.match(/secrets\.BUTLER_API_KEY/g)).toHaveLength(1)
  expect(workflow).toContain('scripts/itch-release.test.mjs')
})

it('deploys the verified web build independently of native packaging on manual main releases', () => {
  const workflow = readFileSync('.github/workflows/build.yml', 'utf8').replace(/\r\n/g, '\n')
  const deploy = workflow.split('\n  deploy-web:\n')[1]?.split(/\n {2}[a-z-]+:\n/)[0] ?? ''
  expect(deploy).toContain('needs: [web-build, mobile-chromium, production-smoke, lanes]')
  expect(deploy).toContain("if: github.ref == 'refs/heads/main' && needs.web-build.outputs.release == 'true' && github.event_name == 'workflow_dispatch'")
  expect(deploy).toContain('environment: azure-prod')
  expect(deploy).toContain('group: wheeligans-web-production')
  expect(deploy).toContain('cancel-in-progress: false')
  expect(deploy).toContain(`artifact-ids: \${{ needs.web-build.outputs.web_artifact_id }}`)
  expect(deploy).toContain(`BUILD_ATTEMPT: \${{ needs.web-build.outputs.build_attempt }}`)
  expect(deploy).toContain('cp config/staticwebapp.config.json dist/')
  expect(deploy).toContain('azure/login@v2')
  expect(deploy).toContain('az staticwebapp secrets list --name wheeligans-play')
  expect(deploy).toContain('::add-mask::')
  expect(deploy).toContain('skip_app_build: true')
  expect(deploy).toContain('skip_api_build: true')
  expect(deploy).not.toMatch(/contents: write|secrets\.|npm (ci|run build)|vite build/)
  const upload = deploy.indexOf('Azure/static-web-apps-deploy@')
  expect(deploy.indexOf('browser-release.mjs stage dist')).toBeGreaterThan(0)
  expect(upload).toBeGreaterThan(deploy.indexOf('browser-release.mjs stage dist'))
  expect(deploy.indexOf('browser-release.mjs verify dist')).toBeGreaterThan(upload)
  expect(workflow).toContain('scripts/browser-release.test.mjs')
  const promotion = workflow.split('\n  promote-client-version:\n')[1] ?? ''
  expect(promotion).toContain('needs: [android, sign-and-release, deploy-web]')
  expect(promotion.indexOf('browser-release.mjs compatible')).toBeGreaterThan(0)
  expect(promotion.indexOf('browser-release.mjs compatible')).toBeLessThan(promotion.indexOf('bash scripts/promote-client-version.sh'))
})

it('publishes only filtered player notes from the previous published APK', () => {
  const workflow = readFileSync('.github/workflows/build.yml', 'utf8')
  const publish = workflow.split('\n  sign-and-release:\n')[1]?.split('\n  promote-client-version:')[0] ?? ''
  expect(publish).toContain('pull-requests: read')
  expect(publish).toContain('-f previous_tag_name="$previous_tag"')
  expect(publish).toContain('node scripts/player-release-notes.mjs generated-notes.md "$GH_REPO" > player-notes.md')
  expect(publish).toContain('cat player-notes.md')
  expect(publish).not.toContain('cat generated-notes.md')
  expect(workflow).toContain('scripts/player-release-notes.test.mjs')
  expect(publish.indexOf('node scripts/player-release-notes.mjs')).toBeLessThan(publish.indexOf('gh release create'))
})

it('smoke-tests the exact verified web artifact rather than rebuilding it in CI', () => {
  const workflow = readFileSync('.github/workflows/build.yml', 'utf8')
  const web = workflow.split('\n  web-assets:\n')[1]?.split('\n  frontend-checks:')[0] ?? ''
  const smoke = workflow.split('\n  production-smoke:\n')[1]?.split('\n  matched-physics:')[0] ?? ''
  expect(web).toContain("if: needs.build-scope.outputs.android == 'true' || needs.build-scope.outputs.windows == 'true' || needs.build-scope.outputs.mobile == 'true'")
  expect(web).toContain('id: web-artifact')
  expect(smoke).toContain('needs: web-assets')
  expect(smoke).toContain(`artifact-ids: \${{ needs.web-assets.outputs.web_artifact_id }}`)
  expect(smoke).toContain('path: dist')
  expect(smoke.indexOf('actions/download-artifact@')).toBeGreaterThanOrEqual(0)
  expect(smoke.indexOf('actions/download-artifact@')).toBeLessThan(smoke.indexOf('npm run qa:mobile:production'))
  const config = readFileSync('playwright.production.config.mjs', 'utf8')
  expect(config).toContain("process.env.GITHUB_ACTIONS === 'true'")
  expect(config).toContain(`test -f dist/index.html && \${preview}`)
  expect(config).toContain(`npm run build && \${preview}`)
})

it('resolves Windows dependencies before restoring a profile-specific cache', () => {
  const workflow = readFileSync('.github/workflows/build.yml', 'utf8')
  const windows = workflow.split('\n  windows:\n')[1]?.split('\n  lanes:')[0] ?? ''
  const resolve = windows.indexOf('cargo generate-lockfile --manifest-path src-tauri/Cargo.toml')
  const cache = windows.indexOf('Swatinem/rust-cache@v2')
  expect(resolve).toBeGreaterThanOrEqual(0)
  expect(cache).toBeGreaterThan(resolve)
  expect(windows).toContain(`key: \${{ needs.web-assets.outputs.release == 'true' && 'release' || 'debug' }}`)
  expect(windows).toContain('path: src-tauri/target/cargo-timings/*.html')
})

it('keeps Windows packaging release-only and scopes Play validation to Android inputs', () => {
  const workflow = readFileSync('.github/workflows/build.yml', 'utf8')
  const releaseOnly = "if: needs.web-assets.outputs.release == 'true'"
  for (const step of ['Compile portable Windows application with embedded game assets',
    'Validate and stage standalone Windows executable', 'Upload portable Windows executable']) {
    expect(workflow).toContain(`- name: ${step}\n        ${releaseOnly}`)
  }
  expect(workflow).toContain("- name: Test Windows LAN handshake and native contracts\n        if: needs.web-assets.outputs.release != 'true'\n        run: cargo test --manifest-path src-tauri/Cargo.toml --bin trackforge --locked --timings")
  expect(workflow).toContain("- name: Test Windows native contracts in release profile\n        if: needs.web-assets.outputs.release == 'true'\n        run: cargo test --manifest-path src-tauri/Cargo.toml --release --bin trackforge --locked --timings")
  const play = readFileSync('.github/workflows/play-aab.yml', 'utf8')
  expect(play).not.toContain("'src/main.ts'")
  expect(play).not.toContain("'src/ui/modals/optionsModal.ts'")
  expect(play).toContain("'android/**'")
  expect(play).toContain("'capacitor.config.*'")
  expect(play).toContain("'package*.json'")
  expect(play).toContain("'vite.config.ts'")
})

it('stamps the packaged verifier digest before producing each game bundle', () => {
  const frontend = readFileSync('.github/workflows/build.yml', 'utf8')
  const web = frontend.split('\n  web-assets:\n')[1]?.split('\n  frontend-checks:')[0] ?? ''
  const play = readFileSync('.github/workflows/play-aab.yml', 'utf8')
  const stamp = 'run: bash scripts/stamp-physics-version.sh'
  for (const [job, builds] of [[web, ['run: npx --no-install vite build']],
    [play, ['run: npm run android:sync']]] as const) {
    expect(job).toContain(stamp)
    const position = job.indexOf(stamp)
    expect(job.slice(0, position)).toMatch(/node-version: 24\s+cache: npm\s+cache-dependency-path: apps\/api\/package-lock.json/)
    for (const build of builds) {
      const buildPosition = job.indexOf(build)
      expect(buildPosition).toBeGreaterThan(position)
      expect(job.slice(position, buildPosition)).toContain('node-version: 26')
    }
  }
  expect(play).toContain("'scripts/stamp-physics-version.sh'")
  expect(play).toContain('VITE_TRACKFORGE_UPDATE_CHANNEL: play')
  expect(play).toContain('Play build must not install APK updates')
  expect(play).toContain("('GITHUB_SHA', 'VITE_TRACKFORGE_PHYSICS_VERSION')")
})

it('provisions the stable API 37.0 SDK package and checks the installed platform', () => {
  const workflow = readFileSync('.github/workflows/build.yml', 'utf8')
  expect(workflow).toContain("'platforms;android-37.0'")
  expect(workflow).not.toContain("'platforms;android-37'")
  expect(workflow).toContain('platforms/android-37.0/android.jar')
  expect(workflow).toContain('--channel=0')
})

it('uses the AGP 9 supported default R8 rules without disabling optimization checks', () => {
  const gradle = readFileSync('android/app/build.gradle', 'utf8')
  expect(gradle).toContain("getDefaultProguardFile('proguard-android-optimize.txt')")
  expect(gradle).not.toContain("getDefaultProguardFile('proguard-android.txt')")
})


describe('Consolidated frontend QA selection', () => {
  const scope = (...paths: string[]) => qaScope('pull_request', baseSha, () => paths.join('\0'))
  it('runs targeted regression suites without triggering AI tuning for UI and cloud transport changes', () => {
    expect(scope('src/ui/account.ts')).toEqual({ lanes: false, mobile: true, physics: false })
    expect(scope('src/application/progression/cloudActivityQueue.ts')).toEqual({ lanes: false, mobile: true, physics: false })
    expect(scope('src/domain/race/vehiclePhysics.ts')).toEqual({ lanes: true, mobile: true, physics: true })
    expect(scope('src/infrastructure/auth/nativeCloudProgress.ts', 'src/domain/race/ai/path.ts')).toEqual({ lanes: true, mobile: true, physics: true })
    expect(scope('qa/lanes/scenarios.ts')).toEqual({ lanes: true, mobile: true, physics: true })
    expect(scope('apps/api/src/index.ts')).toEqual({ lanes: false, mobile: false, physics: false })
    expect(scope('.github/workflows/build.yml')).toEqual({ lanes: true, mobile: true, physics: true })
  })

  it('runs every regression when scope cannot be determined', () => {
    expect(qaScope('pull_request', baseSha, () => { throw new Error('missing diff') }))
      .toEqual({ lanes: true, mobile: true, physics: true })
  })

  it('does not publish or compile native clients for API-only changes', () => {
    const diff = () => 'apps/api/src/index.ts\0'
    expect(buildPolicy('push', baseSha, diff)).toEqual({ native: false, android: false, windows: false, release: false })
    expect(buildPolicy('pull_request', baseSha, diff)).toEqual({ native: false, android: false, windows: false, release: false })
    expect(buildPolicy('push', baseSha, () => 'apps/api/src/index.ts\0src/main.ts\0')).toEqual({ native: false, android: false, windows: false, release: false })
  })

  it('preserves deterministic AI, lane, browser and matched physics jobs', () => {
    const workflow = readFileSync('.github/workflows/build.yml', 'utf8')
    expect(workflow).toContain('name: Frontend')
    expect(workflow).toContain('npm run qa:optimize:test')
    expect(workflow).toContain('npm run qa:lanes -- --scenario all --mode both --seeds 1 --fail-on-regressions')
    expect(workflow).toContain('npm run qa:mobile:production')
    expect(workflow).toContain('shard: [1, 2]')
    expect(workflow).toContain(`node qa/browser/shard-list.mjs \${{ matrix.shard }} 2 /tmp/mobile-tests.txt`)
    expect(workflow).toContain('node qa/optimization/comparePhysics.mjs')
    expect(workflow).not.toContain('npm run qa:optimize -- --workers 2 --trials 14')
  })
})

describe('Standalone admin release isolation', () => {
  const paths = ['src/ui/admin/main.ts', 'src/ui/admin/admin.css', 'apps/admin/index.html',
    'apps/admin/vite.config.ts', '.github/workflows/admin-pages.yml', 'tests/ui/adminAnnouncementPanel.test.ts']
  const diff = (...files: string[]) => () => `${files.join('\0')}\0`
  it('does not publish or compile native games for admin-only changes', () => {
    expect(requiresRelease(paths)).toBe(false)
    expect(requiresNative(paths)).toBe(false)
    for (const event of ['push', 'pull_request']) {
      expect(buildPolicy(event, baseSha, diff(...paths))).toEqual({ native: false, android: false, windows: false, release: false })
    }
    expect(qaScope('pull_request', baseSha, diff(...paths))).toEqual({ lanes: false, mobile: false, physics: false })
    expect(onlyNonProductChanges({ status: 'ahead', files: paths.map(filename => ({ filename, status: 'modified' })) })).toBe(true)
  })
  it('detects mixed product changes for release promotion without publishing on push', () => {
    for (const shared of ['src/ui/components/racerReveal.ts', 'src/styles/tokens.css', 'src/main.ts', 'package-lock.json']) {
      expect(buildPolicy('push', baseSha, diff(...paths, shared)).release).toBe(false)
      expect(requiresRelease([...paths, shared])).toBe(true)
    }
    expect(onlyNonProductChanges({ status: 'ahead', files: [
      { filename: 'src/ui/admin/main.ts', previous_filename: 'src/ui/game.ts', status: 'renamed' },
    ] })).toBe(false)
  })
})

it('does not release the game when only admin authentication changes', () => {
  const paths = ['apps/api/src/admin/adminSessions.ts', 'apps/api/src/admin/adminSessionRoutes.ts', 'apps/api/src/admin/adminIdentity.ts',
    'apps/api/src/index.ts', 'src/ui/admin/adminSessionClient.ts', 'src/ui/admin/adminDeviceStore.ts',
    'src/ui/admin/main.ts', 'tests/ui/adminSessionClient.test.ts', 'docs/admin-dashboard.md']
  const diff = () => `${paths.join('\0')}\0`
  expect(buildPolicy('push', baseSha, diff)).toEqual({ native: false, android: false, windows: false, release: false })
  expect(qaScope('pull_request', baseSha, diff)).toEqual({ lanes: false, mobile: false, physics: false })
})


describe('Scoped admin build and deployment', () => {
  const scope = (...paths: string[]) => adminScope('pull_request', baseSha, () => paths.join('\0'))
  it('skips unrelated API, documentation, test, QA and native-only changes', () => {
    expect(scope('apps/api/src/index.ts', 'docs/README.md', 'tests/ui/adminAnnouncementPanel.test.ts',
      'qa/browser/a.spec.mjs', 'android/app/build.gradle', 'src-tauri/Cargo.toml')).toBe(false)
  })
  it.each(['apps/admin/index.html', 'src/ui/admin/main.ts', 'src/styles/tokens.css',
    'src/domain/progression/seasonalQuest.ts', 'src/assets/avatars/blue.webp', 'public/a.png',
    'package-lock.json', '.github/workflows/admin-pages.yml', 'unknown/new-input'])('builds for %s', path => {
    expect(scope(path)).toBe(true)
    expect(adminScope('push', baseSha, () => path)).toBe(true)
  })
  it('builds for explicit dispatch and unknown diff', () => {
    expect(adminScope('workflow_dispatch', '')).toBe(true)
    expect(adminScope('pull_request', baseSha, () => { throw new Error('missing diff') })).toBe(true)
  })
  it('reuses the verified admin artifact and keeps the manual recovery workflow', () => {
    const frontend = readFileSync('.github/workflows/build.yml', 'utf8')
    const admin = readFileSync('.github/workflows/admin-pages.yml', 'utf8')
    expect(frontend).toContain('if: needs.build-scope.outputs.admin == \'true\'')
    expect(frontend).toContain('deploy-admin:\n    needs: web-build')
    expect(frontend).toContain("github.event_name == 'push' && github.ref == 'refs/heads/main'")
    expect(frontend).toContain('actions/upload-pages-artifact@v3')
    expect(frontend).toContain('actions/deploy-pages@v4')
    expect(admin).toContain('workflow_dispatch:')
    expect(admin).not.toContain('pull_request:')
    expect(admin).not.toContain('\n  push:')
  })
})

it('skips matched physics for known non-simulation changes but keeps mixed gameplay checks', () => {
  const paths = ['src/domain/progression/inbox.ts', 'src/domain/progression/friends.ts',
    'src/domain/progression/rewardReveal.ts', 'src/application/progression/completeInbox.ts',
    'src/infrastructure/updates/windowsPortableUpdate.ts', 'src/infrastructure/feedback/musicPlayer.ts']
  const scope = (...files: string[]) => qaScope('pull_request', baseSha, () => files.join('\0'))
  expect(scope(...paths).physics).toBe(false)
  expect(scope(...paths, 'src/domain/race/vehiclePhysics.ts').physics).toBe(true)
  expect(scope('src/domain/progression/vehicleSkins.ts').physics).toBe(true)
  expect(scope('qa/optimization/worker.mjs').physics).toBe(true)
  expect(scope('package-lock.json').physics).toBe(true)
})


it('starts browser, lane and matched physics checks from one scope calculation while retaining release gates', () => {
  const workflow = readFileSync('.github/workflows/build.yml', 'utf8')
  const scope = workflow.split('\n  build-scope:\n')[1]?.split('\n  web-assets:')[0] ?? ''
  const mobile = workflow.split('\n  mobile-chromium:\n')[1]?.split('\n  production-smoke:')[0] ?? ''
  const smoke = workflow.split('\n  production-smoke:\n')[1]?.split('\n  matched-physics:')[0] ?? ''
  expect(scope).not.toMatch(/^ {4}if:/m)
  expect(scope).toContain('node scripts/android-ci-native-required.mjs >> "$GITHUB_OUTPUT"')
  expect(scope).toContain('github.event.pull_request.base.sha || github.event.before')
  expect(scope).toContain('git fetch --no-tags --depth=1 origin "$BASE_SHA"')
  for (const name of ['android', 'windows', 'lanes', 'mobile', 'physics', 'admin', 'release']) {
    expect(scope).toContain(`${name}: \${{ steps.changes.outputs.${name} }}`)
  }
  expect(workflow.match(/node scripts\/android-ci-native-required\.mjs >>/g)).toHaveLength(1)
  expect(scope).not.toContain('npm ci')
  expect(scope).not.toContain('needs:')
  expect(mobile).toContain('needs: build-scope')
  expect(mobile).toContain("if: needs.build-scope.outputs.mobile == 'true'")
  expect(mobile).not.toContain('needs: web-build')
  expect(smoke).toContain('needs: web-assets')
  expect(workflow).toContain("lanes:\n    needs: build-scope\n    if: needs.build-scope.outputs.lanes == 'true'")
  expect(workflow).toContain("matched-physics:\n    needs: build-scope\n    if: needs.build-scope.outputs.physics == 'true'")
  expect(workflow).toContain('needs: [web-build, android, windows, mobile-chromium, production-smoke, lanes]')
  expect(qaScope('workflow_dispatch', '')).toEqual({ lanes: true, mobile: true, physics: false })
  expect(qaScope('push', baseSha)).toEqual({ lanes: false, mobile: false, physics: false })
})

it('reports independent frontend static failures before expensive tests and avoids a redundant typecheck', () => {
  const workflow = readFileSync('.github/workflows/build.yml', 'utf8')
  const web = workflow.split('\n  frontend-checks:\n')[1]?.split('\n  web-build:')[0] ?? ''
  const steps = ['npm ci', 'run: npm run typecheck', 'run: npm run lint', 'run: npm run verify:complexity',
    'run: npm run test:fast -- --maxWorkers=4', 'run: npm run test:ai:matrix']
  let previous = -1
  for (const step of steps) {
    const position = web.indexOf(step)
    expect(position, step).toBeGreaterThan(previous)
    previous = position
  }
  expect(web.match(/run: npm run typecheck/g)).toHaveLength(1)
  expect(web).not.toMatch(/^ +run: npm run build[ \t]*$/m)
  expect(web).not.toContain('continue-on-error')
  const independentCondition = `        if: \${{ !cancelled() && steps.install.outcome == 'success' }}`
  const verificationSteps = web.split(/\n {6}- /)
  expect(verificationSteps.find(step => step.includes('run: npm ci'))).toContain('id: install')
  const independentChecks = ['run: npm run typecheck', 'run: npm run lint', 'run: npm run verify:complexity',
    'scripts/verify-standards.test.mjs', 'npm run verify:ui --', 'npm run verify:seasonal-boundaries']
  for (const check of independentChecks) {
    const step = verificationSteps.find(candidate => candidate.includes(check)) ?? ''
    expect(step.match(/^ {8}if:.*$/gm), check).toEqual([independentCondition])
  }
  for (const check of ['npm run qa:race:test', 'npm run qa:optimize:test', 'npm run test:fast', 'npm run test:ai:matrix']) {
    const step = verificationSteps.find(candidate => candidate.includes(check)) ?? ''
    expect(step, check).not.toBe('')
    expect(step, check).not.toMatch(/^ {8}if:/m)
  }
  const scripts = JSON.parse(readFileSync('package.json', 'utf8')).scripts
  expect(scripts.build).toBe('npm run typecheck && vite build')
})

it('retains the required web-build gate while packaging starts from the exact asset job', () => {
  const workflow = readFileSync('.github/workflows/build.yml', 'utf8')
  const assets = workflow.split('\n  web-assets:\n')[1]?.split('\n  frontend-checks:')[0] ?? ''
  const verify = workflow.split('\n  frontend-checks:\n')[1]?.split('\n  web-build:')[0] ?? ''
  const gate = workflow.split('\n  web-build:\n')[1]?.split('\n  deploy-admin:')[0] ?? ''
  expect(assets).toContain('needs: build-scope')
  expect(verify).toContain('needs: build-scope')
  expect(assets).toContain('run: npx --no-install vite build')
  expect(assets).not.toContain('npm run typecheck')
  expect(gate).toContain('needs: [build-scope, web-assets, frontend-checks]')
  expect(gate).toContain(`if: \${{ always() }}`)
  expect(gate).toContain(`SCOPE_RESULT: \${{ needs.build-scope.result }}`)
  expect(gate).toContain(`ASSETS_RESULT: \${{ needs.web-assets.result }}`)
  expect(gate).toContain(`CHECKS_RESULT: \${{ needs.frontend-checks.result }}`)
  expect(gate).toContain('[[ "$SCOPE_RESULT" == success && "$ASSETS_RESULT" == success && "$CHECKS_RESULT" == success ]]')
  expect(gate).not.toContain('continue-on-error')
  for (const name of ['build_run', 'build_attempt', 'version_name', 'play_version_code', 'web_artifact_id']) {
    expect(gate).toContain(`${name}: \${{ needs.web-assets.outputs.${name} }}`)
  }
  for (const [job, next] of [['android', 'windows'], ['windows', 'lanes'], ['production-smoke', 'matched-physics']]) {
    const packaging = workflow.split(`\n  ${job}:\n`)[1]?.split(`\n  ${next}:\n`)[0] ?? ''
    expect(packaging).toContain('needs: web-assets')
    expect(packaging).toContain(`artifact-ids: \${{ needs.web-assets.outputs.web_artifact_id }}`)
  }
})

describe('Native GitHub release provenance', () => {
  it('passes the CI run and attempt from the build policy to native Gradle', () => {
    const output = execFileSync('node', ['scripts/android-build-policy.mjs', 'version', '910', '2'], { encoding: 'utf8' })
    expect(output.split('\n')).toContain('TRACKFORGE_BUILD_RUN=910')
    expect(output.split('\n')).toContain('TRACKFORGE_BUILD_ATTEMPT=2')
    const workflow = readFileSync('.github/workflows/build.yml', 'utf8')
    const gradle = readFileSync('android/app/build.gradle', 'utf8')
    expect(workflow).toContain('cat "$RUNNER_TEMP/trackforge-version.env" >> "$GITHUB_ENV"')
    expect(gradle).toContain("readGitHubReleaseNumber('TRACKFORGE_BUILD_RUN')")
    expect(gradle).toContain("readGitHubReleaseNumber('TRACKFORGE_BUILD_ATTEMPT')")
    expect(gradle).toContain('buildConfigField "int", "GITHUB_RELEASE_RUN", githubReleaseRun.toString()')
    expect(gradle).toContain('buildConfigField "int", "GITHUB_RELEASE_ATTEMPT", githubReleaseAttempt.toString()')
  })
})


it('includes optional public Firebase configuration in unsigned GitHub and Play builds without requiring credentials', () => {
  const frontend = readFileSync('.github/workflows/build.yml', 'utf8')
  const play = readFileSync('.github/workflows/play-aab.yml', 'utf8')
  const android = frontend.split('\n  android:\n')[1]?.split('\n  windows:\n')[0] ?? ''
  const bundle = play.split('\n  bundle:\n')[1]?.split('\n  sign:')[0] ?? ''
  for (const build of [android, bundle]) {
    expect(build).toContain(`TRACKFORGE_FIREBASE_CONFIG_JSON: \${{ vars.TRACKFORGE_FIREBASE_CONFIG_JSON }}`)
    expect(build).not.toContain('secrets.TRACKFORGE_FIREBASE')
  }
  const gradle = readFileSync('android/app/build.gradle', 'utf8')
  const manifest = readFileSync('android/app/src/main/AndroidManifest.xml', 'utf8')
  expect(gradle).toContain('com.google.firebase:firebase-messaging:')
  expect(gradle).toContain('if (servicesJSON.exists())')
  expect(manifest).toContain('android:name="firebase_messaging_auto_init_enabled" android:value="false"')
  expect(manifest).toContain('android:name=".TrackForgePushService" android:exported="false"')
})

it('keeps the Android release identity aligned with the reused web artifact on partial reruns', () => {
  const workflow = readFileSync('.github/workflows/build.yml', 'utf8')
  const android = workflow.split('\n  android:\n')[1]?.split('\n  windows:')[0] ?? ''
  expect(android).toContain(`WEB_BUILD_RUN: \${{ needs.web-assets.outputs.build_run }}`)
  expect(android).toContain(`WEB_BUILD_ATTEMPT: \${{ needs.web-assets.outputs.build_attempt }}`)
  expect(android).toContain('android-build-policy.mjs version "$WEB_BUILD_RUN" "$WEB_BUILD_ATTEMPT"')
  expect(android).not.toContain('android-build-policy.mjs version "$GITHUB_RUN_NUMBER" "$GITHUB_RUN_ATTEMPT"')
  const promotion = workflow.split('\n  promote-client-version:\n')[1] ?? ''
  expect(promotion).toContain('browser-release.mjs compatible "$BUILD_RUN" "$BUILD_ATTEMPT" "$GITHUB_SHA"')
})

it('promotes the lineup Cup floor only for compatible published native clients', () => {
  const workflow = readFileSync('.github/workflows/build.yml', 'utf8')
  const play = readFileSync('.github/workflows/promote-play-version.yml', 'utf8')
  const promotion = workflow.split('\n  promote-client-version:\n')[1] ?? ''
  expect(promotion).toContain('bash scripts/promote-client-version.sh github "$BUILD_RUN.$BUILD_ATTEMPT" cup-drift-conditions-v1')
  expect(play).toContain("grep -Fxq 'export const CUP_DRIFT_CONDITIONS_CLIENT_CONTRACT = 1'")
  expect(play.indexOf('contract=cup-drift-conditions-v1')).toBeGreaterThan(play.indexOf('contract=cup-lineup-v2'))
  expect(play).toContain("grep -Fxq 'export const CUP_LINEUP_CLIENT_CONTRACT = 2'")
  expect(play.indexOf('contract=cup-lineup-v2')).toBeGreaterThan(play.indexOf('contract=cup-mixed-v1'))
  expect(play).toContain("grep -Fxq 'export const CUP_MIXED_CLIENT_CONTRACT = 1'")
  expect(play.indexOf('contract=cup-mixed-v1')).toBeGreaterThan(play.indexOf('contract=cup-tuned-v1'))
  expect(play).toContain("grep -Fxq 'export const CUP_TUNED_CLIENT_CONTRACT = 1'")
  expect(play.indexOf('contract=cup-tuned-v1')).toBeGreaterThan(play.indexOf('contract=cup-verified-v2'))
})

it('checks the pinned Android SDK before installing it in both unsigned packaging jobs', () => {
  const frontend = readFileSync('.github/workflows/build.yml', 'utf8')
  const play = readFileSync('.github/workflows/play-aab.yml', 'utf8')
  const sdk = (workflow: string) => workflow.split('      - name: Ensure Android SDK 37.0\n')[1]?.split('\n      - ')[0] ?? ''
  expect(sdk(play)).toBe(sdk(frontend))
  expect(sdk(play)).toContain('if [[ ! -f "$ANDROID_HOME/platforms/android-37.0/android.jar"')
  expect(sdk(play)).toContain('test -x "$ANDROID_HOME/build-tools/37.0.0/aapt"')
})

it('automatically builds a signed Play artifact only for a verified official release', () => {
  const frontend = readFileSync('.github/workflows/build.yml', 'utf8')
  const play = readFileSync('.github/workflows/play-aab.yml', 'utf8')
  const automatic = frontend.split('\n  play-aab:\n')[1]?.split('\n  sign-and-release:')[0] ?? ''
  expect(automatic).toContain('needs: [web-build, android, windows, mobile-chromium, production-smoke, lanes]')
  expect(automatic).toContain("if: github.ref == 'refs/heads/main' && needs.web-build.outputs.release == 'true' && github.event_name == 'workflow_dispatch'")
  expect(automatic).toContain('uses: ./.github/workflows/play-aab.yml')
  expect(automatic).toContain(`version_code: \${{ needs.web-build.outputs.play_version_code }}`)
  expect(automatic).toContain(`version_name: \${{ needs.web-build.outputs.version_name }}`)
  expect(automatic).not.toMatch(/secrets:\s*inherit|: write/)
  const signingSecrets = [
    'TRACKFORGE_PLAY_UPLOAD_KEYSTORE_BASE64',
    'TRACKFORGE_PLAY_UPLOAD_STORE_PASSWORD',
    'TRACKFORGE_PLAY_UPLOAD_KEY_PASSWORD',
  ]
  const mappings = automatic.split('\n    secrets:\n')[1]?.split(/\n {4}\S/)[0]?.trim().split('\n')
  expect(mappings?.map(line => line.trim())).toEqual(
    signingSecrets.map(name => `${name}: \${{ secrets.${name} }}`),
  )
  const contract = play.split('\n  workflow_call:\n')[1]?.split('\npermissions:')[0] ?? ''
  for (const name of signingSecrets) {
    expect(contract).toContain(`      ${name}:\n        required: true`)
  }
  const [bundle, sign] = play.split('\n  sign:\n')
  expect(bundle).not.toContain('secrets.')
  expect(sign).toContain('environment: play-signing')
  expect(sign).toContain("github.event_name == 'workflow_dispatch' && github.ref == 'refs/heads/main'")
  expect(sign).toContain('path: trackforge-play.aab')
  expect(sign).toContain('retention-days: 7')
})

it('publishes the verified signed Play bundle by ID before advancing the latest release', () => {
  const play = readFileSync('.github/workflows/play-aab.yml', 'utf8')
  const frontend = readFileSync('.github/workflows/build.yml', 'utf8')
  const publish = frontend.split('\n  sign-and-release:\n')[1]?.split('\n  promote-client-version:')[0] ?? ''
  expect(play).toContain(`value: \${{ jobs.sign.outputs.signed_artifact_id }}`)
  expect(play).toContain(`signed_artifact_id: \${{ steps.signed.outputs.artifact-id }}`)
  expect(play).toMatch(/id: signed\n +uses: actions\/upload-artifact@[^\n]+\n +with:\n +name: trackforge-play-signed-.*\n +path: trackforge-play\.aab\n/)
  expect(play).not.toMatch(/gh release|contents: write/)
  expect(publish).toContain('needs: [web-build, android, windows, play-aab]')
  expect(publish).toContain("if: github.ref == 'refs/heads/main' && needs.web-build.outputs.release == 'true' && github.event_name == 'workflow_dispatch'")
  expect(publish).not.toMatch(/secrets\.TRACKFORGE_PLAY|play-unsigned/)
  expect(publish).toContain(`artifact-ids: \${{ needs.play-aab.outputs.signed_artifact_id }}\n          path: play-bundle`)
  expect(publish).toContain('test -s play-bundle/trackforge-play.aab')
  expect(publish).toContain(`PLAY_VERSION_CODE: \${{ needs.web-build.outputs.play_version_code }}`)
  expect(publish).toContain('[Google Play AAB](%s/trackforge-play.aab)')
  const check = publish.indexOf('node scripts/check-client-release.mjs')
  expect(check).toBeGreaterThan(publish.indexOf('gh release create'))
  expect(publish.indexOf('gh release edit')).toBeGreaterThan(check)
})

it('builds the Steam SDK variant from the same verified web artifact without publishing it to GitHub or Steam', () => {
  const workflow = readFileSync('.github/workflows/build.yml', 'utf8').replace(/\r\n/g, '\n')
  const steam = workflow.split('\n  steam-depot:\n')[1]?.split('\n  lanes:')[0] ?? ''
  expect(steam).toContain('needs: [web-build, web-assets]')
  expect(steam).toContain(`artifact-ids: \${{ needs.web-assets.outputs.web_artifact_id }}`)
  expect(steam).toContain('cargo test --manifest-path src-tauri/Cargo.toml --bin trackforge --locked --features steam-distribution')
  expect(steam).toContain("if: github.ref == 'refs/heads/main' && needs.web-assets.outputs.release == 'true' && github.event_name == 'workflow_dispatch'")
  expect(steam).toContain('cargo build --manifest-path src-tauri/Cargo.toml --release --locked --features steam-distribution')
  expect(steam).toContain('steam-depot/Wheeligans.exe')
  expect(steam).toContain('steam-depot/steam_api64.dll')
  expect(steam).not.toContain('steam_appid.txt')
  expect(steam).not.toContain('gh release')
  expect(steam).not.toContain('steamcmd')
})
