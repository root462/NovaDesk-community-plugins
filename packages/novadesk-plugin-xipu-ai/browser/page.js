(function createPageWorker(transport) {
  const API = "https://xipuai.xjtlu.edu.cn/jmapi";
  const hosts = ["xipuai.xjtlu.edu.cn", "xipuai-xjtlu-edu-cn-s.xjtlu.edu.cn"];
  const controllers = new Map();
  const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);
  const FILE_TYPES = { pdf: "application/pdf", txt: "text/plain", md: "text/markdown", markdown: "text/markdown", csv: "text/csv" };
  const ERROR_CODES = new Set(["unsupported_image_model", "unsupported_file_frontend", "attachment_limit_exceeded", "attachment_upload_failed", "debug_web_session_unavailable",
    "school_auth_required", "school_rate_limited", "school_http_error", "school_rejected", "school_invalid_response", "school_network_error",
    "school_stream_incomplete", "school_stream_error", "school_session_not_found", "school_session_ambiguous", "school_session_unsafe", "school_session_update_failed", "school_model_unavailable"]);
  const OPERATION_STAGES = { "Load model catalog": "model_catalog", "Read school session": "session_read", "Create school session": "session_create",
    "Configure school session": "session_configure", "Update school session": "session_update", "Upload attachment": "attachment_upload", "Generate response": "generation" };
  const ERROR_STAGES = new Set(["authentication", ...Object.values(OPERATION_STAGES), "stream"]);

  function errorFields(error = {}) {
    if (!ERROR_CODES.has(error?.code)) return {};
    return { code: error.code,
      ...(ERROR_STAGES.has(error.stage) ? { stage: error.stage } : {}),
      ...(Number.isInteger(error.http_status) && error.http_status >= 100 && error.http_status <= 599 ? { http_status: error.http_status } : {}),
      ...(Number.isSafeInteger(error.school_code) ? { school_code: error.school_code } : {}),
      ...(error.code === "attachment_upload_failed" && Number.isInteger(error.attachment_index) && error.attachment_index >= 0 && error.attachment_index < 10 ? { attachment_index: error.attachment_index } : {}) };
  }

  function diagnosticError(message, code, stage, httpStatus) {
    return Object.assign(new Error(message), { code, stage, ...(httpStatus !== undefined ? { http_status: httpStatus } : {}) });
  }

  function modernChat() { return /^\/chat\/?$/.test(location.pathname); }

  function validateAttachmentCount(items, limit) {
    if (!Array.isArray(items)) throw new Error("Invalid attachment list.");
    if (items.length > limit) throw Object.assign(new Error(`This school frontend supports at most ${limit} attachment${limit === 1 ? "" : "s"} per request. No attachment was uploaded.`), { code: "attachment_limit_exceeded" });
  }

  function validateImages(images = []) {
    validateAttachmentCount(images, 10);
    let total = 0;
    for (const image of images) {
      const data = image?.data;
      if (!IMAGE_TYPES.has(image?.mime) || typeof image?.name !== "string" || !image.name || image.name.length > 255
        || typeof data !== "string" || !data || data.length > Math.ceil(10 * 1024 * 1024 / 3) * 4
        || data.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(data)) {
        throw new Error("Invalid image data. Use PNG, JPEG, WebP or GIF images up to 10 MiB each.");
      }
      const padding = data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0;
      if (btoa(atob(data.slice(-4))) !== data.slice(-4)) throw new Error("Invalid image encoding.");
      const size = data.length / 4 * 3 - padding;
      total += size;
      if (!size || size > 10 * 1024 * 1024 || total > 16 * 1024 * 1024) throw new Error("Images exceeded the request size limit.");
      const start = atob(data.slice(0, 16));
      const valid = image.mime === "image/png" ? start.startsWith("\x89PNG\r\n\x1a\n")
        : image.mime === "image/jpeg" ? start.startsWith("\xff\xd8\xff")
          : image.mime === "image/gif" ? /^GIF8[79]a/.test(start)
            : start.startsWith("RIFF") && start.slice(8, 12) === "WEBP";
      if (!valid) throw new Error("The image content did not match its declared type.");
    }
    return images;
  }

  function validateAttachments(payload) {
    if (payload.attachments === undefined) return validateImages(payload.images).map(image => ({ ...image, kind: "image" }));
    if (payload.images !== undefined) throw new Error("Use attachments or images, not both.");
    const attachments = payload.attachments;
    validateAttachmentCount(attachments, 10);
    if (attachments.some(item => !item || !["image", "file"].includes(item.kind))) throw new Error("Invalid attachment kind.");
    validateImages(attachments.filter(item => item.kind === "image"));
    let total = 0;
    for (const item of attachments) {
      const { name, mime, data } = item;
      if (item.kind === "file") {
        const extension = typeof name === "string" ? /\.([^.]+)$/.exec(name)?.[1].toLowerCase() : "";
        if (typeof name !== "string" || name.length > 128 || !/^[A-Za-z0-9][A-Za-z0-9._ -]*$/.test(name)
          || /[. ]$/.test(name) || !Object.hasOwn(FILE_TYPES, extension) || FILE_TYPES[extension] !== mime
          || typeof data !== "string" || !data || data.length > Math.ceil(10 * 1024 * 1024 / 3) * 4
          || data.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(data)) {
          throw new Error("Invalid file data. Use PDF, TXT, Markdown or CSV files up to 10 MiB each with a matching filename and type.");
        }
        if (btoa(atob(data.slice(-4))) !== data.slice(-4)) throw new Error("Invalid file encoding.");
        const raw = atob(data);
        if (mime === "application/pdf") {
          if (!/^%PDF-[12]\.[0-9]/.test(raw) || !raw.slice(-1024).includes("%%EOF")) throw new Error("Invalid PDF signature.");
        } else {
          let text;
          try { text = new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(raw, character => character.charCodeAt(0))); }
          catch { throw new Error("Text files must use valid UTF-8."); }
          if (/[\x00-\x08\x0b\x0e-\x1f\x7f]/.test(text)) throw new Error("Text files must not contain binary control characters.");
        }
      }
      const size = data.length / 4 * 3 - (data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0);
      total += size;
      if (!size || size > 10 * 1024 * 1024 || total > 16 * 1024 * 1024) throw new Error("Attachments exceeded the request size limit.");
    }
    return attachments;
  }

  function emit(job, message, signal) {
    if (signal && (signal.aborted || controllers.get(job)?.signal !== signal)) return;
    transport.emit({ source: "xipu-bridge", type: "evt", job, ...message });
  }

  function readToken(modern) {
    // The frontends use different persistence formats; read their hydrated stores.
    const stores = document.querySelector("#app")?.__vue_app__?.config?.globalProperties?.$pinia?.state?.value;
    const user = modern ? stores?.[btoa("__XP_JM_USER__")]?.data : stores?.user;
    if (typeof user?.token === "string" && user.token.trim()) return user.token;
    if (modern) return "";
    try {
      const stored = JSON.parse(localStorage.getItem(btoa("__XP_JM_USER__")) || "null");
      const token = stored?.token || stored?.state?.token;
      return typeof token === "string" && token.trim() ? token : "";
    } catch { return ""; }
  }

  function schoolError(body, fallback, operation = "", errorCode = "school_rejected", httpStatus) {
    const message = [body?.msg, body?.message].find(value => typeof value === "string" && value.trim());
    const code = body?.code;
    const numericCode = Number.isSafeInteger(code)
      || (typeof code === "string" && /^-?\d{1,16}$/.test(code) && Number.isSafeInteger(Number(code)));
    const detail = message || `${fallback}${numericCode ? ` (school code ${code})` : ""}`;
    const prefix = operation && operation !== "Upload attachment" ? `${operation}: ` : "";
    const error = diagnosticError(`${prefix}${detail}`, errorCode, OPERATION_STAGES[operation], httpStatus);
    if (numericCode) error.school_code = Number(code);
    return error;
  }

  function check(body, operation = "", httpStatus) {
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      throw schoolError(null, "The school API returned an invalid response object.", operation, "school_invalid_response", httpStatus);
    }
    if (authFailure(body, httpStatus)) {
      throw diagnosticError("School sign-in expired. Sign in to XIPU AI again.", "school_auth_required", "authentication", httpStatus);
    }
    if (body?.code !== undefined && body.code !== 0 && body.code !== "0") {
      throw schoolError(body, "The school API rejected the request", operation, "school_rejected", httpStatus);
    }
    if (body?.data?.errorjson) {
      throw schoolError(null, "The school reported a generation failure", operation, "school_rejected", httpStatus);
    }
    return body;
  }

  function redirectKind(response) {
    const redirect = [301, 302, 303, 307, 308].includes(response.status);
    if (!redirect && !response.redirected && response.type !== "opaqueredirect") return;
    const destination = redirect ? response.headers?.get("location") : response.redirected && response.url;
    if (destination) {
      try {
        if (isSignInURL(new URL(destination, response.url || "https://xipuai.xjtlu.edu.cn"))) return "login";
      } catch { /* An unreadable redirect cannot establish that the login expired. */ }
    }
    return "unknown";
  }

  function authFailure(body, status) {
    if ([401, "401", "TOKEN_EXPIRED", "INVALID_TOKEN", "UNAUTHENTICATED"].includes(body?.code)) return true;
    if (status < 400 && (body?.code == null || [0, "0"].includes(body.code))) return false;
    const expired = /^(?:(?:invalid|expired|revoked) (?:access )?token|(?:session|(?:access )?token|login) (?:has |is )?(?:expired|invalid|revoked)|(?:登录(?:状态)?|令牌|token)(?:已经|已)?(?:失效|过期|无效)|未登录|请(?:先|重新)登录)(?:[\s,，。.!！]|$)/i;
    return [body?.msg, body?.message].some(value => typeof value === "string" && expired.test(value.trim()));
  }

  function isSignInURL(url) {
    if (url.protocol !== "https:" || url.username || url.password || url.port) return false;
    if (["uim.xjtlu.edu.cn", "sso.xjtlu.edu.cn"].includes(url.hostname)) return true;
    if (!url.hostname.endsWith(".xjtlu.edu.cn")) return false;
    return /^\/por\/login(?:_psw)?\.csp$/i.test(url.pathname)
      || (/^\/portal(?:\/index\.html|\/)?$/i.test(url.pathname) && /^#!?\/login(?:[/?]|$)/i.test(url.hash))
      || (hosts.includes(url.hostname) && (/^\/(?:v3\/)?(?:login|logout)\/?$/i.test(url.pathname) || /^#!?\/login(?:[/?]|$)/i.test(url.hash)));
  }

  async function asJSON(response, operation = "") {
    const redirect = redirectKind(response);
    if (response.status === 401 || redirect === "login") {
      throw diagnosticError("School sign-in expired. Sign in to XIPU AI again.", "school_auth_required", "authentication", response.status);
    }
    if (redirect) {
      throw diagnosticError("The school redirected the request to an unverified destination.", "school_http_error", OPERATION_STAGES[operation]);
    }
    if (response.headers.get("content-type")?.toLowerCase().includes("text/html")) {
      const html = (await response.text()).slice(0, 65536);
      const passwordForm = /<input\b[^>]*\btype\s*=\s*["']?password\b/i.test(html);
      if (passwordForm && /统一身份认证|XJTLU\s+(?:Single Sign.On|Unified Identity)|https:\/\/(?:uim|sso)\.xjtlu\.edu\.cn\//i.test(html)) {
        throw diagnosticError("School sign-in expired. Sign in to XIPU in NovaDesk again.", "school_auth_required", "authentication", response.status);
      }
      throw diagnosticError("The school returned HTML in place of API data. Check the school sign-in if this persists.", "school_invalid_response", OPERATION_STAGES[operation], response.status);
    }
    const httpCode = response.status === 429 ? "school_rate_limited" : "school_http_error";
    if ([502, 503, 504].includes(response.status)) {
      throw schoolError(null, `The school service is temporarily unavailable (HTTP ${response.status}).`, operation, httpCode, response.status);
    }
    let body;
    try { body = await response.json(); }
    catch (error) {
      if (error?.name === "AbortError") throw error;
      const invalid = error?.name === "SyntaxError";
      const message = invalid ? `The school API returned invalid JSON (HTTP ${response.status}). Check the logged-in tab.`
        : `The school response body could not be read (HTTP ${response.status}).`;
      throw schoolError(null, message, operation, response.ok ? (invalid ? "school_invalid_response" : "school_network_error") : httpCode, response.status);
    }
    if (!response.ok && !authFailure(body, response.status)) throw schoolError(body, `HTTP ${response.status}`, operation, httpCode, response.status);
    return check(body, operation, response.status);
  }

  async function schoolFetch(url, options, operation) {
    try { return await window.fetch(url, options); }
    catch (error) {
      if (options.signal?.aborted || error?.name === "AbortError") throw error;
      throw schoolError(null, "The school network request failed.", operation, "school_network_error");
    }
  }

  async function loadCatalog(options, lang, modern, retry = false) {
    const path = modern ? "/api/v2/chat/configV3" : "/api/chat/config";
    const url = API + path + "?lang=" + encodeURIComponent(lang);
    let response = await schoolFetch(url, options, "Load model catalog");
    if (retry && !redirectKind(response) && [502, 503, 504].includes(response.status)) {
      options.signal.throwIfAborted();
      response = await schoolFetch(url, options, "Load model catalog");
    }
    const body = await asJSON(response, "Load model catalog");
    const models = modern ? body?.data?.model?.chat?.list : body?.data?.models;
    if (![0, "0"].includes(body.code) || !Array.isArray(models)) throw diagnosticError("The school API returned an invalid model list.", "school_invalid_response", "model_catalog");
    const first = (...values) => values.find(value => typeof value === "string" && value.trim());
    const rows = [], seen = new Set();
    for (const item of models) {
      const value = typeof item === "string" ? first(item) : first(item?.value, item?.model, item?.id, item?.name);
      if (!value) continue;
      if (seen.has(value)) throw diagnosticError("The school model list contains a duplicate ID.", "school_invalid_response", "model_catalog", response.status);
      seen.add(value);
      const row = { value, label: first(item?.label, item?.alias, item?.name, value) };
      if (item?.multimodal === true || item?.multimodal === 1) row.multimodal = true;
      rows.push(row);
    }
    return { code: body.code, data: { models: rows } };
  }

  function validSessionID(id) {
    return typeof id === "string" ? !!id.trim() && id === id.trim()
      : Number.isSafeInteger(id) && id > 0;
  }

  function sameSessionID(left, right) {
    return validSessionID(left) && validSessionID(right) && String(left) === String(right);
  }

  async function pump(job, response, signal) {
    signal.throwIfAborted();
    if (redirectKind(response) || !response.ok || !(response.headers.get("content-type") || "").includes("text/event-stream")) {
      emit(job, { kind: "event", event: await asJSON(response, "Generate response") }, signal);
      return;
    }
    if (!response.body) throw diagnosticError(`HTTP ${response.status}`, "school_invalid_response", "stream", response.status);
    const reader = response.body.getReader();
    const cancelReader = () => { reader.cancel().catch(() => {}); };
    signal.addEventListener("abort", cancelReader, { once: true });
    const decoder = new TextDecoder("utf-8", { fatal: true });
    let buffer = "", data = [], size = 0, finished = false, namedError = false;

    function line(value) {
      if (value === "") {
        const frame = data.join("\n");
        data = []; size = 0;
        if (!frame && !namedError) return;
        if (frame === "[DONE]" && !namedError) { finished = true; return; }
        let event;
        try { event = JSON.parse(frame); }
        catch { throw diagnosticError("The school API returned an invalid SSE event.", "school_stream_error", "stream", response.status); }
        check(event, "Generate response", response.status);
        if (namedError) throw diagnosticError("The school reported a stream error.", "school_stream_error", "stream", response.status);
        emit(job, { kind: "event", event }, signal);
      } else if (value === "event" || value.startsWith("event:")) {
        namedError = value.slice(6).replace(/^ /, "") === "error";
      } else if (value === "data" || value.startsWith("data:")) {
        const part = value === "data" ? "" : value.slice(5).replace(/^ /, "");
        size += part.length + 1;
        if (size > 1024 * 1024) throw diagnosticError("The school API event exceeded the size limit.", "school_stream_error", "stream", response.status);
        data.push(part);
      }
    }

    function consume(eof = false) {
      while (!finished) {
        const end = buffer.search(/[\r\n]/);
        if (end < 0 || (!eof && end === buffer.length - 1 && buffer[end] === "\r")) break;
        const value = buffer.slice(0, end);
        const width = buffer[end] === "\r" && buffer[end + 1] === "\n" ? 2 : 1;
        buffer = buffer.slice(end + width);
        line(value);
      }
      if (buffer.length > 1024 * 1024) throw diagnosticError("The school API event exceeded the size limit.", "school_stream_error", "stream", response.status);
      if (eof && !finished) {
        // The school frontends finish on clean EOF; [DONE] is optional.
        if (buffer) line(buffer);
        if (namedError || (data.length && data.join("\n") !== "[DONE]")) throw diagnosticError("The school stream ended with an incomplete SSE event; the response may be incomplete.", "school_stream_incomplete", "stream", response.status);
        finished = true;
      }
    }

    try {
      while (!finished) {
        signal.throwIfAborted();
        let chunk;
        try { chunk = await reader.read(); }
        catch (error) {
          if (signal.aborted || error?.name === "AbortError") throw error;
          throw diagnosticError("The school response stream could not be read; the response may be incomplete.", "school_stream_error", "stream", response.status);
        }
        const { value, done } = chunk;
        signal.throwIfAborted();
        try { buffer += done ? decoder.decode() : decoder.decode(value, { stream: true }); }
        catch { throw diagnosticError("The school stream contained invalid UTF-8.", "school_stream_error", "stream", response.status); }
        consume(done);
        if (done) break;
      }
    } finally {
      signal.removeEventListener("abort", cancelReader);
      // Cancelling a cloned stream can wait for the webpage reader until the send unwinds.
      cancelReader();
      reader.releaseLock();
    }
  }

  async function run(job, op, payload) {
    if (location.protocol !== "https:" || !hosts.includes(location.host) || !/^\/(?:v3\/)?chat\/?$/.test(location.pathname)) {
      throw diagnosticError("Open a signed-in XIPU AI chat page.", "school_auth_required", "authentication");
    }
    const modern = modernChat();
    const attachments = op === "chat" ? validateAttachments(payload) : [];
    const debugChat = op === "chat" && payload.debug_web_session === true;
    const web = debugChat && !modern && transport.legacyWeb?.({ sameSessionID, verifyPage, pump, API });
    if (debugChat && !web) {
      throw diagnosticError(modern ? "Webpage send requires the legacy /v3/chat frontend." : "Webpage send is disabled in this browser session.",
        "debug_web_session_unavailable", "generation");
    }
    if (!modern && attachments.some(item => item.kind === "file")) {
      throw diagnosticError("File input requires the /chat frontend. No file was uploaded.", "unsupported_file_frontend", "attachment_upload");
    }
    if (!modern) validateAttachmentCount(attachments, 1);
    const token = readToken(modern);
    if (!token || /^#!?\/login(?:[/?]|$)/i.test(location.hash || "")) {
      throw diagnosticError("Sign in to XIPU AI first.", "school_auth_required", "authentication");
    }
    const lang = localStorage.getItem(btoa("__XP_JM_LANG__")) || "zh";
    const options = { credentials: "include", cache: "no-store", redirect: "manual", signal: controllers.get(job).signal, headers: { "Jm-Token": token } };
    if (modern) Object.assign(options.headers, { "x-lang": lang, "x-platform": "web" });
    const host = location.host, path = modern ? "/chat" : "/v3/chat";
    function verifyPage() {
      options.signal.throwIfAborted();
      if (location.protocol !== "https:" || location.host !== host || ![path, path + "/"].includes(location.pathname)
        || /^#!?\/login(?:[/?]|$)/i.test(location.hash || "") || readToken(modern) !== token) {
        throw diagnosticError("The signed-in XIPU AI page changed.", "school_auth_required", "authentication");
      }
    }
    if (op === "models") {
      const result = await loadCatalog(options, lang, modern, true);
      verifyPage();
      emit(job, { kind: "result", result }, options.signal);
      return;
    }
    if (!modern && (typeof payload.session_name !== "string" || !payload.session_name.trim())) {
      throw diagnosticError("Configure a dedicated school session before sending chat requests.", "school_session_not_found", "session_read");
    }
    if (typeof payload.model !== "string" || !payload.model || payload.model !== payload.model.trim()
      || payload.model.length > 200 || /[\u0000-\u001f\u007f]/.test(payload.model)) {
      throw diagnosticError("Specify a valid school model.", "school_model_unavailable", "model_catalog");
    }
    let model;
    async function requestedModel() {
      if (!model) {
        verifyPage();
        const catalog = await loadCatalog(options, lang, modern);
        model = catalog.data.models.find(item => item.value === payload.model);
        if (!model) throw diagnosticError("The requested model is not available in the school model list.", "school_model_unavailable", "model_catalog");
      }
      return model;
    }
    async function readSessions() {
      verifyPage();
      const response = await schoolFetch(API + "/api/chat/session?lang=" + encodeURIComponent(lang), options, "Read school session");
      const body = await asJSON(response, "Read school session");
      verifyPage();
      if (![0, "0"].includes(body.code) || !Array.isArray(body.data) || body.data.some(item => !validSessionID(item?.id) || typeof item?.name !== "string")) {
        throw diagnosticError("The school API returned an invalid session list.", "school_invalid_response", "session_read", response.status);
      }
      const matches = body.data.filter(item => item.name === name);
      const session = matches[0];
      if (matches.length > 1 || (session && body.data.filter(item => sameSessionID(item.id, session.id)).length !== 1)) {
        throw diagnosticError("The dedicated conversation name or ID is ambiguous.", "school_session_ambiguous", "session_read");
      }
      return { session, sessions: body.data, status: response.status, code: body.code };
    }
    async function saveSession(body, operation) {
      verifyPage();
      const pending = { model: body.model };
      if (owner) owner.pending = pending;
      const response = await schoolFetch(API + "/api/chat/saveSession", {
        ...options, method: "POST", headers: { ...options.headers, "Content-Type": "application/json" },
        body: JSON.stringify({ ...body, lang })
      }, operation);
      let saved;
      try { saved = await asJSON(response, operation); }
      catch (error) {
        const refused = [400, 401, 403, 405, 413, 415, 422, 429].includes(response.status)
          || (response.ok && error.code === "school_rejected" && error.school_code === 429);
        if (owner?.pending === pending && refused && !redirectKind(response)) delete owner.pending;
        throw error;
      }
      verifyPage();
      if (saved.code !== 0 && saved.code !== "0") {
        throw diagnosticError("The school API did not confirm the session change.", "school_invalid_response", OPERATION_STAGES[operation]);
      }
      return saved.data;
    }
    const unsafeLegacySettings = session => !modern && (session.prompt !== "" || session.contextCount !== 0);
    const hasImages = attachments.some(item => item.kind === "image");
    if (modern || hasImages) {
      const model = await requestedModel();
      verifyPage();
      if (hasImages && !model.multimodal) {
        throw diagnosticError("The requested school model does not advertise image support. No image was uploaded.", "unsupported_image_model", "model_catalog");
      }
    }
    // Both native workers pin the signed-in document but instantiate this factory for each job.
    const ownerKey = Symbol.for("xipu.novadesk.legacySession");
    const owner = modern ? null : (document[ownerKey] ??= { name: "XIPU AI (NovaDesk v3) " + crypto.randomUUID() });
    const name = owner?.name ?? "XIPU AI (NovaDesk) " + crypto.randomUUID();
    let selected = await readSessions();
    if (owner?.id !== undefined && !sameSessionID(selected.session?.id, owner.id)) {
      throw diagnosticError("The dedicated conversation is missing or its identity changed.", "school_session_unsafe", "session_read");
    }
    if (owner?.pending) {
      if (owner.id === undefined || selected.session.model !== owner.pending.model || unsafeLegacySettings(selected.session)) {
        throw diagnosticError("An earlier conversation change is unconfirmed. Sign in again to start a new conversation.", "school_session_unsafe", "session_read");
      }
      delete owner.pending;
    }
    let webTarget;
    if (web) {
      if (owner.id === undefined) {
        owner.previousIDs ??= new Set(selected.sessions.map(item => String(item.id)));
        if (!selected.session || owner.previousIDs.has(String(selected.session.id))) {
          throw diagnosticError(`In the legacy webpage, create a new conversation, send one message, then rename it to "${name}". Select the requested model, set Context Count to 0 and clear the system prompt before retrying.`, "debug_web_session_unavailable", "generation");
        }
      }
      webTarget = web.target(selected.session, name, payload.model);
      owner.id = selected.session.id;
      delete owner.previousIDs;
    } else if (owner && owner.id === undefined && !selected.session) {
      await requestedModel();
      selected = await readSessions();
    }
    if (selected.session && owner?.id === undefined) {
      throw diagnosticError("The new conversation name is already in use.", "school_session_ambiguous", "session_read");
    }
    let createdID;
    if (!selected.session) {
      const created = await saveSession(modern ? { name, model: payload.model } : { name }, "Create school session");
      if (!validSessionID(created?.id) || (Object.hasOwn(created, "name") && created.name !== name)
        || selected.sessions.some(item => sameSessionID(item.id, created.id))) {
        throw diagnosticError("The school did not confirm a new conversation identity.", "school_invalid_response", "session_create");
      }
      createdID = created.id;
      if (owner) {
        owner.id = createdID;
        owner.needsSetup = true;
        delete owner.pending;
      }
      selected = await readSessions();
      if (!selected.session) {
        // The school can take a moment to publish a new session.
        await new Promise(resolve => setTimeout(resolve, 3000));
        selected = await readSessions();
      }
      if (!sameSessionID(selected.session?.id, createdID)) {
        throw diagnosticError("The conversation changed during setup.", "school_session_unsafe", "session_read");
      }
    }
    let session = selected.session;
    const configuring = createdID !== undefined || owner?.needsSetup;
    if (!configuring && unsafeLegacySettings(session)) {
      throw diagnosticError("Set Context Count to 0 and clear the system prompt in the dedicated school conversation.", "school_session_unsafe", "session_read");
    }
    if (unsafeLegacySettings(session) || session.model !== payload.model) {
      await requestedModel();
      const settings = modern ? { id: session.id, name, model: payload.model }
        : { ...session, model: payload.model, contextCount: 0, prompt: "" };
      await saveSession(settings, configuring ? "Configure school session" : "Update school session");
      selected = await readSessions();
      if (!sameSessionID(selected.session?.id, session.id) || selected.session.model !== payload.model || unsafeLegacySettings(selected.session)) {
        throw diagnosticError("The school did not retain the dedicated conversation settings and model.", "school_session_update_failed", configuring ? "session_configure" : "session_update");
      }
      session = selected.session;
      if (owner) delete owner.pending;
    }
    if (owner) delete owner.needsSetup;
    emit(job, { kind: "lifecycle", result: {
      path: "/api/chat/session", status: selected.status, code: selected.code,
      id: session.id, model: session.model, contextCount: session.contextCount
    }}, options.signal);
    const files = [];
    for (const [attachmentIndex, attachment] of attachments.entries()) {
      verifyPage();
      try {
        const raw = atob(attachment.data);
        const bytes = Uint8Array.from(raw, character => character.charCodeAt(0));
        const form = new FormData();
        if (!modern) form.append("accept", "image");
        form.append("file", new File([bytes], attachment.name, { type: attachment.mime }));
        form.append("lang", lang);
        // Let fetch set the multipart boundary, as the official upload helper does.
        const uploaded = await asJSON(await schoolFetch(`${API}/api/common/upload`, { ...options, method: "POST", body: form }, "Upload attachment"), "Upload attachment");
        const url = modern ? uploaded?.data?.file_url : (uploaded?.data?.url || uploaded?.data?.file_url);
        if (typeof url !== "string" || !/^https?:\/\//.test(url)) throw new Error("The school upload did not return a valid attachment URL.");
        files.push(url);
      } catch (error) {
        if (options.signal.aborted || error?.name === "AbortError" || error?.code === "school_auth_required") throw error;
        const operation = `Upload ${attachment.kind} ${attachmentIndex + 1}/${attachments.length} (${JSON.stringify(attachment.name)})`;
        throw Object.assign(new Error(`${operation}: ${error?.message || "The school upload failed."}`), {
          ...errorFields(error), code: "attachment_upload_failed", stage: "attachment_upload", attachment_index: attachmentIndex
        });
      }
    }
    if (files.length) {
      // Completions select the model through the conversation ID.
      const current = (await readSessions()).session;
      if (!sameSessionID(current?.id, session.id) || current.model !== payload.model || unsafeLegacySettings(current)) {
        throw diagnosticError("The conversation changed during attachment upload.", "school_session_unsafe", "session_read");
      }
    }
    verifyPage();
    if (web) return web.send(job, webTarget, session, name, payload, files, options.signal, lang);
    const completion = await schoolFetch(`${API}${modern ? "/api/v2/chat/response" : "/api/chat/completions"}`, {
      ...options, method: "POST", headers: { ...options.headers, "Content-Type": "application/json" },
      body: JSON.stringify({
        text: payload.text, online: payload.online ? 1 : 0,
        thinking: payload.thinking || "minimal", sessionId: session.id, responseId: null,
        ...(modern ? { intent: "chat", attachments: files, options: null } : { files, lang })
      })
    }, "Generate response");
    await pump(job, completion, options.signal);
  }

  function dispatch({ job, type, op, payload }) {
    if (typeof job !== "string" || !job || job.length > 128) return;
    if (type === "cancel") { controllers.get(job)?.abort(); return; }
    if (type !== "req" || controllers.has(job)) return;
    if (!["models", "chat"].includes(op) || controllers.size) {
      emit(job, { kind: "done", message: "Unsupported operation or another school request is active." });
      return;
    }
    const controller = new AbortController();
    let settled = false;
    function settle(message = "", error = {}) {
      if (settled) return;
      settled = true;
      controller.signal.removeEventListener("abort", cancelled);
      if (controllers.get(job) === controller) controllers.delete(job);
      emit(job, { kind: "done", ...(message ? { message } : {}),
        ...errorFields(error) });
    }
    const cancelled = () => settle("The school request was cancelled.");
    controllers.set(job, controller);
    controller.signal.addEventListener("abort", cancelled, { once: true });
    run(job, op, payload || {}).then(
      () => settle(),
      error => settle(error?.message || "The school request failed.", error)
    );
  }
  return dispatch;
})
