export class EditorState {
  constructor() { this.generation = 0; this.document = null; this.content = ''; this.status = 'empty'; }
  get locked() { return this.status === 'saving' || this.status === 'unknown'; }
  get hasUnsaved() { return Boolean(this.document && this.content !== this.document.content); }
  beginLoad() {
    if (this.locked || this.hasUnsaved) throw new Error('请先处理当前文件。');
    this.status = 'loading'; return ++this.generation;
  }
  loaded(generation, document) {
    if (generation !== this.generation) return false;
    this.document = document; this.content = document.content; this.status = 'clean'; return true;
  }
  change(content) {
    if (this.locked || this.status === 'loading' || !this.document || this.document.readOnly) throw new Error('编辑器已锁定。');
    this.content = content; this.status = this.hasUnsaved ? 'dirty' : 'clean';
  }
  discard() {
    if (this.locked) throw new Error('操作结果尚未确认。');
    this.content = this.document?.content || ''; this.status = this.document ? 'clean' : 'empty';
  }
  clear() { this.discard(); this.document = null; this.content = ''; this.status = 'empty'; ++this.generation; }
  beginSave() {
    if (this.locked || !this.document || this.document.readOnly) throw new Error('不能保存。');
    this.status = 'saving'; return this.generation;
  }
  saved(generation, document) { return this.loaded(generation, document); }
  failed(code) { this.status = code === 'save-result-unknown' ? 'unknown' : ['version-conflict', 'identity-changed'].includes(code) ? 'conflict' : 'error'; }
}
