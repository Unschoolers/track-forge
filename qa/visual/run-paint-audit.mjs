/** Read only the compact status. The offline report receives artwork separately. */
export async function runPaintAudit(page, url = '/qa/visual/paint-audit.html') {
  await page.goto(url, { waitUntil: 'commit' })
  const output = page.locator('output[data-state]')
  await output.waitFor({ state: 'attached' })
  const content = await output.textContent()
  if (await output.getAttribute('data-state') !== 'complete') throw new Error(content)
  return JSON.parse(content)
}
