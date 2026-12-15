import {commandFailure} from './operation-controls.mjs';
import { mapLimit } from './performance.mjs';
// Account connector assignments are Bot-local, independent of global library
// definitions. Record previous policies so clearing a plugin assignment restores
// user equipment, and stop on edits made outside this plugin.
import { randomUUID } from "node:crypto";
import { list, policyRows, toolRows } from "./inventory-shapes.mjs";
import {
  comparablePolicy as comparable,
  samePolicy as same,
  planAccountConnector,
  accountOrder,
} from "./account-plan.mjs";

export async function syncAccountConnectors({ options, state, run, save, operations }) {
  const desired = options.syncMcp ? (options.accountConnectors ?? {}) : {};
  const owned = (state.accountConnectors ??= {});
  const ids = [...new Set([...Object.keys(desired), ...Object.keys(owned)])];
  if (!ids.length || options.dryRun === true || options.dryRun === "true")
    return { incomplete: false };
  const call = async (args, callOptions = {}) => {
    const response = await run(args, { timeoutMs: 20000, ...callOptions });
    if (!response.ok) throw Object.assign(Error("账户连接器操作未完成；现有分配已保留"),commandFailure(response));
    return response.json;
  };
  const catalog = new Map();
  const catalogRead = args => {
    const key = JSON.stringify(args);
    if (!catalog.has(key)) catalog.set(key, call(args));
    return catalog.get(key);
  };
  const bots = list(await call(["agent", "list"]), ["agents", "bots"]);
  const botCurrentCache = new Map();
  const failures = [];
  const skipped = new Set();
  let incomplete = false;
  for (const revoking of [true, false])
    await mapLimit(ids, 4, async (id) => {
      if (skipped.has(id)) return;
      try {
        const bot = bots.find((bot) => bot.id === id);
        if (!bot) {
          if (Object.hasOwn(owned, id)) {
            delete owned[id];
            await save([['accountConnectors', id]]);
          }
          if (Object.keys(desired[id] ?? {}).length > 0) {
            throw Error("Bot 已不存在，账户分配无法执行");
          }
          return;
        }
        const slugs = accountOrder(desired[id], owned[id]).filter(slug => revoking ? !desired[id]?.[slug] : !!desired[id]?.[slug]);
        if (!slugs.length) return;
        if (
          !["pi-agent", "claude-code", "codex"].includes(
            bot.modelPreference?.runtime,
          )
        )
          throw Error("Bot 不支持账户连接器");
        let current = botCurrentCache.get(id);
        if (!current) {
          current = new Map(
            policyRows(await call(["agent", "connector", "list", id])).map(
              (x) => [x.slug, x],
            ),
          );
          botCurrentCache.set(id, current);
        }
        const history = (owned[id] ??= {});
        for (const slug of slugs) {
          let operation;
          try {
            const want = desired[id]?.[slug] ?? null;
            const record = history[slug];
            const actual = current.get(slug) ?? null;
            const transition = planAccountConnector(
              actual,
              want,
              record,
              options.accountResolutions?.[id]?.[slug],
            );
            if (transition.conflict) throw Error("连接器配备已由其他页面修改");
            const next = transition.next;
            if (want && !transition.keepExternal) {
              const [status, toolsData] = await Promise.all([
                catalogRead(["mcp", "catalog", "status", slug]),
                catalogRead(["mcp", "catalog", "tools", slug]),
              ]);
              if ((status.status ?? status.connection?.status) !== "connected")
                throw Error("账户连接器尚未连接");
              const tools = new Set(
                toolRows(toolsData).map((x) => x.slug),
              );
              if (
                !want.allow.length ||
                [...want.allow, ...(want.deny ?? [])].some((x) => !tools.has(x))
              )
                throw Error("工具权限无效或已变化");
            }
            const keepUnedited = transition.keepExternal && Boolean(want) && !same(want, actual);
            const unchanged =
              Boolean(want) &&
              same(actual, next) &&
              Boolean(record) &&
              !Object.hasOwn(record, "pending") &&
              (keepUnedited || (same(record.applied, next) && !transition.resolved && !transition.keepExternal));
            operation = operations ? await operations.begin('accounts',id,slug,{want,resolution:options.accountResolutions?.[id]?.[slug]},['account-catalog'],unchanged) : true;
            if (!operation) {
              if (!unchanged) incomplete = true;
              continue;
            }
            if (unchanged) { await operations?.finish(operation); continue; }
            if (!same(actual, next)) {
              botCurrentCache.delete(id);
              const latest =
                policyRows(await call(["agent", "connector", "list", id], { timeoutMs: 20_000, bypassCache: true })).find(
                  (x) => x.slug === slug,
                ) ?? null;
              if (!same(actual, latest))
                throw Error("核对期间工具权限已变化，请刷新后重试");
              // Save the intended transition before the mutation. A lost CLI
              // response is reconciled against pending on the next round.
              history[slug] = {
                ...(record ?? {
                  previous: comparable(actual),
                  applied: comparable(actual),
                }),
                pending: comparable(next),
              };
              await save([['accountConnectors', id, slug]]);
              if (next) {
                await call([
                  "agent",
                  "connector",
                  actual ? "update" : "add",
                  id,
                  slug,
                  "--allow",
                  next.allow.join(","),
                  ...(next.deny?.length ? ["--deny", next.deny.join(",")] : actual?.deny?.length ? ["--deny", ""] : []),
                ]);
              } else if (actual)
                await call(["agent", "connector", "rm", id, slug]);
              const verified =
                policyRows(await call(["agent", "connector", "list", id])).find(
                  (x) => x.slug === slug,
                ) ?? null;
              if (!same(verified, next)) throw Error("连接器保存结果尚未核实");
              if (verified) current.set(slug, verified);
              else current.delete(slug);
            }
            if (want) {
              if (keepUnedited && record) {
                history[slug] = {
                  previous: record.previous,
                  applied: record.applied,
                  ...(record.revision ? { revision: record.revision } : {}),
                };
              } else {
                history[slug] = {
                  previous: transition.keepExternal
                    ? comparable(actual)
                    : record
                      ? record.previous
                      : comparable(actual),
                  applied: comparable(next),
                  ...(transition.resolved
                    ? { revision: randomUUID() }
                    : history[slug]?.revision
                      ? { revision: history[slug].revision }
                      : {}),
                };
              }
            } else delete history[slug];
            if (operations) await operations.finish(operation, true, [['accountConnectors', id, slug]]);
            else await save([['accountConnectors', id, slug]]);
          } catch (error) {
            incomplete = true;
            if (!operation && operations) {
              operation = await operations.begin('accounts',id,slug,{want:desired[id]?.[slug]??null,resolution:options.accountResolutions?.[id]?.[slug]},['account-catalog']);
              if (!operation) continue;
            }
            await operations?.finish(operation,false,[],error);
            failures.push({ botId: id, slug, reason: error.message });
          }
        }
        if (!Object.keys(history).length) {
          delete owned[id];
          await save([['accountConnectors', id]]);
        }
      } catch (error) {
        incomplete = true;
        skipped.add(id);
        failures.push({ botId: id, slug: null, reason: error.message });
      }
    });
  if (failures.length) {
    const error = Error(`${failures.length} 项账户连接器分配待处理`);
    error.failures = failures;
    throw error;
  }
  return { incomplete };
}
