import { lstat, readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { writeFileAtomic } from "./fs-atomic.mjs";
import {
  clearBackupFiles,
  importBackupFile,
  openBackupDirectory,
  previewBackupDeletion,
  previewBackupImport,
  withBackupLock,
} from "./backup-files.mjs";
import { backupMetadata, pruneBackups, updateBackupMetadata } from "./backup-metadata.mjs";
import { createCheckpoint, validateCheckpoint } from "./control-center.mjs";
import { cleanLocalRecords, previewLocalRecords } from "./local-records.mjs";
import { publicError, readJsonBody } from "./page-http.mjs";
import {
  createStateBackup,
  deleteStateBackup,
  previewStateBackup,
  restoreStateBackup,
  stateBackups,
  validateState,
} from "./state-store.mjs";
import { acquireSyncLock } from "./sync-lock.mjs";
import { sha256 } from "./utils.mjs";

const { translate, message } = globalThis.DucoroI18n;

const LOCAL_RECORD_PUBLIC_ERRORS = {
  "本地记录已变化，请重新预览后清理。": 409,
  "本地记录目录必须是普通目录。": 422,
  "管理记录正在更新，请稍后重试。": 409,
  "管理记录已损坏；原文件已保留，请恢复备份后重新读取。": 409,
  "管理记录版本未知，请恢复兼容的备份后重新读取。": 409,
};

const BACKUP_TYPES = {
  state: { directory: "state-backups", idPattern: /^[a-f0-9]{64}$/ },
  checkpoints: {
    directory: "configuration-checkpoints",
    idPattern: /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/,
  },
};
const MAX_BACKUP_BYTES = 8 * 1024 * 1024;
const IMPORT_BACKUP_LIMITS = { state: 10, checkpoints: 25 };

async function readValidatedBackup(stateDir, kind, id) {
  const type = BACKUP_TYPES[kind];
  if (!type || typeof id !== "string" || !type.idPattern.test(id)) {
    throw publicError(422, "INVALID_BACKUP", "备份标识无效");
  }
  const dir = join(stateDir, type.directory);
  const dirInfo = await lstat(dir).catch((error) => {
    if (error.code === "ENOENT") {
      throw publicError(404, "BACKUP_NOT_FOUND", "备份已不存在，请刷新备份列表。");
    }
    throw error;
  });
  if (!dirInfo.isDirectory() || dirInfo.isSymbolicLink()) {
    throw publicError(422, "INVALID_BACKUP", "备份目录必须是普通目录。");
  }
  const file = join(dir, `${id}.json`);
  const info = await lstat(file).catch((error) => {
    if (error.code === "ENOENT") {
      throw publicError(404, "BACKUP_NOT_FOUND", "备份已不存在，请刷新备份列表。");
    }
    throw error;
  });
  if (!info.isFile() || info.isSymbolicLink() || info.size > MAX_BACKUP_BYTES) {
    throw publicError(422, "INVALID_BACKUP", "备份文件格式无效。");
  }
  const content = await readFile(file, "utf8");
  try {
    const parsed = JSON.parse(content);
    if (kind === "state") {
      if (sha256(content) !== id) throw Error("checksum");
      validateState(parsed);
    } else {
      const checkpoint = validateCheckpoint(parsed);
      if (checkpoint.id !== id) throw Error("id");
    }
  } catch {
    throw publicError(422, "INVALID_BACKUP", "备份校验失败，请重新预览有效备份。");
  }
  return { dir, filename: `${id}.json`, content };
}

async function pruneImportedBackups(stateDir, kind, keepId) {
  const type = BACKUP_TYPES[kind];
  const dir = join(stateDir, type.directory);
  const names = await readdir(dir).catch((error) => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  const entries = (
    await Promise.all(
      names
        .filter((name) => name.endsWith(".json") && type.idPattern.test(name.slice(0, -5)))
        .map(async (name) => {
          const id = name.slice(0, -5);
          const info = await stat(join(dir, name)).catch((error) => {
            if (error.code === "ENOENT") return null;
            throw error;
          });
          return info ? { id, time: info.mtimeMs } : null;
        }),
    )
  ).filter(Boolean);
  entries.sort((a, b) => {
    if (a.id === keepId) return -1;
    if (b.id === keepId) return 1;
    return b.time - a.time;
  });
  await pruneBackups(
    dir,
    entries.map((item) => item.id),
    IMPORT_BACKUP_LIMITS[kind],
  );
}

export async function withBackupAction(stateDir, reply, work) {
  try {
    return await withBackupLock(stateDir, work);
  } catch (error) {
    if (error.backupStatus) {
      reply(error.backupStatus, { error: error.message });
      return undefined;
    }
    throw error;
  }
}

export function createBackupRoutes({ options, stateDir, setLastVerification = () => {} }) {
  const recentExistingStateCreate = new Map();
  return async ({ req, path, language, reply }) => {
    if (
      (req.method === "GET" && path === "api/local-records") ||
      (req.method === "POST" && path === "api/local-records/clean")
    ) {
      const value = req.method === "POST" ? await readJsonBody(req, 4096) : null;
      const release = await acquireSyncLock(stateDir);
      if (!release) {
        reply(409, { error: "正在同步，请完成后再清理本地记录。" });
        return true;
      }
      let result;
      let failure;
      try {
        result =
          req.method === "GET"
            ? await previewLocalRecords(stateDir)
            : await cleanLocalRecords(stateDir, value.token);
      } catch (error) {
        failure = error;
      } finally {
        await release();
      }
      if (failure) {
        // Only authored public messages may cross the page API boundary.
        if (Object.hasOwn(LOCAL_RECORD_PUBLIC_ERRORS, failure.message)) {
          reply(LOCAL_RECORD_PUBLIC_ERRORS[failure.message], { error: failure.message });
          return true;
        }
        throw failure;
      }
      if (result.groups) {
        result = {
          ...result,
          groups: result.groups.map((key) => translate(key, language)),
          groupMessages: result.groups.map((key) => message(key)),
        };
      }
      reply(200, result);
      return true;
    }

    const backupAction =
      /^api\/backup-files\/(state|checkpoints)\/(import-preview|import|clear-preview|clear|open-directory|create|metadata|export)$/.exec(
        path,
      );
    if (backupAction && req.method === "POST") {
      const [, kind, action] = backupAction;
      const maxBytes = ["import", "import-preview"].includes(action)
        ? 16 * 1024 * 1024
        : 64 * 1024;
      const value = await readJsonBody(req, maxBytes);
      if (action === "open-directory") {
        try {
          reply(200, await openBackupDirectory(stateDir, kind));
        } catch (error) {
          if (error.backupStatus) {
            reply(error.backupStatus, { error: error.message });
            return true;
          }
          throw error;
        }
        return true;
      }
      if (action === "import-preview") {
        try {
          reply(200, previewBackupImport(kind, value.content));
        } catch (error) {
          if (error.backupStatus) {
            reply(error.backupStatus, { error: error.message });
            return true;
          }
          throw error;
        }
        return true;
      }
      if (action === "export") {
        const { filename, content } = await readValidatedBackup(stateDir, kind, value.id);
        reply(200, { filename, content });
        return true;
      }
      if (action === "clear-preview") {
        try {
          reply(200, await previewBackupDeletion(stateDir, kind));
        } catch (error) {
          if (error.backupStatus) {
            reply(error.backupStatus, { error: error.message });
            return true;
          }
          throw error;
        }
        return true;
      }
      const result = await withBackupAction(stateDir, reply, async () => {
        if (action === "metadata") {
          const { dir } = await readValidatedBackup(stateDir, kind, value.id);
          const existing = await backupMetadata(dir, value.id);
          const createdAt = recentExistingStateCreate.get(value.id);
          if (createdAt !== undefined) recentExistingStateCreate.delete(value.id);
          const preserveFromCreate =
            kind === "state" &&
            createdAt !== undefined &&
            Date.now() - createdAt < 5000 &&
            value.note === "" &&
            value.retained === false;
          const merged = {
            name: value.name ?? existing.name,
            note: preserveFromCreate || value.note === undefined ? existing.note : value.note,
            retained:
              preserveFromCreate || value.retained === undefined
                ? existing.retained
                : value.retained,
          };
          return updateBackupMetadata(dir, value.id, merged);
        }
        if (action === "create") {
          if (kind === "state") {
            const stateFile = join(stateDir, "state.json");
            const existingNames = new Set(
              await readdir(join(stateDir, "state-backups")).catch(() => []),
            );
            const created = await createStateBackup(stateFile);
            if (existingNames.has(`${created.id}.json`)) {
              recentExistingStateCreate.set(created.id, Date.now());
            }
            return created;
          }
          return createCheckpoint(stateDir, options, options, true);
        }
        if (action === "import") {
          const imported = await importBackupFile(stateDir, kind, value.content, value.token);
          await pruneImportedBackups(stateDir, kind, imported.id);
          return imported;
        }
        return clearBackupFiles(stateDir, kind, value.token);
      });
      if (result !== undefined) reply(200, result);
      return true;
    }

    if (path === "api/state-backups" && req.method === "GET") {
      reply(200, { backups: await stateBackups(join(stateDir, "state.json")) });
      return true;
    }

    if (
      ["api/state-backups/preview", "api/state-backups/restore", "api/state-backups/delete"].includes(
        path,
      ) &&
      req.method === "POST"
    ) {
      const { id, checksum } = await readJsonBody(req, 4096);
      if (typeof id !== "string" || !/^[a-f0-9]{64}$/.test(id)) {
        reply(422, { error: "备份标识无效", errorCode: "INVALID_BACKUP" });
        return true;
      }
      const file = join(stateDir, "state.json");
      if (path.endsWith("preview")) {
        const { state: _state, ...preview } = await previewStateBackup(file, id);
        reply(200, preview);
        return true;
      }
      if (typeof checksum !== "string") {
        reply(422, { error: "备份标识无效，请刷新列表后重试。", errorCode: "INVALID_BACKUP" });
        return true;
      }
      // Share the writer lock with normal synchronization.
      const release = await acquireSyncLock(stateDir);
      if (!release) {
        reply(409, { error: "正在同步，请完成后再操作备份。" });
        return true;
      }
      let responseBody;
      try {
        if (path.endsWith("delete")) {
          responseBody = await deleteStateBackup(file, id, checksum);
        } else {
          await restoreStateBackup(file, id, checksum, {
            beforeRestore: () =>
              writeFileAtomic(
                join(stateDir, "restore-review.json"),
                JSON.stringify({ pending: true, at: new Date().toISOString() }),
                { mode: 0o600 },
              ),
          });
          setLastVerification(null);
          responseBody = { restored: true };
        }
      } finally {
        await release();
      }
      reply(200, responseBody);
      return true;
    }

    return false;
  };
}
