import { spawn } from "node:child_process"
import crypto from "node:crypto"
import fsSync from "node:fs"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import {
  DiaAbortedError,
  DiaAccessibilityError,
  DiaBridgeError,
  DiaInputNotFoundError,
  DiaNotRunningError,
  DiaPlatformError,
  DiaTimeoutError,
} from "./errors.mjs"

export const DIA_BUNDLE_ID = "company.thebrowser.dia"

export function isAccessibilityErrorText(text) {
  if (!text) return false
  return /ACCESSIBILITY_DENIED|-1719|-25211|not allowed assistive access|assistive access/i.test(
    text,
  )
}

/**
 * Swift scripts are expensive to interpret (~2s per call). We compile each script
 * once into a content-addressed binary under the temp dir and reuse it, so the
 * first call pays the compile cost and later calls are ~40ms.
 */
const SWIFT_CACHE_DIR = path.join(os.tmpdir(), "dia-bridge-ax")
const swiftCompiling = new Set()

export function swiftScriptPaths(script) {
  const hash = crypto.createHash("sha256").update(script, "utf8").digest("hex").slice(0, 16)
  return {
    bin: path.join(SWIFT_CACHE_DIR, `ax-${hash}`),
    src: path.join(SWIFT_CACHE_DIR, `ax-${hash}.swift`),
    hash,
  }
}

export function resolveSwiftLauncher(script) {
  const { bin, src, hash } = swiftScriptPaths(script)
  if (fsSync.existsSync(bin)) {
    return { cmd: bin, args: [], script }
  }
  if (!swiftCompiling.has(hash)) {
    swiftCompiling.add(hash)
    compileSwiftInBackground(script, { bin, src }).finally(() => swiftCompiling.delete(hash))
  }
  return { cmd: "/usr/bin/swift", args: ["-"], script }
}

function compileSwiftInBackground(script, { bin, src }) {
  return new Promise((resolve) => {
    const tmpBin = `${bin}.${process.pid}.tmp`
    try {
      fsSync.mkdirSync(SWIFT_CACHE_DIR, { recursive: true, mode: 0o700 })
      fsSync.writeFileSync(src, script, { mode: 0o600 })
    } catch {
      resolve(false)
      return
    }
    let child
    try {
      child = spawn("/usr/bin/swiftc", ["-O", "-o", tmpBin, src], { stdio: ["ignore", "ignore", "ignore"] })
    } catch {
      resolve(false)
      return
    }
    const timer = setTimeout(() => {
      try {
        child.kill("SIGKILL")
      } catch {
        // ignore
      }
      resolve(false)
    }, 120000)
    timer.unref?.()
    child.on("error", () => {
      clearTimeout(timer)
      resolve(false)
    })
    child.on("close", (code) => {
      clearTimeout(timer)
      if (code !== 0) {
        resolve(false)
        return
      }
      try {
        fsSync.chmodSync(tmpBin, 0o755)
        fsSync.renameSync(tmpBin, bin)
        resolve(true)
      } catch {
        try {
          fsSync.rmSync(tmpBin, { force: true })
        } catch {
          // ignore
        }
        resolve(false)
      }
    })
  })
}

export function runSwiftAx(script, { signal, timeoutMs = 15000, env = {} } = {}) {
  const launcher = resolveSwiftLauncher(script)
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DiaAbortedError(signal.reason))
      return
    }

    const child = spawn(launcher.cmd, launcher.args, {
      stdio: ["pipe", "pipe", "pipe"],
      env: { ...process.env, ...env },
    })

    let stdout = ""
    let stderr = ""
    let settled = false
    let killTimer = null

    const terminate = () => {
      if (child.killed) return
      try {
        child.kill("SIGTERM")
      } catch {
        // ignore
      }
      killTimer = setTimeout(() => {
        try {
          child.kill("SIGKILL")
        } catch {
          // ignore
        }
      }, 500)
      killTimer.unref?.()
    }

    const cleanup = () => {
      if (timer) clearTimeout(timer)
      if (killTimer) clearTimeout(killTimer)
      signal?.removeEventListener("abort", onAbort)
    }

    const onAbort = () => {
      if (settled) return
      settled = true
      cleanup()
      terminate()
      reject(new DiaAbortedError(signal.reason))
    }

    const timer =
      typeof timeoutMs === "number" && timeoutMs > 0
        ? setTimeout(() => {
            if (settled) return
            settled = true
            cleanup()
            terminate()
            reject(new DiaTimeoutError(timeoutMs, "communicating with Dia via Accessibility"))
          }, timeoutMs)
        : null

    signal?.addEventListener("abort", onAbort, { once: true })

    child.stdout.setEncoding("utf8")
    child.stderr.setEncoding("utf8")
    child.stdout.on("data", (chunk) => {
      stdout += chunk
    })
    child.stderr.on("data", (chunk) => {
      stderr += chunk
    })

    child.on("error", (err) => {
      if (settled) return
      settled = true
      cleanup()
      reject(new DiaBridgeError("SWIFT_SPAWN_FAILED", `Failed to run swift: ${err.message}`, { cause: err }))
    })

    child.on("close", (code) => {
      if (settled) return
      settled = true
      cleanup()
      resolve({ code, stdout: stdout.trim(), stderr: stderr.trim() })
    })

    child.stdin.on("error", () => {
      // Ignore EPIPE when swift exits early (e.g. missing CLT shim) so close handler can fall back to JXA.
    })
    child.stdin.end(script, "utf8")
  })
}

