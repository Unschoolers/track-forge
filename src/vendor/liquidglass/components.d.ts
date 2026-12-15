/** Narrow local typing for the upstream component and spring APIs. */
export interface GlassPanel extends HTMLElement {
  readonly surface: {
    setDelta(delta: { x: number; y: number; w: number; h: number }): void
  }
}

export function createSpring(
  initial: number,
  onUpdate: (value: number) => void,
  options: { stiffness: number; damping: number },
): { set(value: number): void; stop(): void }
