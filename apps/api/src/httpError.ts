/** Transport-independent service error, shared by HTTP handlers and service tests. */
export class HttpError extends Error {
  constructor(readonly status: number, message: string) { super(message) }
}
