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


it('deploys automatically on main for every API verification dependency and workflow change', () => {
  const workflow = readFileSync('.github/workflows/deploy-api.yml', 'utf8')
  const verification = readFileSync('.github/workflows/api.yml', 'utf8')
  const push = (value: string) => value.match(/  push:\n    branches: \[main\]\n    paths:\n(?:      - .*\n)+/)?.[0] ?? ''
  const trigger = push(workflow)
  expect(trigger).not.toBe('')
  for (const line of push(verification).split('\n').filter(line => line.startsWith('      - '))) {
    expect(trigger).toContain(line)
  }
  expect(trigger).toContain("'.github/workflows/deploy-api.yml'")
  expect(workflow).toContain('workflow_dispatch:')
  expect(workflow).not.toMatch(/\n  pull_request:/)
  expect(workflow).toContain("if: github.ref == 'refs/heads/main'")
  expect(workflow).toContain('cancel-in-progress: false')
})
