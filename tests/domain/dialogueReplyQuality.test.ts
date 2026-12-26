import { expect, it } from 'vitest'
import { replyQualityIssue } from '@/domain/dialogue/replyQuality'

const opening = 'Think you can take that hairpin sideways, hotshot?'
const answer = 'Sure. Who needs doors?'

it.each([
  ["That's good.", 'generic'],
  ["You're welcome!", 'generic'],
  ["I'm sorry, but try the hairpin.", 'assistant'],
  ['Here is a reply about the hairpin.', 'assistant'],
  ['Who needs doors!', 'echo'],
  ['I think you can take that hairpin sideways, hotshot!', 'echo'],
  ['You won the Cup!', 'result'],
  ['I finished first in the Cup!', 'result'],
] as const)('withholds %s', (text, expected) => {
  expect(replyQualityIssue(text, opening, answer, true)).toBe(expected)
})

it.each(['Keep the doors for the pit stop!', 'Try braking earlier at the hairpin.', 'Control the throttle on exit.'])(
  'accepts a concrete reaction %s', text => expect(replyQualityIssue(text, opening, answer, true)).toBeUndefined(),
)

it('allows a new detail related to a non-racing topic', () => {
  expect(replyQualityIssue('Put the stickers on the toolbox.', 'Where do the spare stickers go?', 'On my helmet!')).toBeUndefined()
})

it('rejects praise that simply adds the topic name', () => {
  expect(replyQualityIssue("I'm glad you're happy with your Cup.", 'You finished P1 of 18 in your last Weekly Cup.', 'The crew gets the credit.', true)).toBe('generic')
  expect(replyQualityIssue('Congratulations to you, player!', 'You finished P1 of 18 in your last Weekly Cup.', 'I got lucky at the right time.', true)).toBe('generic')
  expect(replyQualityIssue("You're ready to take on the ghost.", 'The ghost got you at Sandbanks Hill.', 'One more try. I can catch them.', true)).toBe('generic')
})
