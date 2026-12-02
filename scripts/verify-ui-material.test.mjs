import { test } from 'node:test'
import assert from 'node:assert/strict'
import { inspectUiDiff } from './verify-ui-material.mjs'

const diff = (path, lines) => 'diff --git a/' + path + ' b/' + path + '\n+++ b/' + path + '\n@@ -1,0 +12,' + lines.length + ' @@\n' + lines.map(line => '+' + line).join('\n')

test('rejects raw buttons and visual surfaces in a new or existing UI file', () => {
  const failures = inspectUiDiff(diff('src/ui/modals/newModal.ts', [
    "const control = element('button', 'bad-button')",
    "const panel = element('div', 'new-panel')",
    "const section = element(",
    "  'section', 'unclassified')",
  ]))
  assert.equal(failures.length, 3)
  assert.match(failures.join('\n'), /newModal\.ts:12/)
})
test('accepts shared buttons, glass groups, and explicit artwork exceptions', () => {
  assert.deepEqual(inspectUiDiff(diff('src/ui/modals/newModal.ts', [
    "const frame = createModalFrame('New', '', close)",
    "const control = button('OK', 'ok', close)",
    "const panel = createUiSurface('section', 'new-panel')",
    "const art = createUiSurface('section', 'artwork', 'artwork')",
    "const text = element('p', 'description')",
  ])), [])
})
test('rejects custom optical effects but permits non-optical fallback and shared engine', () => {
  assert.equal(inspectUiDiff(diff('src/styles/new.css', ['.panel { backdrop-filter: blur(10px); }'])).length, 1)
  assert.equal(inspectUiDiff(diff('src/styles/new.css', ['.panel { backdrop-filter: none; }'])).length, 0)
  assert.equal(inspectUiDiff(diff('src/styles/menu-glass.css', ['.glass { backdrop-filter: blur(10px); }'])).length, 0)
})
test('does not grandfather newly added violations in a legacy file or reject deleted code', () => {
  const path = 'src/ui/modals/legacy.ts'
  assert.equal(inspectUiDiff('+++ b/' + path + '\n@@ -5 +5 @@\n-const panel = element(\'section\', \'old\')\n+const panel = createUiSurface(\'section\', \'old\')').length, 0)
  assert.equal(inspectUiDiff(diff(path, ["const panel = element('section', 'another')"])).length, 1)
})
