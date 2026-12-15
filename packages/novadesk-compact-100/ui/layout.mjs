import { icons } from "./icons.mjs";

const disclosure = `<span class="disclosure-icon" aria-hidden="true">${icons.chevron}</span>`;

export const layout = `
  <header class="page-header full-only">
    <span class="eyebrow">NOVADESK · 网关插件</span>
    <h1>自动压缩</h1>
    <p class="subtitle">为有限轮数的供应商，提前整理长对话。</p>
  </header>
  <div id="error-summary" class="error-summary" role="alert" tabindex="-1" hidden></div>
  <fieldset id="settings-controls" disabled>
    <legend class="sr-only">自动压缩设置</legend>
    <section class="card master-card full-only" aria-label="总开关">
      <div class="master-label"><span class="brand-mark" aria-hidden="true">${icons.compact}</span><div><h2>启用自动压缩</h2><p id="master-state">按已配置的规则生效</p></div></div>
      <label class="switch"><input id="enabled" type="checkbox" role="switch"><span class="switch-track" aria-hidden="true"></span><span class="sr-only">启用自动压缩</span></label>
    </section>
    <section class="rule-section" aria-label="压缩规则">
      <div class="section-heading full-only"><div><h2>压缩规则 <span id="rule-count" class="count">0</span></h2><p>先配置需要限制轮数的供应商。</p></div><button id="show-add" class="secondary" type="button" aria-expanded="false" aria-controls="add-panel"><span class="button-icon" aria-hidden="true">${icons.plus}</span>添加规则</button></div>
      <div class="scope-picker full-only" role="group" aria-label="规则分类">
        <button id="suppliers-tab" type="button" aria-pressed="true" aria-controls="rules"><span class="button-icon" aria-hidden="true">${icons.provider}</span>供应商 <span id="supplier-count" class="tab-count">0</span></button>
        <button id="routes-tab" type="button" aria-pressed="false" aria-controls="rules"><span class="button-icon" aria-hidden="true">${icons.route}</span>路由 <span id="route-count" class="tab-count">0</span><span class="optional">可选</span></button>
      </div>
      <p id="scope-description" class="scope-description full-only">仅在指定供应商处理请求时检查轮数，适合受限供应商优先、其他供应商兜底的路由。</p>
      <section id="add-panel" class="card add-panel" hidden aria-label="添加压缩规则">
        <div class="add-heading"><h3>添加规则</h3><p>选择作用范围，再选择要保护的目标。</p></div>
        <div class="field"><label for="target-kind">作用范围</label><select id="target-kind"><option value="provider">供应商</option><option value="route">路由 · 可选</option></select></div>
        <div id="supplier-fields" class="target-fields">
          <div class="field"><label for="provider-picker">供应商</label><select id="provider-picker" aria-describedby="provider-read-status"><option value="">选择供应商…</option></select><span id="provider-read-status" class="helper"></span></div>
          <div id="manual-provider-field" class="field" hidden><label for="manual-provider">供应商 ID</label><input id="manual-provider" placeholder="例如 my-relay" spellcheck="false" autocomplete="off"></div>
        </div>
        <div id="route-fields" class="target-fields" hidden>
          <div class="field"><label for="route-id">路由 ID</label><input id="route-id" placeholder="group/auto-my-model" spellcheck="false" autocomplete="off" aria-describedby="route-read-status"><span id="route-read-status" class="helper">当前 NovaDesk 未开放路由列表，请从网关的路由设置复制 ID，手动添加。可填写 group/… 或省略 group/ 前缀。</span></div>
          <p class="scope-callout">路由规则会在所有候选供应商成功回复时检查轮数，仅支持原生压缩。供应商规则够用时，无需添加。</p>
        </div>
        <p id="add-error" class="field-error" role="alert"></p>
        <div class="add-actions"><button id="cancel-add" type="button" class="secondary">取消</button><button id="add-rule" type="button">添加规则</button></div>
      </section>
      <div id="rules" class="rules"></div>
      <div id="empty" class="card empty" hidden><span id="empty-icon" class="empty-mark" aria-hidden="true">${icons.provider}</span><h3>添加第一个供应商</h3><p>只为有轮数限制的供应商设置规则。100 轮上限可从 90 轮触发开始。</p><button id="empty-add" class="secondary" type="button">添加供应商规则</button></div>
    </section>
    <aside class="notice"><span class="info-icon" aria-hidden="true">${icons.info}</span><p>原生压缩由 Codex 或 Claude Code 完成，整理后的同一份历史会用于后续供应商请求。</p></aside>
    <div class="help-group full-only">
      <details class="help-item"><summary>如何选择模式${disclosure}</summary><div class="details-content prose"><p><strong>原生压缩：</strong>在成功回复达到轮数时，提示 Codex / Claude Code 执行自己的摘要流程。保持客户端自动压缩开启，无需另配摘要服务；摘要会损失部分细节，用量显示会受到触发信号影响。</p><p><strong>历史合并：</strong>将旧的可读内容和工具记录合成一份历史，保留近期结构。不调用模型，也不保证减少 token；引用、加密内容或无法安全切分的工具链会跳过。</p><p>工作区由客户端继续管理。插件不能通用地重置供应商在服务端累计的会话次数；已被拒绝的请求也无法靠成功回复信号恢复。</p></div></details>
      <details class="help-item"><summary>供应商和路由有什么区别${disclosure}</summary><div class="details-content prose"><p><strong>供应商规则：</strong>只在指定供应商处理请求时检查，适合把受限供应商排在前面。原生模式需由它成功回答后触发。</p><p><strong>路由规则（可选）：</strong>无论当前选中哪家供应商，整个逻辑路由都会检查轮数。适合无限制主供应商长期回答、受限供应商偶尔兜底的场景，会使整个会话提前整理。</p><p>原生压缩整理的是客户端共享的历史，两种范围都不能让各家供应商分别保留不同的客户端历史。轮数取自请求可见历史，并不是每家供应商的独立调用次数。</p></div></details>
      <details class="help-item"><summary>网关与客户端设置${disclosure}</summary><div class="details-content prose"><p>在实际转发上游请求的 NovaDesk 网关配置即可，客户端可位于另一台机器。Codex 使用标准 Responses 网关；Claude Code 使用 Anthropic Messages 网关。保留原始调用方信息的多级 NovaDesk 转发也适用。</p><p>Codex 自带账号登录的直通路径不经过本插件。自定义模型需由客户端正确识别上下文窗口；摘要请求应交给能接受完整历史的模型，可在 NovaDesk 路由设置中使用“压缩请求”条件。</p></div></details>
    </div>
  </fieldset>
  <footer class="save-bar" data-state="loading"><div class="save-message"><span class="status-dot" aria-hidden="true"></span><div><p id="status" role="status" aria-live="polite">正在读取配置…</p><p id="save-hint" class="helper">更改保存后，从下一次请求起生效。</p></div></div><div class="save-actions"><button id="undo-remove" type="button" class="secondary" hidden>撤销移除</button><button id="discard" type="button" class="quiet" disabled>还原更改</button><button id="save" type="button" disabled>保存更改</button></div></footer>`;
