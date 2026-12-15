// One error shape for the store, the backup code and the HTTP layer: a
// stable code, a message meant for the reader, and a status for the API.
export class AppError extends Error {
  constructor(code, message, status = 400, extra = {}) {
    super(message);
    this.name = "AppError";
    this.code = code;
    this.status = status;
    Object.assign(this, extra);
  }
}

export function invalidInput(message, code = "invalid_input") {
  return new AppError(code, message, 400);
}

export function invalidData(message, code = "invalid_data") {
  return new AppError(code, message, 422);
}
