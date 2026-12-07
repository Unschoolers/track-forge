/** Advance only the local QA countdown; leave subsequent gameplay live. */
export async function advanceCountdown(page) {
  return page.evaluate(() => {
    const qa = window.__trackForgeQa
    if (!qa) throw new Error('Dev-only QA bridge unavailable')
    // The existing bridge preserves the session's fixed tick and catch-up cap.
    for (let chunk = 0; chunk <= 20; chunk++) {
      const race = qa.snapshot().race
      if (!race || race.paused) throw new Error('Expected an active local race')
      if (race.phase === 'running') return race.elapsed
      if (race.phase !== 'countdown') throw new Error('Unexpected race phase: ' + race.phase)
      if (chunk < 20) qa.advanceRace(0.25)
    }
    throw new Error('Countdown did not complete within five simulated seconds')
  })
}
