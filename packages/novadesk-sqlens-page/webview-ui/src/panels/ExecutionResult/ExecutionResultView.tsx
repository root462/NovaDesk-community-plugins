import React, { useState, useEffect, useCallback } from 'react';
import { postMessage as postRaw, onMessage } from '../../hooks/useVsCode';
import Icon from '../../components/Icon';
import { copyText } from '../../utils/clipboard';
import { t } from '../../i18n';
import './ExecutionResultView.css';

interface ExecutionResultData {
  affectedRows?: number;
  executionTime?: number;
  sql: string;
  messages?: string[];
  /** Set when the statement failed — the view renders the error state. */
  error?: string;
}

/**
 * Lightweight result tab for statements that return no result set: writes
 * (INSERT/UPDATE/DELETE/DDL) and failed executions. Instead of a data grid the
 * panel keeps a small, persistent record of what ran and what happened.
 */
export default function ExecutionResultView({ instanceId = 'default' }: { instanceId?: string }) {
  const post = useCallback((message: any) => postRaw({ ...message, instanceId }), [instanceId]);

  const [data, setData] = useState<ExecutionResultData | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const unsub = onMessage((msg: any) => {
      if (msg?.instanceId !== instanceId) { return; }
      if (msg.type === 'execResult') {
        setData(msg.data || null);
        setCopied(false);
      }
    });
    post({ type: 'ready' });
    return unsub;
  }, [instanceId, post]);

  const copySql = useCallback(() => {
    if (!data?.sql) { return; }
    void copyText(data.sql).then((ok) => {
      if (!ok) { return; }
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    });
  }, [data]);

  if (!data) {
    return <div className="exec-result-view exec-result-empty">{t('Executing...')}</div>;
  }

  const failed = typeof data.error === 'string' && data.error.length > 0;
  const affected = data.affectedRows ?? 0;

  return (
    <div className="exec-result-view">
      <header className="exec-result-header">
        <div className="exec-result-meta">
          {failed ? (
            <span className="exec-result-badge failed">
              <Icon name="close" size={12} /> {t('Query failed')}
            </span>
          ) : (
            <span className="exec-result-badge">
              <Icon name="checkCircle" size={12} /> {t('Query executed')}
            </span>
          )}
          {!failed && (
            <span className="exec-result-stat">
              {affected === 1 ? t('1 row affected') : t('{0} rows affected', affected)}
            </span>
          )}
          {data.executionTime !== undefined && (
            <span className="exec-result-time">
              <Icon name="clock" size={11} /> {t('{0}ms', data.executionTime)}
            </span>
          )}
        </div>
        <button type="button" className="exec-result-action" onClick={copySql} title={t('Copy SQL')}>
          <Icon name={copied ? 'check' : 'copy'} size={13} /> {copied ? t('Copied') : t('Copy')}
        </button>
      </header>

      <div className="exec-result-body">
        {failed && (
          <div className="exec-result-error-block">
            <div className="exec-result-label">{t('Error message')}</div>
            <pre className="exec-result-error">{data.error}</pre>
          </div>
        )}
        {(data.messages && data.messages.length > 0) && (
          <div className="exec-result-messages">
            <div className="exec-result-label">{t('Server messages')}</div>
            {data.messages.map((message, index) => (
              <pre key={index} className="exec-result-message">{message}</pre>
            ))}
          </div>
        )}
        <div className="exec-result-sql-block">
          <div className="exec-result-label">{t('Executed statement')}</div>
          <pre className="exec-result-sql">{data.sql}</pre>
        </div>
      </div>
    </div>
  );
}
