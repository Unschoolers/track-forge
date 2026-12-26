import { readFileSync } from 'node:fs'

const DEFAULT_BANK = new URL('../../src/domain/dialogue/dialogueBank.json', import.meta.url)
const PHRASE_WORDS = 4
const JSON_INDENT = 2

function words(text) {
  // Compare the pattern of a line, not particular facts inserted into its slots.
  return text.normalize('NFKC').toLowerCase().replace(/\{[a-z]+\}/g, ' slot ')
    .match(/[\p{L}\p{N}]+/gu) ?? []
}

function phrases(tokens) {
  const result = new Set()
  for (let start = 0; start + PHRASE_WORDS <= tokens.length; start++) {
    result.add(tokens.slice(start, start + PHRASE_WORDS).join(' '))
  }
  return result
}

function addDuplicate(index, key, id, output) {
  const previous = index.get(key)
  if (previous) output.push({ previous, id })
  else index.set(key, id)
}

const entries = JSON.parse(readFileSync(process.argv[2] ?? DEFAULT_BANK, 'utf8'))
if (!Array.isArray(entries)) throw new Error('Expected the dialogue JSON array.')
const ids = new Map()
const texts = new Map()
const counts = new Map()
const phraseIndex = new Map()
const duplicateIds = []
const duplicateText = []
const similarPhrases = []
for (const entry of entries) {
  const { id, racerId, intention, stateBucket, text } = entry
  const tokens = words(text)
  addDuplicate(ids, id, id, duplicateIds)
  addDuplicate(texts, tokens.join(' '), id, duplicateText)
  const bucket = `${racerId}/${intention}/${stateBucket}`
  counts.set(bucket, (counts.get(bucket) ?? 0) + 1)
  for (const phrase of phrases(tokens)) {
    const key = `${racerId}/${intention}/${phrase}`
    const previous = phraseIndex.get(key)
    if (previous) similarPhrases.push({ previous, id, phrase })
    else phraseIndex.set(key, id)
  }
}

process.stdout.write(`${JSON.stringify({
  entries: entries.length, counts: Object.fromEntries(counts),
  duplicateIds, duplicateText, similarPhrases,
}, null, JSON_INDENT)}\n`)
if (duplicateIds.length || duplicateText.length) process.exitCode = 1
