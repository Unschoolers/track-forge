import { readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { expect, it } from 'vitest'

it('keeps production available during routine deployment and checks readiness after Cosmos', () => {
  const workflow = readFileSync('.github/workflows/deploy-api.yml', 'utf8')
  expect(workflow).not.toMatch(/\b(?:verify_item_io|activate_production)\b/)
  expect(workflow).not.toMatch(/\binputs:/)
  expect(workflow).not.toMatch(/az functionapp config appsettings (?:set|delete)\b/)
  const publish = workflow.indexOf('uses: Azure/functions-action@v1')
  const probe = workflow.indexOf('- name: Verify synthetic Cosmos item lifecycle')
  const readiness = workflow.indexOf('- name: Verify deployed production routes and Android authentication')
  expect(publish).toBeGreaterThan(0)
  expect(probe).toBeGreaterThan(publish)
  expect(readiness).toBeGreaterThan(probe)
  expect(workflow.slice(probe, readiness)).toContain('["players","tracks","records","ghosts","inbox","cups"]')
  expect(workflow.slice(probe, readiness)).toContain('["players","tracks","records","ghosts","sessions","inbox","cups"]')
  expect(workflow.slice(probe, readiness)).toContain('exit 1')
  expect(workflow.slice(probe, readiness)).toContain('.diagnostic //')
  expect(workflow.slice(probe)).not.toMatch(/^\s+if:|continue-on-error:/m)
  const smoke = workflow.slice(readiness)
  expect(smoke).toContain('GET session')
  expect(smoke).toContain('GET inventory')
  expect(smoke).toContain('GET friends')
  expect(smoke).toContain('POST inbox/challenges')
  expect(smoke).toContain('GET inbox/challenges/readiness-probe')
  expect(smoke).toContain('Google sign-in required.')
  expect(smoke).toContain('== 401')
  expect(smoke).toContain('Access-Control-Request-Headers: authorization')
  expect(smoke).toContain('exit 1')
})

it('verifies the same backend dependencies on PRs and main, but deploys only on main', () => {
  const workflow = readFileSync('.github/workflows/deploy-api.yml', 'utf8')
  const pathList = (event: string) => {
    const section = workflow.split(`  ${event}:\n`)[1]?.split(/\n {2}[a-z_]+:/)[0] ?? ''
    return section.split('\n').filter(line => line.startsWith('      - ')).sort()
  }
  const push = pathList('push')
  expect(push).toEqual(pathList('pull_request'))
  for (const path of ['apps/api/**', 'src/domain/**', 'src/application/library/trackImport.ts',
    'src/application/library/trackSignature.ts', 'src/application/race/ghostRecording.ts',
    'src/application/race/ghostReplay.ts', 'tests/fixtures/desertSandAi.trackforge.json', '.github/workflows/deploy-api.yml']) {
    expect(push).toContain(`      - '${path}'`)
  }
  expect(workflow).toContain('name: Backend')
  expect(workflow).toContain('workflow_dispatch:')
  expect(workflow).toContain('branches: [main]')
  const [verification, deployment] = workflow.split('\n  deploy:')
  expect(verification).toContain('npm run verify')
  expect(verification).not.toContain('azure/login')
  expect(verification).not.toContain('id-token: write')
  expect(deployment).toContain("if: github.ref == 'refs/heads/main' && github.event_name != 'pull_request'")
  expect(deployment).toContain('needs: package')
  expect(deployment).toContain('environment: azure-prod')
  expect(workflow).toContain('cancel-in-progress: false')
})

it('packages the local worker and production verifier in the single API artifact', () => {
  const workflow = readFileSync('.github/workflows/deploy-api.yml', 'utf8')
  const packaging = workflow.split('      - name: Package compiled API and runtime dependencies\n')[1]?.split('      - uses: actions/upload-artifact@')[0] ?? ''
  expect(packaging.match(/npm ci --omit=dev/g)).toHaveLength(1)
  expect(packaging).toContain('test -f dist/apps/api/src/index.js')
  expect(packaging).toContain('test -f dist/apps/api/src/replayWorkerEntry.js')
  expect(packaging).toContain('test -f dist/apps/api/src/race-verifier.mjs')
  expect(packaging).toContain('test -f dist/apps/api/src/verification/raceVerifier.js')
  expect(packaging).toContain('commit=$(git rev-parse HEAD)')
  expect(packaging).toContain('"$commit" == "$GITHUB_SHA"')
  expect(packaging).toContain('dist/apps/api/src/infrastructure/build-identity.txt')
  expect(packaging).toContain('zip -qr "$RUNNER_TEMP/trackforge-api.zip" .')
  expect(workflow).not.toContain('trackforge-verifier.zip')
  expect(workflow).not.toContain('TRACKFORGE_VERIFIER_KEY')
})

it('runs migrations only from main using the existing deployment identity and a runtime-scoped key', () => {
  const workflow = readFileSync('.github/workflows/database-migrations.yml', 'utf8')
  expect(workflow).toContain('workflow_dispatch:')
  expect(workflow).not.toMatch(/^ {2}(push|pull_request|schedule):/m)
  expect(workflow).toContain('default: false')
  expect(workflow).toContain(`MIGRATION_ID: \${{ inputs.migration }}`)
  expect(workflow).toContain('run-database-migration.mjs')
  expect(workflow).toContain("if: github.ref == 'refs/heads/main'")
  expect(workflow).toContain('environment: azure-prod')
  expect(workflow).toContain('group: trackforge-api-prod')
  expect(workflow).toContain('cancel-in-progress: false')
  expect(workflow).toContain('id-token: write')
  for (const variable of ['AZURE_CLIENT_ID', 'AZURE_TENANT_ID', 'AZURE_SUBSCRIPTION_ID']) {
    expect(workflow).toContain(`vars.${variable}`)
  }
  expect(workflow).not.toContain('secrets.MIGRATION_FUNCTION_KEY')
  expect(workflow).toContain('--function-name trackForgeDatabaseMigration --query default')
  expect(workflow).not.toMatch(/az functionapp keys list|GITHUB_ENV|GITHUB_OUTPUT/)
  const login = workflow.indexOf('uses: azure/login@v2')
  const retrieve = workflow.indexOf('az functionapp function keys list')
  const mask = workflow.indexOf('::add-mask::$key')
  const probe = workflow.indexOf('Migration endpoint must reject unauthenticated requests')
  const execute = workflow.indexOf('MIGRATION_FUNCTION_KEY="$key" node')
  expect(login).toBeGreaterThan(0)
  expect(retrieve).toBeGreaterThan(login)
  expect(mask).toBeGreaterThan(retrieve)
  expect(probe).toBeGreaterThan(mask)
  expect(execute).toBeGreaterThan(probe)
})


it('checks the account creation key before publishing without exposing it', () => {
  const workflow = readFileSync('.github/workflows/deploy-api.yml', 'utf8')
  const start = workflow.indexOf('      - name: Verify account creation privacy key')
  const end = workflow.indexOf('      - uses: Azure/functions-action@v1', start)
  expect(start).toBeGreaterThan(workflow.indexOf('      - name: Verify production configuration without restarting the API'))
  expect(end).toBeGreaterThan(start)
  const step = workflow.slice(start, end)
  const runBlock = step.split('        run: |\n')[1]
  if (runBlock === undefined) throw new Error('Privacy key guard is missing its run block.')
  const script = runBlock.split('\n').map(line => line.replace(/^ {10}/, '')).join('\n')
  for (const [value, valid] of [['a'.repeat(64), true], ['', false], ['a'.repeat(63), false], ['a'.repeat(65), false], ['A'.repeat(64), false], ['g'.repeat(64), false], [`${'a'.repeat(63)}\n`, false]] as const) {
    const result = spawnSync('bash', ['-eo', 'pipefail', '-c', `az() { printf '%s' "$TEST_VALUE"; }\n${script}`], {
      env: { ...process.env, TEST_VALUE: JSON.stringify(value), RESOURCE_GROUP: 'test', APP_NAME: 'test' }, encoding: 'utf8',
    })
    expect(result.status, result.stderr).toBe(valid ? 0 : 1)
    expect(result.stdout + result.stderr).not.toContain(JSON.stringify(value))
    if (value.length) expect(result.stdout + result.stderr).not.toContain(value)
  }
  const unavailable = spawnSync('bash', ['-eo', 'pipefail', '-c', `az() { return 1; }\n${script}`], {
    env: { ...process.env, RESOURCE_GROUP: 'test', APP_NAME: 'test' }, encoding: 'utf8',
  })
  expect(unavailable.status).toBe(1)
})

it.each([
  ['["4852.1"]', 'github/4852.1', true, '401', ''],
  ['[]', 'github/1.1', true, '401', ''],
  ['[""]', 'github/1.1', true, '401', ''],
  ['["invalid"]', '', false, '401', ''],
  ['["0.1"]', '', false, '401', ''],
  ['[42]', '', false, '401', ''],
  ['["4852.1"]', 'github/4852.1', false, '426', ''],
  ['["4852.1"]', 'github/4852.1', false, '200', ''],
  ['["4852.1"]', 'github/4852.1', false, '401', 'bad-origin'],
  ['["4852.1"]', 'github/4852.1', false, '401', 'bad-error'],
  ['lookup-failed', '', false, '401', ''],
] as const)('checks production authentication with the release floor %s (%s, success %s)', (minimum, header, valid, responseStatus, responseMode) => {
  const workflow = readFileSync('.github/workflows/deploy-api.yml', 'utf8')
  const runBlock = workflow.split('      - name: Verify deployed production routes and Android authentication\n')[1]?.split('        run: |\n')[1]
  if (runBlock === undefined) throw new Error('Production authentication guard is missing its run block.')
  const script = runBlock.split('\n').map(line => line.replace(/^ {10}/, '')).join('\n')
  const mock = [
    'az() { [[ "$*" == *TRACKFORGE_MIN_GITHUB_BUILD* && "$TEST_MINIMUM" != lookup-failed ]] && printf "%s" "$TEST_MINIMUM"; }',
    'sleep() { :; }',
    'curl() {',
    '  local method= header= headers= output=',
    '  while (( $# )); do',
    '    case "$1" in',
    '      -X) method="$2"; shift ;;',
    '      -H) [[ "$2" != X-TrackForge-Client:* ]] || header="$2"; shift ;;',
    '      -D) headers="$2"; shift ;;',
    '      -o) output="$2"; shift ;;',
    '    esac',
    '    shift',
    '  done',
    '  if [[ "$method" == OPTIONS ]]; then',
    '    printf "Access-Control-Allow-Origin: https://trackforge.local\\nAccess-Control-Allow-Headers: authorization,x-trackforge-client\\n" > "$headers"',
    '    printf 204; return',
    '  fi',
    '  [[ "$header" == "X-TrackForge-Client: $TEST_HEADER" ]] || { printf 426; return; }',
    '  origin=https://trackforge.local',
    '  error="Google sign-in required."',
    '  [[ "$TEST_MODE" != bad-origin ]] || origin=https://wrong.example',
    '  [[ "$TEST_MODE" != bad-error ]] || error="Other error."',
    '  printf "Access-Control-Allow-Origin: %s\\n" "$origin" > "$headers"',
    '  printf \'{"error":"%s"}\' "$error" > "$output"',
    '  printf "%s" "$TEST_STATUS"',
    '}',
    'RUNNER_TEMP=$(mktemp -d)',
    'trap \'rm -rf "$RUNNER_TEMP"\' EXIT',
  ].join('\n')
  const result = spawnSync('bash', ['-eo', 'pipefail', '-c', `${mock}\n${script}`], {
    env: { ...process.env, TEST_MINIMUM: minimum, TEST_HEADER: header, TEST_STATUS: responseStatus, TEST_MODE: responseMode,
      APP_URL: 'https://example.azurewebsites.net', RESOURCE_GROUP: 'test', APP_NAME: 'test' }, encoding: 'utf8',
  })
  expect(result.status, result.stdout + result.stderr).toBe(valid ? 0 : 1)
  expect(result.stdout.includes('Production authentication routes and Android CORS verified.')).toBe(valid)
})
