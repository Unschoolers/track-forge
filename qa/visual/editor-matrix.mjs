const MATRIX_FIELDS = ['editor', 'surface', 'size', 'input']
const MAX_CASES_PER_MATRIX = 96

function validateChoices(id, field, choices) {
  if (!choices.length) throw new Error(`Editor matrix ${id} needs at least one ${field} choice`)
  const seen = new Set()
  for (const choice of choices) {
    if (typeof choice !== 'string' || !choice.trim()) throw new Error(`Invalid editor matrix choice for ${id}.${field}`)
    const key = choice.toLowerCase()
    if (seen.has(key)) throw new Error(`Duplicate editor matrix choice for ${id}.${field}: ${choice}`)
    seen.add(key)
  }
}

function expandCase(entry) {
  if (!entry?.editor) return [entry]
  const fields = MATRIX_FIELDS.filter(field => Array.isArray(entry[field]))
  if (!fields.length) return [entry]
  if (typeof entry.id !== 'string' || !entry.id) throw new Error('Each editor matrix needs a string id')

  let count = 1
  for (const field of fields) {
    const choices = entry[field]
    count *= choices.length
    if (count > MAX_CASES_PER_MATRIX) throw new Error(`Editor matrix ${entry.id} exceeds ${MAX_CASES_PER_MATRIX} cases`)
    validateChoices(entry.id, field, choices)
  }

  return fields.reduce((cases, field) => cases.flatMap(candidate =>
    entry[field].map(choice => ({ ...candidate, id: `${candidate.id}-${choice}`, [field]: choice }))), [entry])
}

export function expandEditorCases(entries) {
  return entries.flatMap(expandCase)
}
