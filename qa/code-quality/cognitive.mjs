import { execFileSync } from 'node:child_process'
import { relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import parser from '@babel/eslint-parser'
import { ESLint } from 'eslint'
import sonarjs from 'eslint-plugin-sonarjs'

const root = fileURLToPath(new URL('../../', import.meta.url))
const sourceExtension = /\.[cm]?[jt]sx?$/
const excluded = /(^|\/)(vendor|node_modules|dist)\/|\.(?:test|spec|d)\.[cm]?[jt]sx?$/
const files = execFileSync('git', ['ls-files', '-z', '--', 'src', 'apps/api/src', 'apps/api/validation', 'apps/admin'], {
  cwd: root,
  encoding: 'utf8',
}).split('\0').filter(file => sourceExtension.test(file) && !excluded.test(file))
if (!files.length) throw new Error('No production sources selected for cognitive complexity.')

const strictCognitivePaths = [
  'apps/api/src/**',
  'apps/api/validation/**',
  'src/application/multiplayer/nearbyRace.ts',
  'src/application/appController.ts',
  'src/application/appControllerComposition.ts',
  'src/application/appControllerDependencies.ts',
  'src/application/progression/cloudHttp.ts',
  'src/application/progression/cloudAccountAccess.ts',
  'src/application/progression/cloudMarketplaceClient.ts',
  'src/application/progression/cloudRankedClient.ts',
  'src/application/progression/cloudCupClient.ts',
  'src/application/progression/cloudStorageClient.ts',
  'src/application/progression/personalSync.ts',
  'src/application/progression/personalSyncManifest.ts',
  'src/application/progression/personalSyncRun.ts',
  'src/application/progression/personalSyncTrackMerge.ts',
  'src/application/progression/cloudSocialClient.ts',
  'src/ui/modals/trackMarketCard.ts',
  'src/ui/modals/trackMarketCatalog.ts',
  'src/ui/modals/trackMarketFilters.ts',
  'src/ui/modals/trackMarketModal.ts',
  'src/ui/modals/trackMarketOperations.ts',
  'src/ui/modals/trackMarketSafety.ts',
  'src/ui/modals/trackMarketToolbar.ts',
  'src/ui/modals/trackPublicationModal.ts',
]

const parserOptions = plugins => ({
  requireConfigFile: false,
  babelOptions: { babelrc: false, configFile: false, parserOpts: { plugins } },
})
const checker = new ESLint({
  cwd: root,
  allowInlineConfig: false,
  globInputPaths: false,
  ignore: false,
  overrideConfigFile: true,
  overrideConfig: [
    {
      files: ['**/*.{js,jsx,mjs,cjs,ts,tsx,mts,cts}'],
      languageOptions: { sourceType: 'module', parser, parserOptions: parserOptions(['typescript']) },
      plugins: { sonarjs },
      rules: { 'sonarjs/cognitive-complexity': ['warn', 15] },
    },
    {
      files: strictCognitivePaths,
      rules: { 'sonarjs/cognitive-complexity': ['error', 15] },
    },
    {
      files: ['**/*.{jsx,tsx}'],
      languageOptions: { parserOptions: parserOptions(['typescript', 'jsx']) },
    },
  ],
})
const probe = 'function nested(x: number) {' +
  'if (x > 0) { if (x > 1) { if (x > 2) { if (x > 3) { if (x > 4) { if (x > 5) { return x; } } } } } } }'
const [check] = await checker.lintText(probe, { filePath: 'src/quality-probe.ts' })
if (!check?.messages.some(message => message.ruleId === 'sonarjs/cognitive-complexity' && message.severity === 1) ||
    check.messages.some(message => message.fatal)) {
  throw new Error('Cognitive complexity detector self-check failed.')
}
for (const scope of strictCognitivePaths) {
  const filePath = scope.replace('**', 'quality-probe.ts')
  const [strictCheck] = await checker.lintText(probe, { filePath })
  if (!strictCheck?.messages.some(message => message.ruleId === 'sonarjs/cognitive-complexity' && message.severity === 2) ||
      strictCheck.messages.some(message => message.fatal)) {
    throw new Error(`Strict cognitive complexity self-check failed: ${filePath}`)
  }
}
const results = await checker.lintFiles(files)
if (results.length !== files.length) throw new Error('Cognitive complexity scan is incomplete.')
let warnings = 0
for (const result of results) {
  for (const message of result.messages) {
    const location = `${relative(root, result.filePath)}:${message.line ?? 1}:${message.column ?? 1}`
    if (message.ruleId === 'sonarjs/cognitive-complexity' && message.severity === 1 && !message.fatal) {
      console.warn(`${location} WARNING: ${message.message}`)
      warnings++
    } else {
      console.error(`${location} ${message.message}`)
      process.exitCode = 1
    }
  }
}
if (!process.exitCode) console.log(`Cognitive complexity: ${warnings} advisory findings above 15 across ${results.length} production files.`)
