import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { test } from 'node:test'

const cli = fileURLToPath(new URL('./node_modules/.bin/depcruise', import.meta.url))
const config = fileURLToPath(new URL('./config.mjs', import.meta.url))

function scan(sources) {
  const root = mkdtempSync(join(tmpdir(), 'trackforge-dependencies-'))
  try {
    const files = {
      'tsconfig.json': JSON.stringify({
        compilerOptions: { module: 'ESNext', moduleResolution: 'Bundler', paths: { '@/*': ['./src/*'] } },
      }),
      ...sources,
    }
    for (const [path, content] of Object.entries(files)) {
      const file = join(root, path)
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file, content)
    }
    const result = spawnSync(cli, ['--config', config, '--output-type', 'err', 'src'], {
      cwd: root, encoding: 'utf8',
    })
    if (result.error) throw result.error
    return { status: result.status, output: result.stdout + result.stderr }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

test('allows dependency direction toward the domain, including type-only imports', () => {
  const result = scan({
    'src/domain/model.ts': 'export interface Model { value: number }',
    'src/application/useCase.ts': "import type { Model } from '@/domain/model'; export const read = (m: Model) => m.value",
    'src/ui/view.ts': "import { read } from '../application/useCase'; export const show = read({ value: 1 })",
  })
  assert.equal(result.status, 0, result.output)
  assert.match(result.output, /no dependency violations found/)
})

test('rejects type-only cycles, reverse imports, adapters and Node built-ins', () => {
  const result = scan({
    'src/domain/model.ts': "import type { Service } from '@/application/service'; export interface Model { service: Service }",
    'src/domain/node.ts': "import { readFileSync } from 'node:fs'; export const read = readFileSync",
    'src/application/service.ts': "import type { Model } from '@/domain/model'; import { render } from '../ui/render'; export interface Service { model: Model }; export const show = render",
    'src/ui/render.ts': 'export const render = () => 1',
    'src/application/framework.ts': "import Phaser from 'phaser'; export const framework = Phaser",
  })
  assert.equal(result.status, 5, result.output)
  for (const rule of [
    'no-circular-dependencies', 'domain-stays-independent',
    'application-stays-independent-of-adapters',
    'no-host-frameworks-in-domain-or-application', 'no-node-builtins-in-domain',
  ]) assert.ok(result.output.includes(rule), 'Missing rule ' + rule + ': ' + result.output)
})