const SUBMIT_PROMPT_SWIFT = `
import Cocoa
import ApplicationServices
import Foundation

func jsonOut(_ obj: [String: Any]) {
    if let data = try? JSONSerialization.data(withJSONObject: obj, options: []),
       let str = String(data: data, encoding: .utf8) {
        print(str)
    } else {
        print("{\\"ok\\":false,\\"error\\":\\"JSON_ENCODE_FAILED\\"}")
    }
}

func attrStr(_ el: AXUIElement, _ key: String) -> String {
    var ref: CFTypeRef?
    if AXUIElementCopyAttributeValue(el, key as CFString, &ref) == .success, let s = ref as? String {
        return s
    }
    return ""
}

func isWritableTextArea(_ el: AXUIElement) -> Bool {
    let role = attrStr(el, kAXRoleAttribute)
    if role != "AXTextArea" && role != "AXTextField" { return false }
    var settable: DarwinBoolean = false
    if AXUIElementIsAttributeSettable(el, kAXValueAttribute as CFString, &settable) != .success || !settable.boolValue {
        return false
    }
    var enabledRef: CFTypeRef?
    if AXUIElementCopyAttributeValue(el, kAXEnabledAttribute as CFString, &enabledRef) == .success,
       let enabled = enabledRef as? Bool, !enabled {
        return false
    }
    return true
}

// Dia 1.60.x: the chat prompt lives in AXTextArea #commandBarTextField; the
// navigation-bar assistant field (#navigationBarAssistantBarTextField) is a decoy.
func isChatInputIdentifier(_ ident: String) -> Bool {
    return ident == "commandBarTextField"
}

func isDecoyIdentifier(_ ident: String) -> Bool {
    return ident == "navigationBarAssistantBarTextField"
}

func postKeyToPid(_ pid: pid_t, _ keyCode: CGKeyCode) {
    if let kd = CGEvent(keyboardEventSource: nil, virtualKey: keyCode, keyDown: true),
       let ku = CGEvent(keyboardEventSource: nil, virtualKey: keyCode, keyDown: false) {
        kd.postToPid(pid)
        usleep(50_000)
        ku.postToPid(pid)
    }
}

let env = ProcessInfo.processInfo.environment
let bundleId = env["DIA_BRIDGE_BUNDLE_ID"] ?? "company.thebrowser.dia"
guard let promptPath = env["DIA_BRIDGE_PROMPT_FILE"], !promptPath.isEmpty else {
    jsonOut(["ok": false, "error": "PROMPT_READ_FAILED", "detail": "Missing DIA_BRIDGE_PROMPT_FILE"])
    exit(0)
}

if !AXIsProcessTrusted() {
    jsonOut(["ok": false, "error": "ACCESSIBILITY_DENIED"])
    exit(0)
}

let apps = NSRunningApplication.runningApplications(withBundleIdentifier: bundleId)
guard let app = apps.first else {
    jsonOut(["ok": false, "error": "DIA_NOT_RUNNING"])
    exit(0)
}
let pid = app.processIdentifier

guard let promptText = try? String(contentsOfFile: promptPath, encoding: .utf8) else {
    jsonOut(["ok": false, "error": "PROMPT_READ_FAILED"])
    exit(0)
}

let axApp = AXUIElementCreateApplication(pid)
AXUIElementSetMessagingTimeout(axApp, 3.0)
AXUIElementSetAttributeValue(axApp, "AXManualAccessibility" as CFString, kCFBooleanTrue)

var winRef: CFTypeRef?
let winErr = AXUIElementCopyAttributeValue(axApp, kAXWindowsAttribute as CFString, &winRef)
guard winErr == .success, let wins = winRef as? [AXUIElement], !wins.isEmpty else {
    jsonOut(["ok": false, "error": "INPUT_NOT_FOUND", "detail": "Dia has no open windows"])
    exit(0)
}

var chatTextArea: AXUIElement? = nil
var fallbackTextArea: AXUIElement? = nil
var sendBtn: AXUIElement? = nil
var bubbles = 0
var inputIdentifier = ""

let maxNodes = 600
let maxDepth = 24

for win in wins {
    var winChatTextArea: AXUIElement? = nil
    var winFallbackTextArea: AXUIElement? = nil
    var winSendBtn: AXUIElement? = nil
    var winSubmitBtn: AXUIElement? = nil
    var winBubbles = 0
    var queue: [(AXUIElement, Int)] = [(win, 0)]
    var visited = 0

    while !queue.isEmpty && visited < maxNodes {
        let (el, d) = queue.removeFirst()
        visited += 1
        let role = attrStr(el, kAXRoleAttribute)
        if role == "AXWebArea" { continue }
        if role == "AXTextArea" || role == "AXTextField" {
            let ident = attrStr(el, kAXIdentifierAttribute)
            if isDecoyIdentifier(ident) { continue }
            if isWritableTextArea(el) {
                let desc = attrStr(el, kAXDescriptionAttribute)
                if isChatInputIdentifier(ident) {
                    winChatTextArea = el
                } else if desc == "text entry area" {
                    winChatTextArea = el
                } else if winFallbackTextArea == nil {
                    winFallbackTextArea = el
                }
            } else if role == "AXTextArea" {
                winBubbles += 1
            }
            continue
        }
        if role == "AXButton" {
            let label = (attrStr(el, kAXTitleAttribute) + " " + attrStr(el, kAXDescriptionAttribute) + " " + attrStr(el, kAXHelpAttribute)).lowercased()
            // Exact "Send prompt" (Dia 1.60 command bar) wins over loose matches.
            if winSubmitBtn == nil && label.contains("send prompt") {
                winSubmitBtn = el
            } else if winSendBtn == nil &&
                (label.contains("send") || label.contains("submit") || label.contains("ask") || label.contains("arrow.up") || label.contains("发送") || label.contains("提交")) {
                winSendBtn = el
            }
        }
        if d >= maxDepth { continue }
        var kidsRef: CFTypeRef?
        if AXUIElementCopyAttributeValue(el, kAXChildrenAttribute as CFString, &kidsRef) == .success,
           let kids = kidsRef as? [AXUIElement] {
            for k in kids { queue.append((k, d + 1)) }
        }
    }

    if winChatTextArea != nil || (chatTextArea == nil && fallbackTextArea == nil && winFallbackTextArea != nil) {
        let chosen = winChatTextArea ?? winFallbackTextArea
        chatTextArea = winChatTextArea
        fallbackTextArea = winFallbackTextArea
        sendBtn = winSubmitBtn ?? winSendBtn
        bubbles = winBubbles
        if let el = chosen { inputIdentifier = attrStr(el, kAXIdentifierAttribute) }
        if chatTextArea != nil { break }
    }
}

guard let ta = chatTextArea ?? fallbackTextArea else {
    jsonOut(["ok": false, "error": "INPUT_NOT_FOUND", "detail": "No writable AXTextArea found in Dia windows"])
    exit(0)
}

let isChatPanel = (chatTextArea != nil) || (sendBtn != nil)
let setErr = AXUIElementSetAttributeValue(ta, kAXValueAttribute as CFString, promptText as CFString)
usleep(50_000)
if setErr != .success || attrStr(ta, kAXValueAttribute) != promptText {
    AXUIElementSetAttributeValue(ta, kAXFocusedAttribute as CFString, kCFBooleanTrue)
    usleep(60_000)
    AXUIElementSetAttributeValue(ta, kAXValueAttribute as CFString, promptText as CFString)
    usleep(50_000)
}
AXUIElementSetAttributeValue(ta, kAXFocusedAttribute as CFString, kCFBooleanTrue)
usleep(60_000)

var submitMethod = "swift_ax_send_button"
if let btn = sendBtn {
    if AXUIElementPerformAction(btn, kAXPressAction as CFString) != .success {
        postKeyToPid(pid, 36)
        submitMethod = "swift_cg_return"
    }
} else if isChatPanel {
    postKeyToPid(pid, 36)
    submitMethod = "swift_cg_return"
} else if bubbles < 2 {
    postKeyToPid(pid, 125)
    usleep(180_000)
    postKeyToPid(pid, 36)
    submitMethod = "swift_cg_down_return"
} else {
    postKeyToPid(pid, 36)
    submitMethod = "swift_cg_return"
}

usleep(250_000)
if !attrStr(ta, kAXValueAttribute).trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
    if let btn = sendBtn, submitMethod != "swift_ax_send_button" {
        if AXUIElementPerformAction(btn, kAXPressAction as CFString) == .success {
            submitMethod += "+ax_send_button"
        }
    } else {
        postKeyToPid(pid, 36)
        submitMethod += "+cg_return"
    }
}

jsonOut([
    "ok": true,
    "method": submitMethod,
    "isChatPanel": isChatPanel,
    "inputId": inputIdentifier,
    "bubbles": bubbles,
    "pid": Int(pid),
    "length": promptText.count
])
`

