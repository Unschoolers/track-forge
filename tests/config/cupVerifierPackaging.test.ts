import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { expect, it } from 'vitest'

const script = resolve('apps/api/scripts/retain-cup-verifiers.sh')
const runtimePath = 'dist/apps/api/src'
const repository = 'Unschoolers/track-forge'

function digest(content: string) {
  return createHash('sha256').update(content).digest('hex')
}

function put(path: string, content: string) {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, content)
}

function fakeGh() {
  return [
    '#!/usr/bin/env bash',
    'set -euo pipefail',
    'printf "%s\\n" "$*" >> "$FIXTURE_DIR/calls"',
    'if [[ "$1" == api && "$2" == *"/workflows/deploy-api.yml/runs?"* ]]; then',
    '  cat "$FIXTURE_DIR/runs.json"',
    'elif [[ "$1" == api && "$2" == */artifacts ]]; then',
    '  id=$(printf "%s" "$2" | cut -d/ -f6)',
    '  cat "$FIXTURE_DIR/$id/artifacts.json"',
    'elif [[ "$1" == run && "$2" == download && "$4" == -n && "$6" == -D ]]; then',
    '  mkdir -p "$7"',
    '  cp -R "$FIXTURE_DIR/$3/$5/." "$7/"',
    'else',
    '  echo "Unexpected gh invocation: $*" >&2',
    '  exit 1',
    'fi',
  ].join('\n')
}

function createFixture() {
  const dir = mkdtempSync(join(tmpdir(), 'trackforge-cup-retention-'))
  const fixture = join(dir, 'history')
  const bin = join(dir, 'bin')
  const gh = join(bin, 'gh')
  put(gh, fakeGh())
  chmodSync(gh, 0o755)
  mkdirSync(fixture)
  const root = join(dir, runtimePath)
  const out = join(root, 'cup-verifiers')
  return {
    dir, fixture, root, out,
    runs(runs: object[]) {
      put(join(fixture, 'runs.json'), JSON.stringify({ workflow_runs: runs }))
    },
    artifacts(id: number, names: string[]) {
      put(join(fixture, String(id), 'artifacts.json'), JSON.stringify({
        artifacts: names.map(name => ({ name, expired: false })),
      }))
    },
    current(content: string) {
      put(join(root, 'race-verifier.mjs'), content)
      rmSync(out, { recursive: true, force: true })
    },
    archive(id: number, files: Record<string, string>) {
      for (const [name, content] of Object.entries(files)) {
        put(join(fixture, String(id), 'trackforge-cup-verifiers', name), content)
      }
    },
    bootstrap(id: number, content: string) {
      const staging = join(dir, 'staging')
      const archive = join(fixture, String(id), 'trackforge-api', 'trackforge-api.zip')
      put(join(staging, runtimePath, 'race-verifier.mjs'), content)
      mkdirSync(dirname(archive), { recursive: true })
      const result = spawnSync('zip', ['-q', archive, `${runtimePath}/race-verifier.mjs`], {
        cwd: staging, encoding: 'utf8',
      })
      expect(result.status, result.error?.message ?? result.stderr).toBe(0)
    },
    run() {
      return spawnSync('bash', [script], {
        cwd: dir, encoding: 'utf8',
        env: {
          ...process.env, PATH: `${bin}:${process.env.PATH ?? ''}`,
          FIXTURE_DIR: fixture, GITHUB_REPOSITORY: repository, GITHUB_RUN_ID: '99',
        },
      })
    },
    retained() {
      return Object.fromEntries(readdirSync(out).sort().map(name => [name, readFileSync(join(out, name), 'utf8')]))
    },
    calls() {
      return readFileSync(join(fixture, 'calls'), 'utf8')
    },
    cleanup() {
      rmSync(dir, { recursive: true, force: true })
    },
  }
}

function runRecord(id: number, event = 'push', repo = repository, branch = 'main') {
  return { id, event, head_repository: { full_name: repo }, head_branch: branch }
}

