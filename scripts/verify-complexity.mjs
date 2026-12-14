import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import parser from '@babel/eslint-parser'
import { ESLint } from 'eslint'
import { styleQualityConfig, verifyStyleQuality } from './quality-style-rules.mjs'

const limit = 20
// Keep the pre-existing ceiling for unmodified upstream Liquid Glass sources.
const vendorLimit = 30
const fileLineLimit = 1000
const root = fileURLToPath(new URL('../', import.meta.url))
const sourceExtension = /\.(?:[cm]?[jt]s|[jt]sx)$/

const apiPaths = [
  'apps/api',
  'src/domain',
  'src/application/library/trackImport.ts',
  'src/application/library/trackSignature.ts',
  'src/application/race/ghostRecording.ts',
  'src/application/race/ghostReplay.ts',
]

const strictQualityPaths = [
  ...apiPaths,
  'src/application/appController.ts',
  'src/application/appControllerComposition.ts',
  'src/application/appControllerDependencies.ts',
  'src/application/progression/cloudHttp.ts',
  'src/ui/screens/raceHud.ts',
  'src/ui/screens/raceHudControls.ts',
  'src/ui/screens/raceHudCues.ts',
  'src/ui/screens/raceHudDom.ts',
  'src/ui/screens/raceHudFps.ts',
  'src/ui/screens/raceHudHeader.ts',
  'src/application/multiplayer/nearbyRace.ts',
  'src/application/race/raceFeedback.ts',
  'src/application/race/raceResultRecorder.ts',
  'src/application/race/rankedRaceFlow.ts',
  'src/application/progression/personalSyncReconciliation.ts',
  'src/infrastructure/feedback/webAudioAdapter.ts',
  'src/ui/modals/garageRacerCollection.ts',
  'src/ui/modals/garageTuningPanel.ts',
  'src/ui/modals/optionsModal.ts',
  'src/ui/modals/optionsContracts.ts',
  'src/ui/modals/optionsTabs.ts',
  'src/ui/modals/optionsPreferences.ts',
  'src/ui/modals/optionsAndroidUpdates.ts',
  'src/ui/modals/optionsUpdates.ts',
  'src/ui/modals/optionsUpdateShared.ts',
  'src/application/library/trackLibraryTransactions.ts',
  'src/ui/uiHost.ts',
  'qa/browser/weather-render-fixture.mjs',
  'qa/test-audit/summarize-scope.mjs',
  'src/main.ts',
  'src/ui/menu/editorGlass.ts',
  'src/ui/components/lightingToggle.ts',
  'qa/perf/terrain-index.mjs',
  'qa/perf/track-profile.mjs',
  'qa/lanes/options.ts',
  'qa/lanes/emileRecovery.benchmark.ts',
  'qa/visual/race-sun.mjs',
  'qa/optimization/jump-flight-matrix.mjs',
  'qa/optimization/reliability.mjs',
  'qa/optimization/balance/runner.mjs',
  'qa/lanes/aiFourCarHardImprovements.benchmark.ts',
  'src/application/progression/cloudAccountAccess.ts',
  'src/application/progression/cloudMarketplaceClient.ts',
  'src/application/progression/cloudRankedClient.ts',
  'src/application/progression/cloudCupClient.ts',
  'src/application/progression/cloudStorageClient.ts',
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

function sourceFiles(paths = []) {
  return execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', ...paths], {
    cwd: root,
    encoding: 'utf8',
  }).split('\0').filter(path => sourceExtension.test(path) && existsSync(resolve(root, path)))
}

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
      rules: {
        complexity: ['error', { max: limit, variant: 'classic' }],
        'max-lines': ['error', fileLineLimit],
        'max-lines-per-function': ['error', { max: 80, skipBlankLines: true, skipComments: true }],
        'max-depth': ['error', 3],
        'max-params': ['error', 5],
        'max-nested-callbacks': ['error', 3],
        'no-restricted-syntax': ['error', { selector: 'TSAnyKeyword', message: 'Use a precise type or unknown with narrowing instead of any.' }],
      },
    },
    {
      files: strictQualityPaths.map(path => sourceExtension.test(path) ? path : `${path}/**`),
      rules: {
        'max-lines-per-function': 'error',
      },
    },
    {
      files: [
        '**/{test,tests,__tests__,__fixtures__}/**',
        '**/*.{test,spec}.{js,jsx,mjs,cjs,ts,tsx,mts,cts}',
        'src/vendor/**',
      ],
      rules: {
        'max-lines': 'off',
        'max-lines-per-function': 'off',
        'max-depth': 'off',
        'max-params': 'off',
        'max-nested-callbacks': 'off',
        'no-restricted-syntax': 'off',
      },
    },
    {
      files: ['src/vendor/liquidglass/**'],
      rules: { complexity: ['error', { max: vendorLimit, variant: 'classic' }] },
    },
    {
      files: ['**/*.{jsx,tsx}'],
      languageOptions: { parserOptions: parserOptions(['typescript', 'jsx']) },
    },
    {
      files: ['**/*.d.{ts,mts,cts}'],
      languageOptions: { parserOptions: parserOptions([['typescript', { dts: true }]]) },
    },
    ...styleQualityConfig,
  ],
})

