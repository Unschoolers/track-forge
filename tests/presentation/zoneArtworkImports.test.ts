import { parseSync, type types as t } from '@babel/core'
import { posix } from 'node:path'
import { expect, it } from 'vitest'

const environments = '/src/presentation/environments/'
const sources = import.meta.glob<string>('/src/{presentation,phaser}/**/*.ts', { query: '?raw', import: 'default', eager: true })
const artworkRoutes = [
  `${environments}zoneStamps.ts`, `${environments}citySidewalk.ts`,
  '/src/phaser/rendering/sceneryZoneRenderer.ts',
]
const zoneSheetExports = new Set([
  'bedroomZoneBitmap', 'bedroomZoneCell', 'isBedroomZoneFeature', 'desertSheet',
  'districtSheet', 'SCENERY_SPRITE_SIZE', 'BROADLEAF_ATLAS', 'WOODLAND_ATLAS', 'woodlandSheet',
])

function sourcePath(from: string, specifier: string): string {
  if (specifier.startsWith('@/')) return `/src/${specifier.slice(2)}`
  if (specifier.startsWith('.')) return posix.resolve(posix.dirname(from), specifier)
  return specifier
}

type ModuleLink = t.ImportDeclaration | t.ExportNamedDeclaration | t.ExportAllDeclaration

function runtimeLink(node: t.Statement): node is ModuleLink {
  if (node.type === 'ImportDeclaration') return node.importKind !== 'type'
  return (node.type === 'ExportNamedDeclaration' || node.type === 'ExportAllDeclaration') && node.exportKind !== 'type'
}

function allowedName(name: t.Identifier | t.StringLiteral): boolean {
  return zoneSheetExports.has(name.type === 'Identifier' ? name.name : name.value)
}

function zoneSheetImport(node: ModuleLink): boolean {
  if (node.type === 'ExportAllDeclaration' || !node.specifiers.length) return false
  return node.specifiers.every(binding => {
    if (binding.type === 'ExportSpecifier') return binding.exportKind === 'type' || allowedName(binding.local)
    if (binding.type !== 'ImportSpecifier') return false
    return binding.importKind === 'type' || allowedName(binding.imported)
  })
}

function dependencies(source: string) {
  const ast = parseSync(source, { configFile: false, babelrc: false, parserOpts: { plugins: ['typescript'] } })
  if (!ast) throw new Error('Missing zone artwork syntax tree')
  return ast.program.body.filter(runtimeLink)
}

function isManualAsset(path: string): boolean {
  return /\/scenery\/(?:grass|desert|cityscape|kids-room|shared)\.(?:png|webp)(?:\?|$)/u.test(path)
}

function inspectImports(path: string, source: string, modules: Record<string, string>, pending: Set<string>): string[] {
  const violations: string[] = []
  for (const link of dependencies(source)) {
    if (!link.source) continue
    const resolved = sourcePath(path, link.source.value)
    const sheet = /\/sceneryBitmapArt(?:\.ts)?$/u.test(resolved)
    if (isManualAsset(resolved) || (sheet && !zoneSheetImport(link))) {
      violations.push(`${path}: ${source.slice(link.start ?? 0, link.end ?? source.length)}`)
    }
    if (sheet) continue
    const local = [resolved, `${resolved}.ts`, `${resolved}/index.ts`].find(candidate => candidate in modules)
    if (local) pending.add(local)
  }
  return violations
}

function manualImports(roots: readonly string[], modules: Record<string, string>): string[] {
  const violations: string[] = []
  const pending = new Set(roots)
  for (const path of pending) {
    const source = modules[path]
    if (!source) throw new Error(`Missing artwork module ${path}`)
    violations.push(...inspectImports(path, source, modules, pending))
  }
  return violations
}

it('keeps zone art entry points and their implementation dependencies off manual artwork APIs and files', () => {
  expect(manualImports(artworkRoutes, sources)).toEqual([])
})

it('rejects a renamed manual resolver reached through a zone illustration helper', () => {
  const stamp = `${environments}stamp.ts`
  const art = `${environments}art.ts`
  const modules = {
    [stamp]: "import { crown } from './art'",
    [art]: "export { getSceneryBitmap as crown } from './sceneryBitmapArt'",
  }
  const violations = manualImports([stamp], modules)
  expect(violations).toHaveLength(1)
  expect(violations[0]).toContain(`${art}: export { getSceneryBitmap as crown }`)
})

it('catches manual images with URL flags and permits dedicated zone imports and TypeScript-only names', () => {
  const stamp = `${environments}stamp.ts`
  const source = [
    "import type { ScenerySpriteKind } from './sceneryBitmapArt'",
    "import { woodlandSheet as canopy, type BedroomZoneFeature } from './sceneryBitmapArt'",
    "import props from '@/assets/baked/environments/scenery/shared.webp?url&no-inline'",
    "class Paint { constructor(readonly kind: ScenerySpriteKind) {} }",
  ].join('\n')
  expect(manualImports([stamp], { [stamp]: source })).toEqual([expect.stringContaining('shared.webp')])
})
