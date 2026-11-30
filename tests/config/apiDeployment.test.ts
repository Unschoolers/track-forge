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
