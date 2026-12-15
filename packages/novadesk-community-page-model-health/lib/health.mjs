import { randomUUID } from "node:crypto";
import { probeModel } from "./gateway.mjs";

export function cleanError(error) {
  return String(error?.message || error || "未知错误")
    .replace(/Bearer\s+[^\s,;]+/gi, "Bearer [redacted]")
    .replace(/\b(?:sk|key|token)-[A-Za-z0-9_-]{8,}\b/g, "[redacted]")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s{2,}/g, " ")
    .slice(0, 500);
}

export function classifyError(error, cancelled = false) {
  if (cancelled) return { status: "cancelled", label: "已取消" };
  const status = Number(error?.status || 0);
  if (status === 401 || status === 403) return { status: "auth", label: "认证失败" };
  if (status === 429) return { status: "rate_limit", label: "触发限流" };
  if (status === 404) return { status: "unavailable", label: "模型不可用" };
  if (status >= 500) return { status: "upstream", label: "上游服务错误" };
  if (status >= 400) return { status: "rejected", label: "请求被拒绝" };
  const message = String(error?.message || error || "").toLowerCase();
  const code = String(error?.code || error?.cause?.code || "").toUpperCase();
  if (message.includes("timeout") || message.includes("timed out") || error?.name === "TimeoutError") return { status: "timeout", label: "测试超时" };
  if (message.includes("没有检测到正文") || message.includes("空响应")) return { status: "empty", label: "空响应" };
  if (["ECONNREFUSED", "ECONNRESET", "ENOTFOUND", "EAI_AGAIN", "UND_ERR_CONNECT_TIMEOUT"].includes(code) || message.includes("fetch failed")) return { status: "network", label: "网络错误" };
  return { status: "error", label: "测试失败" };
}

export function createHealthRunner({ probe = probeModel, persist = async () => {} } = {}) {
  let current = null;
  let active = null;
  let nextIndex = 0;
  let controller = null;

  function publicRun() {
    if (!current) return null;
    return {
      id: current.id,
      status: current.status,
      startedAt: current.startedAt,
      finishedAt: current.finishedAt || null,
      total: current.results.length,
      completed: current.results.filter((item) => !["queued", "running"].includes(item.status)).length,
      results: current.results.map(({ startedAt, ...item }) => ({ ...item })),
      storageError: current.storageError || "",
    };
  }

  async function execute() {
    const run = current;
    const workers = Array.from({ length: run.concurrency }, async () => {
      while (!controller.signal.aborted) {
        const index = nextIndex++;
        if (index >= run.results.length) return;
        const result = run.results[index];
        result.status = "running";
        result.startedAt = Date.now();
        try {
          const measurement = await probe(result.model, {
            timeoutMs: run.timeoutMs,
            signal: controller.signal,
            gateway: run.gateway,
          });
          result.status = "ok";
          result.firstTokenMs = measurement.firstTokenMs;
          result.totalMs = Date.now() - result.startedAt;
          result.preview = measurement.preview || "";
        } catch (error) {
          const classified = classifyError(error, controller.signal.aborted);
          result.status = classified.status;
          result.label = classified.label;
          result.error = controller.signal.aborted ? "用户停止了本次体检" : cleanError(error);
          result.totalMs = Date.now() - result.startedAt;
        } finally {
          delete result.startedAt;
        }
      }
    });
    await Promise.all(workers);
    if (current !== run) return;
    for (const result of run.results) {
      if (["queued", "running"].includes(result.status)) {
        result.status = "cancelled";
        result.label = "已取消";
        result.error = "用户停止了本次体检";
      }
    }
    run.status = controller.signal.aborted ? "cancelled" : "completed";
    run.finishedAt = new Date().toISOString();
    try { await persist(publicRun()); } catch (error) { run.storageError = cleanError(error); }
    if (current !== run) return;
    active = null;
    controller = null;
  }

  return {
    snapshot: publicRun,
    start(models, options = {}) {
      if (active || current?.status === "stopping") {
        const error = new Error("已有一次体检正在运行，请先停止或等待完成");
        error.code = "RUNNING";
        throw error;
      }
      if (!Array.isArray(models) || models.length === 0) throw new Error("请至少选择一个模型");
      if (models.length > 500) throw new Error("单次最多测试 500 个模型");
      const unique = [...new Set(models.map(String).filter(Boolean))];
      const timeoutMs = Math.min(120_000, Math.max(3000, Number(options.timeoutMs) || 20_000));
      const concurrency = Math.min(8, Math.max(1, Math.round(Number(options.concurrency) || 3)));
      controller = new AbortController();
      current = {
        id: randomUUID(),
        status: "running",
        startedAt: new Date().toISOString(),
        finishedAt: null,
        timeoutMs,
        concurrency,
        gateway: options.gateway || "",
        results: unique.map((model) => ({
          model,
          name: String(options.names?.[model] || model),
          provider: model.includes("/") ? model.slice(0, model.indexOf("/")) : "",
          status: "queued",
          label: "等待测试",
          firstTokenMs: null,
          totalMs: null,
          error: "",
          preview: "",
        })),
      };
      nextIndex = 0;
      const run = current;
      const abortController = controller;
      // execute() 在最后一个 await 后同步清理；这里也必须等清理结束，
      // 否则停止中的旧批次会与紧接着启动的新批次共享 controller。
      active = execute().catch((error) => {
        run.status = "failed";
        run.finishedAt = new Date().toISOString();
        run.storageError = cleanError(error);
      }).finally(() => {
        if (current !== run) return;
        active = null;
        if (controller === abortController) controller = null;
      });
      return publicRun();
    },
    stop() {
      if (!active) return false;
      current.status = "stopping";
      controller.abort(new Error("cancelled"));
      return true;
    },
  };
}
