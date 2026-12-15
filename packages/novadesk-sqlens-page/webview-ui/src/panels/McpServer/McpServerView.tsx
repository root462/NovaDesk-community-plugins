import React, { useState, useEffect, useCallback } from 'react';
import { postMessage as postRaw, onMessage } from '../../hooks/useVsCode';
import Icon from '../../components/Icon';
import { t } from '../../i18n';
import './McpServer.css';

interface McpToolSummary {
  name: string;
  description: string;
}

interface McpStatusData {
  /** 工具已注册到 novadesk Library，页面按可用状态展示。 */
  running: boolean;
  endpoint: string;
  port: number;
  transport: string;
  /** 服务端已脱敏的 Authorization，仅用于展示。 */
  tokenMasked: string;
  hasToken: boolean;
  readOnly: boolean;
  allowWrite: boolean;
  allowDdl: boolean;
  writeMode: 'readonly' | 'write' | 'ddl';
  maxRows: number;
  allowedConnections: string[];
  blockedTables: string[];
  toolCount: number;
  tools: McpToolSummary[];
  configPath: string;
  source: 'library' | 'default';
}

export default function McpServerView({ instanceId = 'mcp-server' }: { instanceId?: string }) {
  const post = useCallback((message: any) => postRaw({ ...message, instanceId }), [instanceId]);
  const [data, setData] = useState<McpStatusData | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const unsub = onMessage((msg: any) => {
      if (msg?.instanceId !== instanceId) { return; }
      if (msg.type === 'mcpStatus') {
        setData(msg.data);
        setError('');
      } else if (msg.type === 'error') {
        setError(msg.data?.message || t('Failed to load MCP configuration'));
      }
    });
    post({ type: 'ready' });
    post({ type: 'mcpGetStatus' });
    return unsub;
  }, [instanceId, post]);

  /** 重新读取 MCP 状态，用于手动刷新。 */
  const refresh = () => post({ type: 'mcpGetStatus' });
  /** 复制端点地址。 */
  const copyEndpoint = () => post({ type: 'mcpCopyEndpoint', data: { endpoint: data?.endpoint || '' } });
  /** 复制完整客户端配置，令牌只在剪贴板中出现。 */
  const copyConfig = () => post({ type: 'mcpCopyConfig' });
  /** 切换只读与读写模式。 */
  const toggleReadOnly = () => post({ type: 'mcpToggleReadOnly', data: { readOnly: !data?.readOnly } });
  /**
   * 切换写操作许可。
   *
   * 只读模式下直接开启写权限时，同时退出只读模式；否则开关看似可点
   * 却不会生效，用户会误以为功能失效。
   */
  const toggleWrite = () => {
    const next = !data?.allowWrite;
    post({ type: 'mcpToggleWrite', data: { allowWrite: next, readOnly: next ? false : data?.readOnly } });
  };
  /** 切换 DDL 许可，开启时同样自动退出只读模式。 */
  const toggleDdl = () => {
    const next = !data?.allowDdl;
    post({ type: 'mcpToggleDdl', data: { allowDdl: next, readOnly: next ? false : data?.readOnly } });
  };

  if (error) {
    return (
      <div className="mcp-panel">
        <div className="mcp-empty">
          <Icon name="close" size={30} strokeWidth={1.2} />
          <p>{error}</p>
          <button className="mcp-btn" onClick={refresh}>{t('Retry')}</button>
        </div>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="mcp-panel">
        <div className="mcp-empty">
          <Icon name="plug" size={36} strokeWidth={1.2} />
          <p>{t('Loading...')}</p>
        </div>
      </div>
    );
  }

  const tokenDisplay = data.tokenMasked || t('No token');
  const allowed = data.allowedConnections.length > 0
    ? data.allowedConnections.join(', ')
    : t('No restriction');
  const blocked = data.blockedTables.length > 0
    ? data.blockedTables.join(', ')
    : t('No restriction');

  return (
    <div className="mcp-panel">
      <div className="mcp-header">
        <div className="mcp-header-left">
          <div className="mcp-status-badge running">
            <Icon name="dot" size={12} className="mcp-dot" />
            <span>{data.running ? t('Running') : t('Stopped')}</span>
          </div>
          <label
            className="mcp-switch"
            title={data.readOnly ? t('Access Mode: Read-only') : t('Access Mode: Read & Write')}
          >
            <input type="checkbox" checked={!data.readOnly} onChange={toggleReadOnly} />
            <span className="mcp-switch-track"><span className="mcp-switch-thumb" /></span>
            <span className="mcp-switch-label">{data.readOnly ? t('Read Only') : t('Read & Write')}</span>
          </label>
          <span className="mcp-header-divider" aria-hidden="true" />
          <label className="mcp-switch" title={t('Allow AI to run INSERT/UPDATE/DELETE')}>
            <input type="checkbox" checked={data.allowWrite} onChange={toggleWrite} />
            <span className="mcp-switch-track"><span className="mcp-switch-thumb" /></span>
            <span className="mcp-switch-label">{t('Allow writes')}</span>
          </label>
          <label className="mcp-switch" title={t('Allow AI to run CREATE/ALTER')}>
            <input type="checkbox" checked={data.allowDdl} onChange={toggleDdl} />
            <span className="mcp-switch-track"><span className="mcp-switch-thumb" /></span>
            <span className="mcp-switch-label">{t('Allow DDL')}</span>
          </label>
        </div>
        <div className="mcp-header-actions">
          <button className="mcp-icon-btn" onClick={refresh} title={t('Refresh')}>
            <Icon name="refresh" size={14} />
          </button>
        </div>
      </div>
      <div className="mcp-header-hint">
        {t('DROP and TRUNCATE are always blocked.')} {t('Turning on writes or DDL also switches the access mode to Read & Write.')}
      </div>

      <section className="mcp-card">
        <div className="mcp-card-title">{t('Endpoint & Token')}</div>
        <div className="mcp-endpoint-row">
          <code className="mcp-endpoint">{data.endpoint}</code>
          <button className="mcp-btn" onClick={copyEndpoint} title={t('Copy Endpoint')}>
            <Icon name="copy" size={13} />
          </button>
        </div>
        <div className="mcp-endpoint-row">
          <code className="mcp-token">{tokenDisplay}</code>
        </div>
        <button
          className="mcp-btn primary mcp-full"
          onClick={copyConfig}
          title={t('Copy full MCP config JSON (endpoint + bearer token)')}
        >
          <Icon name="copy" size={13} /> {t('Copy MCP Config')}
        </button>
        <div className="mcp-hint">{t('Bound to 127.0.0.1 only — not reachable from other machines.')}</div>
        <div className="mcp-hint">
          {t('This config goes through the novadesk gateway; the VS Code extension connects directly to 127.0.0.1:37421. Both expose the same tools.')}
        </div>
      </section>

      <section className="mcp-card">
        <div className="mcp-card-title">{t('Scope')}</div>
        <div className="mcp-kv">
          <span className="mcp-kv-key">{t('Allowed connections')}</span>
          <span className="mcp-kv-value" title={allowed}>{allowed}</span>
        </div>
        <div className="mcp-kv">
          <span className="mcp-kv-key">{t('Blocked tables')}</span>
          <span className="mcp-kv-value" title={blocked}>{blocked}</span>
        </div>
        <div className="mcp-kv">
          <span className="mcp-kv-key">{t('Max rows')}</span>
          <span className="mcp-kv-value">{data.maxRows}</span>
        </div>
        <div className="mcp-kv">
          <span className="mcp-kv-key">{t('Config source')}</span>
          <span className="mcp-kv-value" title={data.configPath}>
            {data.source === 'library' ? t('Library config') : t('Default endpoint')}
          </span>
        </div>
      </section>

      <section className="mcp-card">
        <div className="mcp-card-title">
          {t('Tools')}
          <span className="mcp-muted">{data.toolCount}</span>
        </div>
        <ul className="mcp-tool-list">
          {data.tools.map(tool => (
            <li key={tool.name} className="mcp-tool">
              <code className="mcp-tool-name">{tool.name}</code>
              <span className="mcp-tool-desc" title={t(tool.description)}>{t(tool.description)}</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
