export interface PlayerDialogueMemory {
	readonly markdown: string
	readonly car?: string
	readonly fact?: PlayerDialogueFact
}

export type PlayerDialogueFact = (
	| { readonly kind: 'cup'; readonly rank: number; readonly entrants: number; readonly week: number }
	| {
			readonly kind: 'race'
			readonly track: string
			readonly outcome:
				| 'won-ghost'
				| 'lost-ghost'
				| 'finished'
				| 'water'
				| 'abandoned'
			readonly seconds?: number
		}
	| { readonly kind: 'career'; readonly level: number }
) & { readonly at?: number }