const requested = process.argv.slice(2)
const files = [...new Set(requested.length === 1 && requested[0] === '--api'
  ? sourceFiles(apiPaths)
  : requested.length ? requested : sourceFiles())]
if (!files.length) throw new Error('No JavaScript or TypeScript source files found.')
function isAdvisory(message) {
  return message.severity === 1 && !message.fatal
}

// Verify the actual ESLint configuration and the same classification used
// by the scan. Advisory and blocking rules must retain their intended severity.
const [probe] = await checker.lintText(
  'function example(a: any, b: number, c: number, d: number, e: number, f: number) { if (a) { if (b) { if (c) { if (d) { return e } } } } }\na(() => b(() => c(() => d(() => {}))))',
  { filePath: 'src/quality-probe.ts' },
)
if (!probe?.messages.some(message => message.ruleId === 'max-params' && message.severity === 2) ||
    !probe.messages.some(message => message.ruleId === 'max-depth' && message.severity === 2) ||
    !probe.messages.some(message => message.ruleId === 'no-restricted-syntax' && !isAdvisory(message)) ||
    !probe.messages.some(message => message.ruleId === 'max-nested-callbacks' && !isAdvisory(message)) ||
    probe.messages.some(message => message.fatal)) {
  throw new Error('Quality severity self-check failed.')
}

// Exercise each promoted rule globally and with the real scoped configuration.
const strictProbeSource = [
  'function example(a, b, c, d, e, f) {',
  'if (a) { if (b) { if (c) { if (d) { return e } } } }',
  ...Array.from({ length: 81 }, () => 'void 0'),
  '}',
].join('\n')
const strictRules = ['max-lines-per-function', 'max-depth', 'max-params']
for (const path of ['src/quality-probe.ts', ...strictQualityPaths]) {
  const filePath = sourceExtension.test(path) ? path : `${path}/quality-probe.ts`
  const [strictProbe] = await checker.lintText(strictProbeSource, { filePath })
  if (strictProbe?.messages.some(message => message.fatal) ||
      !strictRules.every(rule => strictProbe?.messages.some(message => message.ruleId === rule && message.severity === 2))) {
    throw new Error(`Strict quality scope self-check failed: ${filePath}`)
  }
}

await verifyStyleQuality(checker)

const results = await checker.lintFiles(files)
if (results.length !== files.length) throw new Error('Quality scan is incomplete.')
let warnings = 0
let errors = 0
for (const result of results) {
  for (const message of result.messages) {
    const location = `${relative(root, result.filePath)}:${message.line ?? 1}:${message.column ?? 1}`
    const rule = message.ruleId ? ` [${message.ruleId}]` : ''
    if (isAdvisory(message)) {
      console.warn(`${location} WARNING: ${message.message}${rule}`)
      warnings++
    } else {
      console.error(`${location} ERROR: ${message.message}${rule}`)
      errors++
    }
  }
}
console.log(`Quality scan: ${errors} errors, ${warnings} advisory warnings across ${results.length} JavaScript and TypeScript files.`)
if (errors) process.exitCode = 1
else console.log(`Complexity at most ${limit} in authored code and ${vendorLimit} in upstream Liquid Glass; authored non-test files have at most ${fileLineLimit} lines.`)
