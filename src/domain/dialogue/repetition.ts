const PAIR_WORDS = 2
const PHRASE_WORDS = 3

function words(text: string) {
  return text.toLowerCase().replaceAll('’', "'").match(/[a-z0-9]+(?:'[a-z0-9]+)*/g) ?? []
}

// Ignore punctuation and case, but allow the driver to reuse a topic like "the hairpin".
export function repeatsDialogue(line: string, opening: string, answer: string): boolean {
  const tokens = words(line)
  if (!tokens.length) return false
  const phrase = ` ${tokens.join(' ')} `
  if ([opening, answer].some(text => ` ${words(text).join(' ')} `.includes(phrase))) return true

  const seen = new Set<string>()
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i] === tokens[i + 1]) return true
    const nextPair = i + PAIR_WORDS
    if (tokens[i] === tokens[nextPair] && tokens[i + 1] === tokens[nextPair + 1]) return true
    if (i + PHRASE_WORDS > tokens.length) break
    const group = tokens.slice(i, i + PHRASE_WORDS).join(' ')
    if (seen.has(group)) return true
    seen.add(group)
  }
  return false
}