it('bootstraps from the previous production API and carries all digests into the next package', () => {
  const fixture = createFixture()
  try {
    const old = 'export const version = 1'
    const first = 'export const version = 2'
    const second = 'export const version = 3'
    const earlier = 'export const version = 0'
    fixture.runs([runRecord(1), runRecord(7)])
    fixture.artifacts(7, ['trackforge-api'])
    fixture.bootstrap(7, earlier)
    fixture.artifacts(1, ['trackforge-api'])
    fixture.bootstrap(1, old)
    fixture.current(first)
    const initial = fixture.run()
    expect(initial.status, initial.error?.message ?? initial.stderr).toBe(0)
    const initialFiles = { [`${digest(earlier)}.mjs`]: earlier, [`${digest(old)}.mjs`]: old, [`${digest(first)}.mjs`]: first }
    expect(fixture.retained()).toEqual(initialFiles)

    fixture.runs([runRecord(2, 'workflow_dispatch'), runRecord(1)])
    fixture.artifacts(2, ['trackforge-cup-verifiers', 'trackforge-api'])
    fixture.archive(2, initialFiles)
    fixture.current(second)
    const next = fixture.run()
    expect(next.status, next.error?.message ?? next.stderr).toBe(0)
    expect(fixture.retained()).toEqual({ ...initialFiles, [`${digest(second)}.mjs`]: second })
  } finally {
    fixture.cleanup()
  }
})

it('rejects a retained verifier whose contents do not match its digest', () => {
  const fixture = createFixture()
  try {
    fixture.runs([runRecord(2)])
    fixture.artifacts(2, ['trackforge-cup-verifiers'])
    fixture.archive(2, { [`${digest('expected')}.mjs`]: 'tampered' })
    fixture.current('current')
    const result = fixture.run()
    expect(result.status).not.toBe(0)
    expect(result.stderr).toContain('Corrupt archived Cup verifier')
  } finally {
    fixture.cleanup()
  }
})

it('ignores pull requests, forks, non-main branches and the current run', () => {
  const fixture = createFixture()
  try {
    fixture.runs([
      runRecord(10, 'pull_request'), runRecord(11, 'push', 'fork/track-forge'),
      runRecord(12, 'push', repository, 'topic'), runRecord(99),
    ])
    fixture.current('current')
    const result = fixture.run()
    expect(result.status).not.toBe(0)
    expect(result.stderr).toContain('No trusted Backend history')
    expect(fixture.calls().trim().split('\n')).toHaveLength(1)
  } finally {
    fixture.cleanup()
  }
})

it('keeps history retrieval and verifier publication restricted to production main', () => {
  const workflow = readFileSync('.github/workflows/deploy-api.yml', 'utf8').replace(/\r\n/g, '\n')
  const steps = workflow.split(/^ {6}- /m)
  const retain = steps.find(step => step.startsWith('name: Retain exact Cup verifier builds'))
  const upload = steps.find(step => step.includes('name: trackforge-cup-verifiers'))
  const packageApi = steps.find(step => step.startsWith('name: Package compiled API and runtime dependencies'))
  const production = "if: github.ref == 'refs/heads/main' && github.event_name != 'pull_request'"
  expect(retain).toContain(production)
  expect(retain).toMatch(/GH_TOKEN: \$\{\{ github\.token \}\}/)
  expect(retain).toContain('run: bash scripts/retain-cup-verifiers.sh')
  expect(upload).toContain(production)
  expect(upload).toContain('path: apps/api/dist/apps/api/src/cup-verifiers/*.mjs')
  expect(upload).toContain('if-no-files-found: error')
  expect(workflow).toMatch(/^ {2}actions: read$/m)
  expect(steps.indexOf(retain ?? '')).toBeLessThan(steps.indexOf(upload ?? ''))
  expect(steps.indexOf(upload ?? '')).toBeLessThan(steps.indexOf(packageApi ?? ''))
  expect(workflow).toContain(`deploy:\n    ${production}`)
})
