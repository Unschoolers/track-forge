export type IncomingTrackImportError =
  | 'read_failed'
  | 'too_many_files'
  | 'too_large'
  | 'invalid_encoding'
  | 'invalid_response'
