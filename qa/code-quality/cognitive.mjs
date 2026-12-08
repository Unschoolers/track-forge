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
if (!check?.messages.some(message => message.ruleId === 'sonarjs/cognitive-complexity') ||
    check.messages.some(message => message.fatal)) {
  throw new Error('Cognitive complexity detector self-check failed.')
}
const results = await checker.lintFiles(files)
if (results.length !== files.length) throw new Error('Cognitive complexity scan is incomplete.')
for (const result of results) {
  for (const message of result.messages) {
    console.error(`${relative(root, result.filePath)}:${message.line ?? 1}:${message.column ?? 1} ${message.message}`)
    process.exitCode = 1
  }
}
if (!process.exitCode) console.log(`Cognitive complexity at most 15 in ${results.length} production files.`)
