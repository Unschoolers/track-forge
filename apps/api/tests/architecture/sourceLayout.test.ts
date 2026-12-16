import { readFileSync, readdirSync } from 'node:fs'
import { expect, it } from 'vitest'

const source = new URL('../../src/', import.meta.url)

it('keeps only composition entry points at the API source root', () => {
  const files = readdirSync(source, { withFileTypes: true })
    .filter(entry => entry.isFile() && entry.name.endsWith('.ts'))
    .map(entry => entry.name).sort()
  expect(files).toEqual(['index.ts', 'replayWorkerEntry.ts', 'verifierServiceEntry.ts'])
})

it('keeps test and spec files outside the production source tree', () => {
  const files = readdirSync(source, { recursive: true })
  expect(files.filter(file => /\.(test|spec)\.[cm]?[jt]sx?$/.test(file))).toEqual([])
})

it('requires every Azure function registration to use the shared monitoring boundary', () => {
  const files = readdirSync(source, { recursive: true }).filter(file => file.endsWith('.ts'))
  const offenders = files.filter(file => {
    if (file.replaceAll('\\', '/') === 'infrastructure/monitoredFunctions.ts') return false
    const text = readFileSync(new URL(file.replaceAll('\\', '/'), source), 'utf8')
    return /import\s+(?!type\b)(?:\*\s+as\s+\w+|\{[^}]*\bapp\b[^}]*\})\s+from\s+['"]@azure\/functions['"]/.test(text) ||
      /\b(?:import|require)\s*\(\s*['"]@azure\/functions['"]\s*\)/.test(text)
  })
  expect(offenders).toEqual([])
})

it('uses the standard /api prefix for the main and isolated verifier hosts', () => {
  for (const file of ['host.json', 'verifier-host.json']) {
    const host = JSON.parse(readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8'))
    expect(host.extensions?.http?.routePrefix ?? 'api').toBe('api')
  }
})