export function runOsascript(script, { signal, timeoutMs = 15000, env = {} } = {}) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DiaAbortedError(signal.reason))
      return
    }

    const child = spawn("/usr/bin/osascript", ["-l", "JavaScript", "-"], {
      stdio: ["pipe", "pipe", "pipe"],
      env: { ...process.env, ...env },
    })

    let stdout = ""
    let stderr = ""
    let settled = false
    let killTimer = null

    const terminate = () => {
      if (child.killed) return
      try {
        child.kill("SIGTERM")
      } catch {
        // ignore
      }
      killTimer = setTimeout(() => {
        try {
          child.kill("SIGKILL")
        } catch {
          // ignore
        }
      }, 500)
      killTimer.unref?.()
    }

    const cleanup = () => {
      if (timer) clearTimeout(timer)
      if (killTimer) clearTimeout(killTimer)
      signal?.removeEventListener("abort", onAbort)
    }

    const onAbort = () => {
      if (settled) return
      settled = true
      cleanup()
      terminate()
      reject(new DiaAbortedError(signal.reason))
    }

    const timer =
      typeof timeoutMs === "number" && timeoutMs > 0
        ? setTimeout(() => {
            if (settled) return
            settled = true
            cleanup()
            terminate()
            reject(new DiaTimeoutError(timeoutMs, "communicating with Dia via Accessibility"))
          }, timeoutMs)
        : null

    signal?.addEventListener("abort", onAbort, { once: true })

    child.stdout.setEncoding("utf8")
    child.stderr.setEncoding("utf8")
    child.stdout.on("data", (chunk) => {
      stdout += chunk
    })
    child.stderr.on("data", (chunk) => {
      stderr += chunk
    })

    child.on("error", (err) => {
      if (settled) return
      settled = true
      cleanup()
      reject(new DiaBridgeError("OSASCRIPT_SPAWN_FAILED", `Failed to run osascript: ${err.message}`, { cause: err }))
    })

    child.on("close", (code) => {
      if (settled) return
      settled = true
      cleanup()
      resolve({ code, stdout: stdout.trim(), stderr: stderr.trim() })
    })

    child.stdin.end(script, "utf8")
  })
}

