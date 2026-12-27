/** Only call with an already authenticated Google subject or its verified device session. */
export function isCupPracticeOwner(subject: string): boolean {
  const owner = process.env.TRACKFORGE_ADMIN_GOOGLE_SUB?.trim()
  return Boolean(process.env.TRACKFORGE_ADMIN_GOOGLE_CLIENT_ID?.trim() &&
    owner && /^[0-9]{1,128}$/.test(owner) && subject === owner)
}
