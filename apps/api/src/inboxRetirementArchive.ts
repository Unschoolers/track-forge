import { digest } from './trackBackup.js'
import { decodeContent, type CompressedContent } from './compressedContent.js'

export function verifiedContent(row: { payload: CompressedContent; hash: string }, maximum: number): string {
  const content = decodeContent(row.payload, maximum)
  if (digest(content) !== row.hash) throw new Error('Corrupted private migration snapshot.')
  return content
}

