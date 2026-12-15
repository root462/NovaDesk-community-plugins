// 异常结果 Webhook 通知：fire-and-forget，失败只记日志，绝不影响 run 落盘与调度。
// 只在明确的异常 outcome 时发；成功（confirmed/reset/ok）静默。内容为纯文本，
// 账号指纹与长串凭据做基础脱敏后发出，Webhook 地址来自 settings，由服务端持有。
import type { Run, Task } from "./types";

/** 需要通知的异常 outcome；running/unknown 等非终态与成功态都不发 */
const ALERT_OUTCOMES = new Set(["missed", "no_effect", "failed"]);

/** 通知请求超时：通知是附加能力，不能拖住调用方 */
const NOTIFY_TIMEOUT_MS = 5_000;

/** 只做基础脱敏：key 形态、长串不透明令牌、URL 查询凭据；任务名/账号由调用方按需脱敏 */
function scrub(text: string): string {
  return text
    .replace(/\b(sk|pk|rk|ak|key)-[\w-]{8,}/gi, "<key>")
    .replace(/([?&](?:key|api_?key|token|access_token|auth|sig|signature|cookie)=)[^&\s"']+/gi, "$1<redacted>")
    .replace(/[A-Za-z0-9_-]{32,}/g, "<token>");
}

export function shouldNotify(run: Run): boolean {
  return ALERT_OUTCOMES.has(run.outcome);
}

/** 组装一条通知正文（纯文本，多行） */
export function notificationText(task: Task, run: Run): string {
  const lines = [
    `窗口预热异常：${scrub(task.name)}`,
    `结果：${run.outcome}`,
    `账号：${task.provider}/${scrub(task.account)}`,
  ];
  if (run.due) lines.push(`到期：${run.due}`);
  if (run.model) lines.push(`模型：${scrub(run.model)}`);
  if (run.reason) lines.push(`原因：${scrub(run.reason)}`);
  return lines.join("\n");
}

/** 底层 POST：返回是否成功；超时/非 2xx/异常都算失败，不抛错。 */
function postText(url: string, text: string): Promise<boolean> {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      console.warn("[window-warmup] 通知 Webhook 只支持 http/https");
      return Promise.resolve(false);
    }
    return fetch(url, {
      method: "POST",
      headers: { "content-type": "text/plain; charset=utf-8" },
      body: text,
      signal: AbortSignal.timeout(NOTIFY_TIMEOUT_MS),
    }).then(
      (res) => { if (!res.ok) console.warn(`[window-warmup] 通知返回 HTTP ${res.status}`); return res.ok; },
      (e) => { console.warn(`[window-warmup] 通知发送失败：${e instanceof Error ? e.message : String(e)}`); return false; },
    );
  } catch {
    console.warn("[window-warmup] 通知 Webhook 地址非法，已跳过");
    return Promise.resolve(false);
  }
}

/** 组装一条测试通知正文（纯文本） */
export function testNotificationText(): string {
  return [
    "窗口预热 · 测试通知",
    "这是一条测试消息，说明 Webhook 配置可用。",
  ].join("\n");
}

/** 测试 Webhook 连通性；返回是否发送成功，供页面给出反馈。 */
export function sendTestNotification(url: string): Promise<boolean> {
  return postText(url, testNotificationText());
}

/**
 * 发一条通知；永不抛错。fire-and-forget：调用方不 await 也行，这里返回一个已吞掉异常的 Promise。
 */
export function sendNotification(url: string, task: Task, run: Run): Promise<void> {
  if (!url || !shouldNotify(run)) return Promise.resolve();
  return postText(url, notificationText(task, run)).then(() => {});
}
