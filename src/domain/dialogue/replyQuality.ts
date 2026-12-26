import { repeatsDialogue } from './repetition.js'

export class RacerReplyQualityError extends Error {}

// Common words do not establish that a reply is about the selected conversation.
const COMMON = new Set('about again all also and any are back been being but can could did does doing done each even for from get gets getting give got great good had has have having here how into its just keep know let like make makes many may might more most much need never next nice not now off one only other our out over really right said same say see should some something still sure take tell than that the their them then there these they thing think this those through time too try two use very want was way well were what when where which who why will with would yes yet you your yourself race racing car cars track driver game idea going player teammate racer glad happy excited congratulations lucky luck thanks thank welcome amazing wonderful awesome love fun funny joke sorry enjoy proud first second third last win winning winner lose loss lost ready achievement result performance progress success challenge victory accomplishment effort improvement'.split(' '))
const RACING_DETAILS = new Set('apex braking brake brakes throttle grip tires tyre tyres steering steer traction gear gears downshift shift drift hairpin corner corners line lap laps podium ghost pit cones skid clutch acceleration'.split(' '))
const ASSISTANT_LANGUAGE = /^(?:i(?:'m| am) sorry|i (?:apologize|apologise)|here (?:is|are)|as an?\b)|\b(?:language model|ai assistant|racing game|the user|your prompt|your response|my response)\b/i
// Let the verified greeting carry placements and historical results.
const RESULT_CLAIM = /\b(?:i|you|we|they) (?:just |already |have |had )?(?:won|lost|beat|finished|placed|came)\b|\b(?:rank|position|place) (?:[0-9]+|first|second|third|last)\b|\bp[0-9]+\b/i
const MIN_KEYWORD_LENGTH = 3
const OVERLAP_WORDS = 4
const SIMILARITY_LIMIT = .8
const MIN_SIMILARITY_WORDS = 3

function keywords(text: string) {
  return (text.toLowerCase().match(/[a-z0-9]+/g) ?? []).filter(word => word.length >= MIN_KEYWORD_LENGTH && !COMMON.has(word))
}

function similar(reply: readonly string[], source: readonly string[]) {
  const unique = new Set(reply)
  const sourceSet = new Set(source)
  const shared = [...unique].filter(word => sourceSet.has(word)).length
  if (unique.size >= MIN_SIMILARITY_WORDS && shared >= MIN_SIMILARITY_WORDS && shared / unique.size >= SIMILARITY_LIMIT) return true
  const phrase = ` ${source.join(' ')} `
  return reply.some((_, index) => {
    const group = reply.slice(index, index + OVERLAP_WORDS)
    return group.length === OVERLAP_WORDS && phrase.includes(` ${group.join(' ')} `)
  })
}

/** Cheap conservative checks, not semantic or factual verification. */
export function replyQualityIssue(line: string, opening: string, answer: string, hasMemory = false): 'echo' | 'generic' | 'assistant' | 'result' | undefined {
  if (hasMemory && RESULT_CLAIM.test(line)) return 'result'
  if (repeatsDialogue(line, opening, answer)) return 'echo'
  if (ASSISTANT_LANGUAGE.test(line.replaceAll('’', "'"))) return 'assistant'
  const response = keywords(line)
  const sources = [keywords(opening), keywords(answer)]
  if (sources.some(source => similar(response, source))) return 'echo'
  const context = new Set(sources.flat())
  const anchored = response.some(word => context.has(word))
  const racing = [...context].some(word => RACING_DETAILS.has(word))
  const detail = response.some(word => RACING_DETAILS.has(word) && !context.has(word))
  if (!response.some(word => !context.has(word)) || (!anchored && !(racing && detail))) return 'generic'
  return undefined
}
