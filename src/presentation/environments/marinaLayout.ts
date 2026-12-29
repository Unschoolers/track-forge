/** Local stamp coordinates. Positive y is out from the bank. */
export const MARINA = {
  size: 100,
  spacing: 60,
  priority: -1,
  bank: -33,
  landing: { x: -9, y: -43, width: 18, height: 20 },
  pier: { x: -6, y: -29, width: 12, height: 70 },
  head: { x: -13, y: 33, width: 26, height: 8 },
  water: { left: -37, top: -27, right: 37, bottom: 48 },
  hulls: [
    { x: -20, y: 7, length: 55, width: 17, turn: 0, short: false },
    { x: 21, y: 15, length: 49, width: 16, turn: Math.PI, short: true },
  ],
  // These circles enclose the landing and the occupied water, including shadows.
  clearance: [
    { x: 0, y: -33, radius: 15 },
    { x: -17, y: 10, radius: 43 },
    { x: 17, y: 10, radius: 43 },
  ],
} as const
