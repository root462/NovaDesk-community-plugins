import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  ASSET_FILE_NAME,
  AssetInputError,
  assetDedupKey,
  createAssetStore,
  normalizeAssetAccount,
  validateCreate,
} from "../lib/asset-registry.mjs";

const tempDirs = [];

function makeTempDir(prefix = "clean-login-asset-registry-") {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length) {
    const dir = tempDirs.pop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("cn-phone normalization accepts +86, 0086, 86 prefixes and full-width separators", () => {
  const variants = [
    "13800138000",
    "138 0013 8000",
    "138-0013-8000",
    "+86 138-0013-8000",
    "+8613800138000",
    "0086 138 0013 8000",
    "86-138 0013 8000",
    "(138) 0013 8000",
    "(+86) 138 0013 8000",
    "＋86\u3000138\uFF0D0013\uFF0D8000",
    "（138）0013 8000",
  ];
  for (const input of variants) {
    expect(normalizeAssetAccount("cn-phone", input)).toBe("13800138000");
  }

  for (const invalid of [
    "86138001380",
    "+86 12800138000",
    "0086138001380001",
    "+1 415 555 2671",
    "not-a-phone",
  ]) {
    expect(() => normalizeAssetAccount("cn-phone", invalid)).toThrow(AssetInputError);
  }
});

test("apple-id supports emails, CN mobiles, and international E.164 phone numbers", () => {
  expect(normalizeAssetAccount("apple-id", "  Apple@Example.com  ")).toBe("Apple@Example.com");
  expect(normalizeAssetAccount("apple-id", "138-0013-8000")).toBe("13800138000");
  expect(normalizeAssetAccount("apple-id", "+86 138 0013 8000")).toBe("13800138000");
  expect(normalizeAssetAccount("apple-id", "+1 (415) 555-2671")).toBe("+14155552671");
  expect(normalizeAssetAccount("apple-id", "+81 90-1234-5678")).toBe("+819012345678");
  expect(normalizeAssetAccount("apple-id", "+44 20 7946 0958")).toBe("+442079460958");

  for (const invalid of [
    "missing@tld",
    "@example.com",
    "+123456",
    "+01234567",
    "+1234567890123456",
    "4155552671",
    "bad-value",
  ]) {
    expect(() => normalizeAssetAccount("apple-id", invalid)).toThrow(AssetInputError);
  }
});

test("corrupt assets.json (invalid JSON or non-object/non-array root) is quarantined and store recovers empty", async () => {
  const cases = [
    "{ this is not valid json !!!",
    "",
    "null",
    "123",
    "\"just a string\"",
    "true",
  ];
  for (const rawContent of cases) {
    const dir = makeTempDir("clean-login-assets-corrupt-");
    const file = join(dir, ASSET_FILE_NAME);
    writeFileSync(file, rawContent, "utf8");

    const store = createAssetStore({ dataDir: dir });
    expect(store.recovered()).toBeNull();
    const list = await store.list();
    expect(list).toEqual([]);

    const recovery = store.recovered();
    expect(recovery).toBeTruthy();
    expect(recovery.reason).toBe("invalid_json");
    expect(recovery.backup).toMatch(/^assets\.json\.corrupt\./);
    expect(existsSync(join(dir, recovery.backup))).toBe(true);
    expect(readFileSync(join(dir, recovery.backup), "utf8")).toBe(rawContent);

    // Store stays usable for writes after recovery.
    const created = await store.create(
      validateCreate({ type: "google-mail", account: "Recovered@Example.com", note: "ok" }),
    );
    expect(created.account).toBe("Recovered@Example.com");
    expect((await store.list()).map((item) => item.id)).toEqual([created.id]);
    expect(store.recovered()).toEqual(recovery);
  }
});

test("healthy store reports recovered() === null", async () => {
  const dir = makeTempDir();
  const store = createAssetStore({ dataDir: dir });
  await store.create({ type: "google-mail", account: "Healthy@Example.com" });
  expect(store.recovered()).toBeNull();

  const reopened = createAssetStore({ dataDir: dir });
  expect(await reopened.list()).toHaveLength(1);
  expect(reopened.recovered()).toBeNull();
});

test("case-insensitive (type, account) dedup applies on create, update, and load while preserving casing", async () => {
  const dir = makeTempDir();
  const store = createAssetStore({ dataDir: dir });

  const first = await store.create({
    type: "google-mail",
    account: "Owner@Example.com",
    note: "primary",
  });
  expect(first.account).toBe("Owner@Example.com");

  // Same type + different case -> 409 duplicate_asset
  let dupErr = null;
  try {
    await store.create({ type: "google-mail", account: "owner@example.com" });
  } catch (error) {
    dupErr = error;
  }
  expect(dupErr).toBeInstanceOf(AssetInputError);
  expect(dupErr.code).toBe("duplicate_asset");
  expect(dupErr.status).toBe(409);

  // Different type + same email -> allowed
  const second = await store.create({
    type: "apple-id",
    account: "owner@example.com",
  });
  expect(second.account).toBe("owner@example.com");

  // Updating second to google-mail collides with first -> 409 duplicate_asset
  let patchErr = null;
  try {
    await store.update(second.id, { type: "google-mail" });
  } catch (error) {
    patchErr = error;
  }
  expect(patchErr).toBeInstanceOf(AssetInputError);
  expect(patchErr.code).toBe("duplicate_asset");
  expect(patchErr.status).toBe(409);

  // Self update (changing own casing) succeeds
  const selfUpdated = await store.update(first.id, { account: "owner@example.com" });
  expect(selfUpdated.account).toBe("owner@example.com");

  // Loading file with hand-edited duplicates keeps first occurrence
  const dupDir = makeTempDir();
  writeFileSync(
    join(dupDir, ASSET_FILE_NAME),
    JSON.stringify({
      version: 1,
      assets: [
        { id: "id-1", type: "google-mail", account: "Keep@Example.com", note: "first" },
        { id: "id-2", type: "google-mail", account: "keep@example.com", note: "dup" },
        { id: "id-3", type: "cn-phone", account: "+86 138 0013 8000", note: "phone-1" },
        { id: "id-4", type: "cn-phone", account: "13800138000", note: "phone-dup" },
        { id: "id-5", type: "apple-id", account: "Keep@Example.com", note: "other-type" },
      ],
    }),
    "utf8",
  );
  const loaded = createAssetStore({ dataDir: dupDir });
  const rows = await loaded.list();
  expect(rows.map((row) => row.id).sort()).toEqual(["id-1", "id-3", "id-5"]);
  expect(rows.find((row) => row.id === "id-3")?.account).toBe("13800138000");
  expect(assetDedupKey("google-mail", "A@B.COM")).toBe("google-mail\u0000a@b.com");
});

test("atomic writes serialize concurrent mutations without leaving temp files", async () => {
  const dir = makeTempDir();
  const store = createAssetStore({ dataDir: dir });

  const created = await Promise.all(
    Array.from({ length: 10 }, (_, i) =>
      store.create({
        type: "google-mail",
        account: `user${i}@example.com`,
        note: `n${i}`,
      }),
    ),
  );
  expect(created).toHaveLength(10);
  await Promise.all(
    created.slice(0, 5).map((item, idx) => store.update(item.id, { note: `updated-${idx}` })),
  );
  await Promise.all(created.slice(5).map((item) => store.remove(item.id)));

  expect(readdirSync(dir).some((name) => name.includes(".tmp"))).toBe(false);
  const raw = JSON.parse(readFileSync(join(dir, ASSET_FILE_NAME), "utf8"));
  expect(raw.version).toBe(1);
  expect(raw.assets).toHaveLength(5);

  const reopened = createAssetStore({ dataDir: dir });
  expect(await reopened.list()).toHaveLength(5);

  if (process.platform !== "win32") {
    expect(statSync(dir).mode & 0o777).toBe(0o700);
    expect(statSync(join(dir, ASSET_FILE_NAME)).mode & 0o777).toBe(0o600);
  }
});
