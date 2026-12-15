import { readdirSync } from 'node:fs'
import { expect, it } from 'vitest'

it('keeps only composition entry points and their contract test at the API source root', () => {
  const files = readdirSync(new URL('..', import.meta.url), { withFileTypes: true })
    .filter(entry => entry.isFile() && entry.name.endsWith('.ts'))
    .map(entry => entry.name).sort()
  expect(files).toEqual(['disabled.test.ts', 'index.ts', 'replayWorkerEntry.ts', 'verifierServiceEntry.ts'])
})
