export class Problem extends Error {
  constructor(code, status = 400, message = code) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

export function publicError(error) {
  return error instanceof Problem
    ? { error: error.code, message: error.message }
    : { error: 'io-error', message: '操作失败，请检查路径、权限或来源状态。' };
}
