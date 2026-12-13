import { readFileSync } from 'node:fs'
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
  expect(workflow.slice(probe, readiness)).toContain('["players","tracks","records","ghosts","inbox"]')
  expect(workflow.slice(probe, readiness)).toContain('["players","tracks","records","ghosts","sessions","inbox"]')
  expect(workflow.slice(probe, readiness)).toContain('exit 1')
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
    const section = workflow.split('  ' + event + ':\n')[1]?.split(/\n {2}[a-z_]+:/)[0] ?? ''
    return section.split('\n').filter(line => line.startsWith('      - ')).sort()
  }
  const push = pathList('push')
  expect(push).toEqual(pathList('pull_request'))
  for (const path of ['apps/api/**', 'src/domain/**', 'src/application/library/trackImport.ts',
    'src/application/library/trackSignature.ts', 'src/application/race/ghostRecording.ts',
    'src/application/race/ghostReplay.ts', 'tests/fixtures/desertSandAi.trackforge.json', '.github/workflows/deploy-api.yml']) {
    expect(push).toContain("      - '" + path + "'")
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

it('packages both service entry points from a single clean runtime installation', () => {
  const workflow = readFileSync('.github/workflows/deploy-api.yml', 'utf8')
  const packaging = workflow.split('      - name: Package compiled API and runtime dependencies\n')[1]?.split('      - uses: actions/upload-artifact@')[0] ?? ''
  const [api, verifier] = packaging.split('      - name: Package isolated verifier (no deployment)\n')
  expect(packaging.match(/npm ci --omit=dev/g)).toHaveLength(1)
  expect(api).toContain('npm ci --omit=dev')
  expect(api).toContain('test -f dist/apps/api/src/index.js')
  expect(api).toContain('zip -qr "$RUNNER_TEMP/trackforge-api.zip" .')
  expect(verifier).toContain('test -f "$RUNNER_TEMP/trackforge-api.zip"')
  expect(verifier).toContain('cp verifier-host.json "$RUNNER_TEMP/trackforge-api/host.json"')
  expect(verifier).toContain('cd "$RUNNER_TEMP/trackforge-api"')
  expect(verifier).toContain('p.main = "dist/apps/api/src/verifierServiceEntry.js"')
  expect(verifier).toContain('test -f dist/apps/api/src/replayWorkerEntry.js')
  expect(verifier).toContain('zip -qr "$RUNNER_TEMP/trackforge-verifier.zip" .')
  expect(verifier).not.toContain('npm ci')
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
    expect(workflow).toContain('vars.' + variable)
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
