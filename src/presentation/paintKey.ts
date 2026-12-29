/** Content Studio and city artwork reserve the same shaded magenta range.
 * Keep neutral highlights, warm metal and blue glazing outside the key. */
const KEY_THRESHOLD = 7
export function isMagentaPaint(red: number, green: number, blue: number): boolean {
  return Math.min(red, blue) - green > Math.max(KEY_THRESHOLD, Math.abs(red - blue))
}
