import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

it('always checks all Cosmos containers before activating production, without workflow inputs', () => {
  const workflow = readFileSync('.github/workflows/deploy-api.yml', 'utf8')
  expect(workflow).not.toMatch(/\b(?:verify_item_io|activate_production)\b/)
  expect(workflow).not.toMatch(/\binputs:/)
  const probe = workflow.indexOf('- name: Verify synthetic Cosmos item lifecycle')
  const activate = workflow.indexOf('- name: Activate production cloud features after connectivity verification')
  expect(probe).toBeGreaterThan(0)
  expect(activate).toBeGreaterThan(probe)
  expect(workflow.slice(probe, activate)).toContain('["players","tracks","records","ghosts"]')
  expect(workflow.slice(probe, activate)).toContain('exit 1')
  expect(workflow.slice(probe)).not.toMatch(/^\s+if:|continue-on-error:/m)
  expect(workflow.slice(activate)).toContain('TRACKFORGE_ENABLED=true')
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
