import { agAppModel, agyGenStep, stepGenerator, stepTimes } from "./pb.js";

// 只读打开会话库。NovaDesk 插件宿主是 Bun；本机测试和 node 入口用 node:sqlite。
export async function openReadonly(file) {
  if (process.versions.bun) {
    const { Database } = await import("bun:sqlite");
    const db = new Database(file, { readonly: true });
    return {
      all(sql) {
        return db.query(sql).all();
      },
      close() {
        db.close();
      },
    };
  }
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(file, { readOnly: true });
  return {
    all(sql) {
      return db.prepare(sql).all();
    },
    close() {
      db.close();
    },
  };
}

function blob(v) {
  if (v == null) return null;
  return Buffer.isBuffer(v) ? v : Buffer.from(v);
}

// 与 calls_agy.go 的 agyStepsOf 对齐：步骤下标 → 模型，以及耗时。
// 读不出库就返回空映射，调用方不要报一条没有模型的行。
export async function readStepModels(file) {
  const models = new Map();
  const times = new Map();
  let db;
  try {
    db = await openReadonly(file);
  } catch {
    return { models, times };
  }
  try {
    const gens = new Map();
    let metaRows = [];
    try {
      metaRows = db.all("SELECT idx, data FROM gen_metadata WHERE data IS NOT NULL");
    } catch {
      metaRows = [];
    }
    for (const row of metaRows) {
      const data = blob(row.data);
      if (!data) continue;
      const m = agAppModel(data);
      if (!m) continue;
      const idx = Number(row.idx);
      gens.set(idx, m);
      const step = agyGenStep(data);
      if (step != null) models.set(step, m);
    }
    let stepRows = [];
    try {
      stepRows = db.all("SELECT idx, metadata FROM steps WHERE metadata IS NOT NULL");
    } catch {
      stepRows = [];
    }
    for (const row of stepRows) {
      const data = blob(row.metadata);
      if (!data) continue;
      const idx = Number(row.idx);
      const m = gens.get(stepGenerator(data));
      if (m) models.set(idx, m);
      const t = stepTimes(data);
      if (t.ms > 0) times.set(idx, t);
    }
  } finally {
    db.close();
  }
  return { models, times };
}
