import { Problem, publicError } from '../errors.mjs';

export class Operations {
  constructor(epoch, capacity = 1000) { this.epoch = epoch; this.capacity = capacity; this.records = new Map(); this.locks = new Set(); }
  get(id) {
    const record = this.records.get(id);
    if (!record) throw new Problem('unknown-operation', 404, '操作记录不存在；这不代表原操作失败。');
    return structuredClone(record.operation);
  }
  matching(projectId, payload) {
    const existing = this.records.get(payload.operationId);
    if (!existing) return undefined;
    if (existing.fingerprint !== JSON.stringify({ projectId, ...payload })) throw new Problem('operation-id-reused', 409, '操作标识已用于另一请求。');
    return this.get(payload.operationId);
  }
  submit(projectId, target, payload, execute) {
    const fingerprint = JSON.stringify({ projectId, ...payload });
    const id = payload.operationId;
    const existing = this.matching(projectId, payload);
    if (existing) return existing;
    if (this.records.size >= this.capacity) throw new Problem('capacity', 429, '当前服务操作记录已达上限，请在确认全部终态后重新打开服务。');
    const key = projectId + ':' + target;
    if (this.locks.has(key)) throw new Problem('busy', 409, '文件有执行中或结果未知的操作，禁止重试。');
    this.locks.add(key);
    const operation = { id, epoch: this.epoch, state: 'pending' };
    this.records.set(id, { fingerprint, operation });
    Promise.resolve().then(execute).then(result => { operation.state = 'succeeded'; operation.result = result; }, error => {
      operation.state = error.code === 'save-result-unknown' ? 'unknown' : 'failed';
      Object.assign(operation, publicError(error));
      if (operation.state === 'unknown') { operation.error = 'save-result-unknown'; operation.message = '写入结果未确认；请保留编辑内容，不要重试。'; }
    }).finally(() => { if (operation.state !== 'unknown') this.locks.delete(key); });
    return this.get(id);
  }
}
