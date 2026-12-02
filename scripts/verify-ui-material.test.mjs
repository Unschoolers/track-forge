import { test } from 'node:test'
import assert from 'node:assert/strict'
import { inspectUiDiff } from './verify-ui-material.mjs'

const diff = (path, lines) => 'diff --git a/' + path + ' b/' + path + '\n+++ b/' + path + '\n@@ -1,0 +12,' + lines.length + ' @@\n' + lines.map(line => '+' + line).join('\n')
const inspectNew = (path, lines) => inspectUiDiff(diff(path, lines), () => '\n'.repeat(11) + lines.join('\n'))

test('rejects raw buttons and visual surfaces in a new or existing UI file', () => {
  const failures = inspectNew('src/ui/modals/newModal.ts', [
    "const control = element('button', 'bad-button')",
    "const panel = element('div', 'new-panel')",
    "const section = element(",
    "  'section', 'unclassified')",
  ])
  assert.equal(failures.length, 3)
  assert.match(failures.join('\n'), /newModal\.ts:12/)
})
test('accepts shared buttons, glass groups, and explicit artwork exceptions', () => {
  assert.deepEqual(inspectNew('src/ui/modals/newModal.ts', [
    "const frame = createModalFrame('New', '', close)",
    "const control = button('OK', 'ok', close)",
    "const panel = createUiSurface('section', 'new-panel')",
    "const art = createUiSurface('section', 'artwork', 'artwork')",
    "const text = element('p', 'description')",
  ]), [])
})
test('rejects custom optical effects but permits non-optical fallback and shared engine', () => {
  assert.equal(inspectUiDiff(diff('src/styles/new.css', ['.panel { backdrop-filter: blur(10px); }'])).length, 1)
  assert.equal(inspectUiDiff(diff('src/styles/new.css', ['.panel { backdrop-filter: none; }'])).length, 0)
  assert.equal(inspectUiDiff(diff('src/styles/menu-glass.css', ['.glass { backdrop-filter: blur(10px); }'])).length, 0)
})
test('does not grandfather newly added violations in a legacy file or reject deleted code', () => {
  const path = 'src/ui/modals/legacy.ts'
  assert.equal(inspectUiDiff('+++ b/' + path + '\n@@ -5 +5 @@\n-const panel = element(\'section\', \'old\')\n+const panel = createUiSurface(\'section\', \'old\')',
    () => '\n'.repeat(4) + "const panel = createUiSurface('section', 'old')").length, 0)
  assert.equal(inspectNew(path, ["const panel = element('section', 'another')"]).length, 1)
})
test('detects a raw multiline call when only its tag argument changed', () => {
  const path = 'src/ui/modals/legacy.ts'
  const patch = '+++ b/' + path + "\n@@ -2 +2 @@\n-  'div',\n+  'button',"
  const source = "const control = element(\n  'button',\n  'control'\n)"
  assert.deepEqual(inspectUiDiff(patch, () => source), [path + ':2: Use the shared button() primitive.'])
})
test('ignores comments, string literals and untouched legacy calls', () => {
  const path = 'src/ui/modals/legacy.ts'
  const patch = '+++ b/' + path + "\n@@ -2,0 +2,3 @@\n+// element('button', 'example')\n+const example = \"element('section', 'example')\"\n+const label: string = 'Text'"
  const source = "const legacy = element('button', 'legacy')\n// element('button', 'example')\nconst example = \"element('section', 'example')\"\nconst label: string = 'Text'"
  assert.deepEqual(inspectUiDiff(patch, () => source), [])
})
test('detects separate native and named-panel violations on separate changed lines', () => {
  const path = 'src/ui/modals/legacy.ts'
  const patch = '+++ b/' + path + "\n@@ -2 +2 @@\n-  'span'\n+  'button'\n@@ -6 +6 @@\n-  'content'\n+  'new-panel'"
  const source = "const control = document.createElement(\n  'button'\n)\nconst panel = element(\n  'div',\n  'new-panel'\n)"
  assert.equal(inspectUiDiff(patch, () => source).length, 2)
})
test('does not silently pass malformed TypeScript', () => {
  assert.throws(() => inspectNew('src/ui/modals/broken.ts', ["const control = element("]), /Cannot parse/)
})