const CHECK_ENV_JXA = `
ObjC.import("Cocoa");
ObjC.import("ApplicationServices");
ObjC.import("Foundation");

function run() {
  var env = $.NSProcessInfo.processInfo.environment;
  var bundleId = ObjC.unwrap(env.objectForKey("DIA_BRIDGE_BUNDLE_ID")) || "company.thebrowser.dia";
  var apps = $.NSRunningApplication.runningApplicationsWithBundleIdentifier(bundleId);
  var running = apps && apps.count > 0;
  var trusted = Boolean($.AXIsProcessTrusted());
  return JSON.stringify({ running: running, trusted: trusted, bundleId: bundleId });
}
run();
`

const SUBMIT_PROMPT_JXA = `
ObjC.import("Cocoa");
ObjC.import("CoreGraphics");
ObjC.import("ApplicationServices");
ObjC.import("Foundation");

function unwrapStr(v) {
  if (v === null || v === undefined) return "";
  try { return String(v); } catch (e) { return ""; }
}

function getAttr(el, name) {
  try {
    return el.attributes.byName(name);
  } catch (e) {
    return null;
  }
}

function isWritableTextArea(el) {
  try {
    if (el.role() !== "AXTextArea") return false;
    var valAttr = getAttr(el, "AXValue");
    if (!valAttr || !valAttr.settable()) return false;
    try {
      if (el.enabled() === false) return false;
    } catch (e) {}
    return true;
  } catch (e) {
    return false;
  }
}

function inspectWindowTextAreas(win) {
  var chatTextArea = null;
  var fallbackTextArea = null;
  var sendBtn = null;
  var readOnlyBubbles = 0;
  var btnPattern = /(send|submit|ask|arrow\\.up|发送|提交|傳送)/i;

  // Native-only BFS skipping AXWebArea avoids traversing webpage DOMs (such as
  // Google search textareas) and cuts AX scanning from ~16s down to ~1-2s.
  var queue = [{ el: win, depth: 0 }];
  var visited = 0;
  var maxNodes = 600;
  var maxDepth = 24;

  while (queue.length > 0 && visited < maxNodes) {
    var item = queue.shift();
    visited += 1;
    var node = item.el;
    var role = "";
    try {
      role = node.role();
    } catch (e) {
      continue;
    }

    // Never descend into webpage content (AXWebArea) so we never mistake a
    // webpage's <textarea> for Dia's native AI chat input.
    if (role === "AXWebArea") {
      continue;
    }

    if (role === "AXTextArea") {
      if (isWritableTextArea(node)) {
        var desc = "";
        try { desc = unwrapStr(node.description ? node.description() : ""); } catch (e) {}
        if (desc === "text entry area") {
          chatTextArea = node;
          // Active chat panel input found at shallow depth; stop scanning immediately
          // instead of traversing dozens of read-only history bubbles.
          break;
        }
        fallbackTextArea = node;
      } else {
        readOnlyBubbles += 1;
      }
      continue;
    }

    if (!sendBtn && role === "AXButton") {
      try {
        if (node.enabled() !== false) {
          var label = [
            unwrapStr(node.title ? node.title() : ""),
            unwrapStr(node.description ? node.description() : ""),
            unwrapStr(node.help ? node.help() : ""),
          ].join(" ");
          if (btnPattern.test(label)) {
            sendBtn = node;
          }
        }
      } catch (e) {}
    }

    if (item.depth >= maxDepth) continue;
    var children = [];
    try {
      children = node.uiElements();
    } catch (e) {
      children = [];
    }
    for (var j = 0; j < children.length; j++) {
      queue.push({ el: children[j], depth: item.depth + 1 });
    }
  }

  return {
    textArea: chatTextArea || fallbackTextArea,
    isChatPanel: Boolean(chatTextArea),
    sendBtn: sendBtn,
    bubbles: readOnlyBubbles,
  };
}

function postKeyCodeToPid(pid, keyCode) {
  try {
    var keyDown = $.CGEventCreateKeyboardEvent($(), keyCode, true);
    var keyUp = $.CGEventCreateKeyboardEvent($(), keyCode, false);
    if (!keyDown || !keyUp) return false;
    $.CGEventPostToPid(pid, keyDown);
    delay(0.05);
    $.CGEventPostToPid(pid, keyUp);
    return true;
  } catch (e) {
    return false;
  }
}

function postReturnKeyToPid(pid) {
  return postKeyCodeToPid(pid, 36);
}

function focusTextArea(textArea) {
  try {
    textArea.focused = true;
    delay(0.08);
    if (textArea.focused && textArea.focused() === true) {
      return true;
    }
  } catch (e) {}
  try {
    textArea.actions.byName("AXPress").perform();
    delay(0.12);
    textArea.focused = true;
    delay(0.05);
    return true;
  } catch (e) {
    return false;
  }
}

function run() {
  var env = $.NSProcessInfo.processInfo.environment;
  var bundleId = ObjC.unwrap(env.objectForKey("DIA_BRIDGE_BUNDLE_ID")) || "company.thebrowser.dia";
  var promptPath = ObjC.unwrap(env.objectForKey("DIA_BRIDGE_PROMPT_FILE"));

  if (!$.AXIsProcessTrusted()) {
    return JSON.stringify({ ok: false, error: "ACCESSIBILITY_DENIED" });
  }

  var apps = $.NSRunningApplication.runningApplicationsWithBundleIdentifier(bundleId);
  if (!apps || apps.count === 0) {
    return JSON.stringify({ ok: false, error: "DIA_NOT_RUNNING" });
  }
  var pid = apps.objectAtIndex(0).processIdentifier;

  var nsPrompt = $.NSString.stringWithContentsOfFileEncodingError(
    promptPath,
    $.NSUTF8StringEncoding,
    null
  );
  if (!nsPrompt) {
    return JSON.stringify({ ok: false, error: "PROMPT_READ_FAILED" });
  }
  var promptText = ObjC.unwrap(nsPrompt);

  var se = Application("System Events");
  var procs = se.applicationProcesses.whose({ bundleIdentifier: bundleId });
  if (!procs || procs.length === 0) {
    return JSON.stringify({ ok: false, error: "DIA_NOT_RUNNING" });
  }
  var proc = procs[0];
  // Enable AXManualAccessibility for Chromium-based Dia so lazy AX trees materialize.
  try {
    proc.attributes.byName("AXManualAccessibility").value = true;
    delay(0.15);
  } catch (e) {}

  var windows = [];
  try {
    windows = proc.windows();
  } catch (e) {
    return JSON.stringify({ ok: false, error: "WINDOW_ACCESS_FAILED", detail: String(e) });
  }
  if (!windows || windows.length === 0) {
    return JSON.stringify({ ok: false, error: "INPUT_NOT_FOUND", detail: "Dia has no open windows" });
  }

  var textArea = null;
  var isChatPanel = false;
  var sendBtn = null;
  var bubbles = 0;
  for (var attempt = 0; attempt < 3 && !textArea; attempt++) {
    if (attempt > 0) {
      delay(0.4);
      try { windows = proc.windows(); } catch (e) {}
    }
    for (var w = 0; w < windows.length; w++) {
      var inspected = inspectWindowTextAreas(windows[w]);
      if (inspected.textArea) {
        textArea = inspected.textArea;
        isChatPanel = inspected.isChatPanel;
        sendBtn = inspected.sendBtn || null;
        bubbles = inspected.bubbles;
        break;
      }
    }
  }
  if (!textArea) {
    return JSON.stringify({ ok: false, error: "INPUT_NOT_FOUND", detail: "No writable AXTextArea found in Dia windows" });
  }

  // Write directly via AXValue (never simulate typing keystrokes) to preserve Chinese/Unicode/JSON verbatim.
  var valAttr = getAttr(textArea, "AXValue");
  valAttr.value = promptText;
  delay(0.05);

  var readback = "";
  try { readback = unwrapStr(textArea.value()); } catch (e) {}
  if (readback !== promptText) {
    focusTextArea(textArea);
    valAttr.value = promptText;
    delay(0.05);
  }

  focusTextArea(textArea);

  var submitMethod = "cg_return";
  if (isChatPanel) {
    // Active Dia AI chat panel submits directly on Return.
    postReturnKeyToPid(pid);
    submitMethod = "cg_return";
  } else if (sendBtn) {
    try {
      sendBtn.actions.byName("AXPress").perform();
      submitMethod = "ax_send_button";
    } catch (e) {
      if (bubbles < 2) {
        postKeyCodeToPid(pid, 125); // Down -> select Chat row in unified bar
        delay(0.2);
        postReturnKeyToPid(pid);
        submitMethod = "cg_down_return";
      } else {
        postReturnKeyToPid(pid);
        submitMethod = "cg_return";
      }
    }
  } else if (bubbles < 2) {
    // Fresh unified bar: Down selects the Chat row, then Return submits to chat.
    postKeyCodeToPid(pid, 125);
    delay(0.2);
    postReturnKeyToPid(pid);
    submitMethod = "cg_down_return";
  } else {
    postReturnKeyToPid(pid);
  }

  delay(0.18);
  var remaining = "";
  try { remaining = unwrapStr(textArea.value()); } catch (e) {}
  if (remaining === promptText) {
    // Fallback: if AXPress didn't submit, try Return key; if Return didn't submit, try Send button.
    if (submitMethod === "ax_send_button") {
      postReturnKeyToPid(pid);
      submitMethod = "ax_send_button+cg_return";
    } else if (sendBtn) {
      try {
        sendBtn.actions.byName("AXPress").perform();
        submitMethod = submitMethod + "+ax_send_button";
      } catch (e) {}
    }
  }

  return JSON.stringify({
    ok: true,
    method: submitMethod,
    isChatPanel: isChatPanel,
    bubbles: bubbles,
    pid: pid,
    length: promptText.length,
  });
}
run();
`

