import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { expect, it } from 'vitest'

const wrapper = resolve('scripts/gradle-ci-retry.sh')

function runScenario(failure: string, failures: number) {
  const cwd = mkdtempSync(join(tmpdir(), 'gradle-retry-'))
  try {
    writeFileSync(join(cwd, 'gradlew'), [
      '#!/usr/bin/env bash',
      'echo "$*" >> calls',
      'if (( $(wc -l < calls) <= FAILURES )); then',
      '  printf "%s\\n" "$FAILURE" >&2',
      '  exit 7',
      'fi',
    ].join('\n'), { mode: 0o755 })
    writeFileSync(join(cwd, 'sleep'), '#!/usr/bin/env bash\necho "$1" >> delays\n', { mode: 0o755 })
    const result = spawnSync('bash', [wrapper, 'assembleDebug', '--build-cache'], {
      cwd, encoding: 'utf8', env: { ...process.env, PATH: `${cwd}:${process.env.PATH}`, FAILURE: failure, FAILURES: String(failures) },
    })
    return {
      status: result.status,
      calls: readFileSync(join(cwd, 'calls'), 'utf8').trim().split('\n'),
      delays: readFileSync(join(cwd, 'delays'), { encoding: 'utf8', flag: 'a+' }).trim().split('\n').filter(Boolean),
    }
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
}

const rateLimit = 'Could not resolve dependency. Received status code 429 from server'

it('retries transient dependency failures with exponential delays and unchanged arguments', () => {
  expect(runScenario(rateLimit, 2)).toEqual({
    status: 0, calls: Array(3).fill('assembleDebug --build-cache'), delays: ['15', '30'],
  })
})

it('stops after four attempts and preserves the original failure status', () => {
  expect(runScenario(rateLimit, 9)).toEqual({
    status: 7, calls: Array(4).fill('assembleDebug --build-cache'), delays: ['15', '30', '60'],
  })
})

it.each(['Compilation failed', 'Could not resolve dependency. Received status code 401', 'Received status code 429 from server', `${rateLimit}\nThere were failing tests`])('does not retry unrelated or permanent failures: %s', failure => {
  expect(runScenario(failure, 9)).toEqual({
    status: 7, calls: ['assembleDebug --build-cache'], delays: [],
  })
})
