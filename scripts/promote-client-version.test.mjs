import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { test } from 'node:test'
import assert from 'node:assert/strict'

function runPromotion(scenario) {
  const dir = mkdtempSync(join(tmpdir(), 'release-policy-'))
  try {
    writeFileSync(join(dir, 'az'), `#!/bin/bash\nif [[ "$*" == *"config appsettings list"* ]]; then echo 3665.1; else echo "Unexpected Azure command" >&2; exit 1; fi\n`, { mode: 0o755 })
    writeFileSync(join(dir, 'curl'), `#!/bin/bash\nif [[ "$*" == *"OPTIONS"* ]]; then printf '%s\\r\\n' '${scenario === 'missing-header' ? 'Access-Control-Allow-Headers: authorization' : 'Access-Control-Allow-Headers: authorization,x-trackforge-client'}'; elif [[ "$*" == *"X-TrackForge-Client:"* ]]; then echo '{"required":false,"minimum":"3665.1"}'; else echo '{"required":true}'; fi\n`, { mode: 0o755 })
    return spawnSync('bash', ['scripts/promote-client-version.sh', 'github', '3665.1'], {
      encoding: 'utf8', env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, APP_NAME: 'trackforge-api-prod',
        RESOURCE_GROUP: 'test', TRACKFORGE_API_URL: scenario === 'bad-url' ? 'https://other.azurewebsites.net' : 'https://trackforge-api-prod-b4hnfbdydqc7buf4.canadacentral-01.azurewebsites.net' },
    })
  } finally { rmSync(dir, { recursive: true, force: true }) }
}

test('checks the configured production API before accepting an unchanged minimum', () => {
  const result = runPromotion('ok')
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /Release policy already current/)
})

test('rejects an invalid endpoint or missing CORS header with actionable errors', () => {
  const url = runPromotion('bad-url')
  assert.notEqual(url.status, 0)
  assert.match(url.stderr, /Invalid production API URL/)
  const cors = runPromotion('missing-header')
  assert.notEqual(cors.status, 0)
  assert.match(cors.stderr, /CORS preflight/)
})
