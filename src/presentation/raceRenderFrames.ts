import { EventBus } from '@/application/eventBus'

/** Optional HUD telemetry; only actual Phaser render submissions are published. */
export const raceRenderFrames = new EventBus<number>()
