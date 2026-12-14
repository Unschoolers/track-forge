/** Standard HTTP response and error codes used by the API transport. */
export const HTTP_STATUS = {
  ok: 200,
  created: 201,
  accepted: 202,
  noContent: 204,
  badRequest: 400,
  unauthorized: 401,
  forbidden: 403,
  notFound: 404,
  methodNotAllowed: 405,
  requestTimeout: 408,
  conflict: 409,
  gone: 410,
  preconditionFailed: 412,
  contentTooLarge: 413,
  unprocessableContent: 422,
  upgradeRequired: 426,
  tooManyRequests: 429,
  internalServerError: 500,
  serviceUnavailable: 503,
} as const

const HTTP_REDIRECTION_START = 300

export function isHttpSuccess(status: number): boolean {
  return status >= HTTP_STATUS.ok && status < HTTP_REDIRECTION_START
}
