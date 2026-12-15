import { digest } from '../tracks/trackBackup.js'
import { decodeContent, type CompressedContent } from '../infrastructure/compressedContent.js'

export function verifiedContent(row: { payload: CompressedContent; hash: string }, maximum: number): string {
  const content = decodeContent(row.payload, maximum)
  if (digest(content) !== row.hash) throw new Error('Corrupted private migration snapshot.')
  return content
}

