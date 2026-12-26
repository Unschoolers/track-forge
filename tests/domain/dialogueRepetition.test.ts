import { expect, it } from 'vitest'
import { repeatsDialogue } from '@/domain/dialogue/repetition'

const opening = 'Can you take the hairpin sideways, hotshot?'
const answer = 'Sure. Who needs doors?'

it.each([
  'Who needs doors!',
  'SURE, who needs doors.',
  'THE HAIRPIN sideways.',
  'No, no, no.',
  'Try it, try it!',
  'I’ll get the camera and get the camera!',
  "You're good at this and you’re good at that.",
])('notices whole echoes and repeated phrases in %s', line => {
  expect(repeatsDialogue(line, opening, answer)).toBe(true)
})

it.each([
  'Our doors are staying in the garage.',
  'Meet me at the hairpin.',
  'I took that turn before I knew better.',
  'No doors means more fresh air!',
  'Door.',
])('allows original reactions that share vocabulary in %s', line => {
  expect(repeatsDialogue(line, opening, answer)).toBe(false)
})