export async function checkDiaEnvironment({
  signal,
  timeoutMs = 10000,
  bundleId = DIA_BUNDLE_ID,
  platform = process.platform,
  execOsascript = runOsascript,
} = {}) {
  if (platform !== "darwin") {
    throw new DiaPlatformError(platform)
  }

  const res = await execOsascript(CHECK_ENV_JXA, {
    signal,
    timeoutMs,
    env: { DIA_BRIDGE_BUNDLE_ID: bundleId },
  })

  if (res.code !== 0) {
    if (isAccessibilityErrorText(res.stderr)) {
      throw new DiaAccessibilityError(res.stderr)
    }
    throw new DiaBridgeError(
      "ENV_CHECK_FAILED",
      `Failed to inspect Dia process state: ${res.stderr || `osascript exited with code ${res.code}`}`,
    )
  }

  let parsed
  try {
    parsed = JSON.parse(res.stdout)
  } catch (err) {
    throw new DiaBridgeError(
      "ENV_CHECK_PARSE_FAILED",
      `Unexpected response from Dia environment check: ${res.stdout}`,
      { cause: err },
    )
  }

  if (!parsed.running) {
    throw new DiaNotRunningError(bundleId)
  }
  if (!parsed.trusted) {
    throw new DiaAccessibilityError()
  }

  return parsed
}

