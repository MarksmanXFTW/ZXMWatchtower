// Watchtower by marksmanx
export class AppError extends Error {
  status: number; code: string
  constructor(status: number, code: string, message: string) { super(message); this.status = status; this.code = code }
}
export const bad = (message: string, code = 'invalid') => new AppError(400, code, message)
export const denied = (message = 'You do not have permission to do this.') => new AppError(403, 'denied', message)
export const missing = (what: string) => new AppError(404, 'not_found', `${what} not found.`)
export const conflict = (message: string) => new AppError(409, 'conflict', message)
