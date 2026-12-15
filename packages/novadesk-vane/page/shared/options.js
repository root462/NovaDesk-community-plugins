(() => {
  // plugins/page-vane/options/index.mjs
  var windows = ["1", "6", "24", "today", "yesterday", "7d", "30d", "all"];
  var materials = ["solid", "translucent", "glass"];
  var legacyIcons = { unidentified: "generic:unknown", prism: "generic:cube", shared: "generic:shared" };
  var roles = ["client", "provider"];
  var hex = /^#[\da-f]{6}$/i;
  var stableId = /^[^\u0000-\u001f\u007f]{1,240}$/u;
  var object = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
  var choice = (value, values, fallback) => values.includes(value) ? value : fallback;
  var bool = (value, fallback) => typeof value === "boolean" ? value : fallback;
  var bounded = (value, min, max, fallback) => Number.isInteger(value) && value >= min && value <= max ? value : fallback;
  var defaultOptions = {
    schemaVersion: 1,
    theme: "system",
    window: "24",
    motion: true,
    ambient: "standard",
    motionScale: 1,
    effectBrightness: 100,
    canvasMaterial: "glass",
    controlMaterial: "glass",
    textColor: "",
    nodePadding: 0,
    showStandaloneShortcut: true,
    nodeDisplay: { limit: 4, sort: "requests", showIdle: false, pins: { client: [], provider: [] } },
    overrides: []
  };
  function validImageUrl(value) {
    if (typeof value !== "string" || value.length > 2048)
      return false;
    try {
      const url = new URL(value);
      return url.protocol === "https:" && !url.username && !url.password;
    } catch {
      return false;
    }
  }
  function normalizeOptions(input) {
    const options = object(input) ? input : {};
    const display = object(options.nodeDisplay) ? options.nodeDisplay : {};
    const limit = bounded(display.limit, 1, 6, 4);
    const pins = Object.fromEntries(roles.map((role) => {
      const list = display.pins?.[role];
      const valid = Array.isArray(list) ? list.filter((id) => typeof id === "string" && stableId.test(id)) : [];
      return [role, [...new Set(valid)].slice(0, limit)];
    }));
    const overrides = new Map;
    for (const [key, glyph] of Object.entries(object(options.icons) ? options.icons : {})) {
      const [role, ...parts] = key.split(":"), id = parts.join(":");
      if (roles.includes(role) && stableId.test(id) && Object.hasOwn(legacyIcons, glyph)) {
        overrides.set(key, { role, id, source: "library", value: legacyIcons[glyph] });
      }
    }
    for (const row of Array.isArray(options.overrides) ? options.overrides : []) {
      if (!object(row) || !roles.includes(row.role) || typeof row.id !== "string" || !stableId.test(row.id))
        continue;
      const { role, id } = row;
      const item = { role, id };
      if (row.source === "library" && typeof row.value === "string" && /^(agent|provider|generic):[\w.-]{1,140}$/.test(row.value)) {
        Object.assign(item, { source: "library", value: row.value });
      } else if (row.source === "local" && typeof row.value === "string" && /^local:[\w.-]{1,128}$/.test(row.value)) {
        Object.assign(item, { source: "local", value: row.value });
      } else if (row.source === "url" && validImageUrl(row.value)) {
        Object.assign(item, { source: "url", value: row.value });
        if (row.urlColor === null || typeof row.urlColor === "string" && hex.test(row.urlColor))
          item.urlColor = row.urlColor;
      }
      if (typeof row.color === "string" && hex.test(row.color))
        item.color = row.color;
      if (item.source || item.color)
        overrides.set(`${role}:${id}`, item);
    }
    return {
      schemaVersion: 1,
      theme: choice(options.theme, ["system", "light", "dark"], "system"),
      window: choice(options.window, windows, "24"),
      motion: bool(options.motion, true),
      ambient: choice(options.ambient, ["standard", "soft", "off"], "standard"),
      motionScale: Number.isFinite(options.motionScale) && options.motionScale > 0 ? options.motionScale : 1,
      effectBrightness: bounded(options.effectBrightness, 0, 100, 100),
      canvasMaterial: choice(options.canvasMaterial, materials, "glass"),
      controlMaterial: choice(options.controlMaterial, materials, "glass"),
      textColor: typeof options.textColor === "string" && hex.test(options.textColor) ? options.textColor : "",
      nodePadding: bounded(options.nodePadding, 0, 12, 0),
      showStandaloneShortcut: bool(options.showStandaloneShortcut, true),
      nodeDisplay: { limit, sort: choice(display.sort, ["requests", "tokens", "recent", "name"], "requests"), showIdle: bool(display.showIdle, false), pins },
      overrides: [...overrides.values()]
    };
  }
  function validateOptions(input) {
    if (!object(input) || input.schemaVersion !== 1)
      throw Error("配置格式或版本无法识别。");
    const normalized = normalizeOptions(input);
    const equal = (left, right) => {
      if (Array.isArray(left))
        return Array.isArray(right) && left.length === right.length && left.every((value, index) => equal(value, right[index]));
      if (object(left))
        return object(right) && Object.keys(left).length === Object.keys(right).length && Object.keys(left).every((key) => equal(left[key], right[key]));
      return left === right;
    };
    if (!equal(input, normalized))
      throw Error("配置字段缺失或包含无效值。");
    if (new TextEncoder().encode(JSON.stringify(normalized)).length > 60000)
      throw Error("配置超过保存大小。");
    return normalized;
  }
  function importOptions(text) {
    if (new TextEncoder().encode(text).length > 65536)
      throw Error("配置文件超过 64 KiB。");
    const value = JSON.parse(text);
    const readOld = (source) => {
      if (object(source) && source.schemaVersion === 1 && !Object.hasOwn(source, "effectBrightness")) {
        return validateOptions({ ...source, effectBrightness: 100 });
      }
      return validateOptions(source);
    };
    if (object(value) && value.plugin === "ezio-novadesk-page-vane")
      return readOld(value.options);
    if (object(value) && (value.plugin !== undefined || Object.keys(value).length === 0))
      throw Error("请选择 Vane 的配置文件。");
    if (object(value) && !Object.hasOwn(value, "schemaVersion") && Object.keys(value).some((key) => ["theme", "window", "motion", "icons"].includes(key))) {
      return normalizeOptions(value);
    }
    return readOld(value);
  }

  // plugins/page-vane/options/browser.js
  window.vaneOptions = Object.freeze({ defaultOptions, normalizeOptions, validateOptions, importOptions, validImageUrl });
})();
