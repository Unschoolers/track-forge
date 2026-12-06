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
    const section = workflow.split('  ' + event + ':\n')[1]?.split(/\n  [a-z_]+:/)[0] ?? ''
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
