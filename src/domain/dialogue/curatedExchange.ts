import { playerStoryIds } from './catalog.js'
import { selectBankReply, type RecentBankReply } from './dialogueBank.js'
import { defaultPersonality, driverId } from './identity.js'
import type { PlayerDialogueMemory } from './playerMemory.js'
import type { Exchange, Tone } from './story.js'

/** Keep the catalog's choice text and story IDs; only substitute an eligible authored reaction. */
export function withBankReplies(exchange: Exchange, racer: string, memory: PlayerDialogueMemory | undefined,
  recent: readonly RecentBankReply[], draw: () => number) {
  const chosen = new Map<Tone, RecentBankReply>()
  if (exchange.recalled || exchange.voice !== defaultPersonality(driverId(racer)).voice) return { exchange, chosen }
  const fact = playerStoryIds.has(exchange.story) ? memory?.fact : undefined
  const car = memory?.car
  const choices = exchange.choices.map(choice => {
    const bank = selectBankReply({ racerId: racer, storyId: exchange.story, intention: choice.tone,
      ...(fact ? { fact } : {}), ...(car ? { car } : {}), recent, draw })
    if (!bank) return choice
    chosen.set(choice.tone, bank)
    return { ...choice, reaction: bank.text }
  })
  return { exchange: { ...exchange, choices }, chosen }
}