export async function submitPromptViaAX(
  prompt,
  {
    signal,
    timeoutMs = 25000,
    bundleId = DIA_BUNDLE_ID,
    execOsascript = runOsascript,
  } = {},
) {
  const promptFile = path.join(
    os.tmpdir(),
    `dia-bridge-prompt-${process.pid}-${crypto.randomBytes(8).toString("hex")}.txt`,
  )

  await fs.writeFile(promptFile, prompt, { encoding: "utf8", mode: 0o600 })

  try {
    const scriptEnv = {
      DIA_BRIDGE_BUNDLE_ID: bundleId,
      DIA_BRIDGE_PROMPT_FILE: promptFile,
    }
    let res = null
    if (execOsascript === runOsascript) {
      try {
        const swiftRes = await runSwiftAx(SUBMIT_PROMPT_SWIFT, {
          signal,
          timeoutMs: Math.min(timeoutMs, 15000),
          env: scriptEnv,
        })
        if (swiftRes.code === 0 && swiftRes.stdout.startsWith("{")) {
          res = swiftRes
        }
      } catch (err) {
        if (err instanceof DiaAbortedError) throw err
        // Fall back to osascript if swift is unavailable or failed to spawn
      }
    }
    if (!res) {
      res = await execOsascript(SUBMIT_PROMPT_JXA, {
        signal,
        timeoutMs,
        env: scriptEnv,
      })
    }

    if (res.code !== 0) {
      if (isAccessibilityErrorText(res.stderr)) {
        throw new DiaAccessibilityError(res.stderr)
      }
      throw new DiaBridgeError(
        "AX_SUBMIT_FAILED",
        `Failed to submit prompt to Dia via Accessibility: ${res.stderr || `osascript exited with code ${res.code}`}`,
      )
    }

    let parsed
    try {
      parsed = JSON.parse(res.stdout)
    } catch (err) {
      throw new DiaBridgeError(
        "AX_SUBMIT_PARSE_FAILED",
        `Unexpected response from AX submit script: ${res.stdout}`,
        { cause: err },
      )
    }

    if (!parsed.ok) {
      if (parsed.error === "ACCESSIBILITY_DENIED") {
        throw new DiaAccessibilityError(parsed.detail)
      }
      if (parsed.error === "DIA_NOT_RUNNING") {
        throw new DiaNotRunningError(bundleId)
      }
      if (parsed.error === "INPUT_NOT_FOUND") {
        throw new DiaInputNotFoundError(parsed.detail)
      }
      throw new DiaBridgeError(
        parsed.error || "AX_SUBMIT_FAILED",
        `Dia AX submission failed (${parsed.error || "unknown"})${parsed.detail ? `: ${parsed.detail}` : ""}`,
      )
    }

    return parsed
  } finally {
    await fs.unlink(promptFile).catch(() => {})
  }
}
