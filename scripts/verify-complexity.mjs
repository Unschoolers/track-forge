import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import parser from '@babel/eslint-parser'
import { ESLint } from 'eslint'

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
  ],
})

const requested = process.argv.slice(2)
const files = [...new Set(requested.length === 1 && requested[0] === '--api'
  ? sourceFiles(apiPaths)
  : requested.length ? requested : sourceFiles())]
if (!files.length) throw new Error('No JavaScript or TypeScript source files found.')
const results = await checker.lintFiles(files)
for (const result of results) {
  for (const message of result.messages) {
    console.error(`${relative(root, result.filePath)}:${message.line ?? 1}:${message.column ?? 1} ${message.message}`)
    process.exitCode = 1
  }
}
if (!process.exitCode) console.log(`Complexity at most ${limit} in authored code and ${vendorLimit} in upstream Liquid Glass (${results.length} JavaScript and TypeScript files); authored non-test files have at most ${fileLineLimit} lines.`)
