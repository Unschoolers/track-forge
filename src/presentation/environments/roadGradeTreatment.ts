/** Visual-only, reversal-invariant road grade cue. Grade is the canonical
 * road surface angle in radians; only its magnitude affects presentation. */
export function roadGradeShadeAlpha(grade: number): number {
  if (!Number.isFinite(grade)) return 0
  const intensity = Math.max(0, Math.min(1, (Math.abs(grade) - 0.012) / 0.18))
  return intensity * 0.2
}
