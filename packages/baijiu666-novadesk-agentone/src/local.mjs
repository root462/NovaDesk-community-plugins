import os from "node:os"
import path from "node:path"
import { readFile } from "node:fs/promises"

import { normalizeSecret, looksLikeToken } from "./session.mjs"

export const ALT_SERVICES = ["dev.agent-one", "com.agentone.app"]
export const SECRET_KEYS = ["agent-one-web-auth-token", "AGENT_ONE_API_KEY"]

export const ENV_TOKEN = "NOVADESK_AGENTONE_TOKEN"

const RUN_TIMEOUT_MS = 20_000

export function defaultRun(file, args = [], { env = process.env, timeout = RUN_TIMEOUT_MS, input } = {}) {
  return import("node:child_process").then(
    ({ spawn }) =>
      new Promise((resolve) => {
        let child
        try {
          child = spawn(file, args, { env, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] })
        } catch (error) {
          resolve({ code: -1, stdout: "", stderr: String(error?.message ?? error) })
          return
        }
        let stdout = ""
        let stderr = ""
        let settled = false
        const finish = (code) => {
          if (settled) return
          settled = true
          clearTimeout(timer)
          resolve({ code: typeof code === "number" ? code : -1, stdout, stderr })
        }
        const timer = setTimeout(() => {
          try {
            child.kill()
          } catch {}
          finish(-2)
        }, Math.max(1_000, timeout))
        child.stdout?.setEncoding?.("utf8")
        child.stderr?.setEncoding?.("utf8")
        child.stdout?.on("data", (chunk) => {
          stdout += chunk
        })
        child.stderr?.on("data", (chunk) => {
          stderr += chunk
        })
        child.on("error", (error) => {
          stderr += String(error?.message ?? error)
          finish(-1)
        })
        child.on("close", (code) => finish(code))
        try {
          if (input !== undefined) child.stdin?.end(input)
          else child.stdin?.end()
        } catch {}
      })
  )
}

export async function importLocalToken({
  platform = process.platform,
  run,
  env = process.env,
  home = os.homedir(),
  timeout = RUN_TIMEOUT_MS,
} = {}) {
  const exec = run ?? ((file, args, opts) => defaultRun(file, args, { env, timeout, ...opts }))
  const notes = []

  const fromEnv = normalizeSecret(env[ENV_TOKEN])
  if (looksLikeToken(fromEnv)) {
    return { token: fromEnv, source: ENV_TOKEN, key: "", service: "", notes }
  }
  const fromFile = await readTokenFile({ env, home })
  if (looksLikeToken(fromFile)) {
    return { token: fromFile, source: "token file", key: "", service: "", notes }
  }

  if (platform === "win32") {
    const hit = await fromWindowsCredential(exec, notes)
    if (hit) return hit
  } else if (platform === "darwin") {
    const hit = await fromMacKeychain(exec, notes)
    if (hit) return hit
  } else if (platform === "linux") {
    const hit = (await fromSecretTool(exec, notes)) || (await fromKeyctl(exec, notes))
    if (hit) return hit
  } else {
    notes.push(`不支持的本机平台：${platform}`)
  }

  return { token: "", source: "", key: "", service: "", notes }
}

async function readTokenFile({ env, home }) {
  const candidates = []
  if (env.AGENTONE_TOKEN_FILE) candidates.push(env.AGENTONE_TOKEN_FILE)
  const configHome = env.XDG_CONFIG_HOME || path.join(home, ".config")
  candidates.push(path.join(configHome, "agentone", "token"))
  candidates.push(path.join(home, ".agentone", "token"))
  for (const file of candidates) {
    try {
      const text = await readFile(file, "utf8")
      const token = normalizeSecret(text)
      if (looksLikeToken(token)) return token
    } catch {}
  }
  return ""
}

const PS_READ = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

public static class NovaDeskAgentOneCred {
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public struct CREDENTIAL {
        public UInt32 Flags;
        public UInt32 Type;
        public IntPtr TargetName;
        public IntPtr Comment;
        public System.Runtime.InteropServices.ComTypes.FILETIME LastWritten;
        public UInt32 CredentialBlobSize;
        public IntPtr CredentialBlob;
        public UInt32 Persist;
        public UInt32 AttributeCount;
        public IntPtr Attributes;
        public IntPtr TargetAlias;
        public IntPtr UserName;
    }

    [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern bool CredRead(string target, UInt32 type, UInt32 flags, out IntPtr credential);

    [DllImport("advapi32.dll")]
    static extern void CredFree(IntPtr buffer);

    public static string ReadBase64(string target) {
        IntPtr ptr;
        if (!CredRead(target, 1, 0, out ptr)) { return null; }
        try {
            CREDENTIAL cred = Marshal.PtrToStructure<CREDENTIAL>(ptr);
            if (cred.CredentialBlobSize == 0) { return ""; }
            byte[] blob = new byte[cred.CredentialBlobSize];
            Marshal.Copy(cred.CredentialBlob, blob, 0, (int)cred.CredentialBlobSize);
            return Convert.ToBase64String(blob);
        } finally {
            CredFree(ptr);
        }
    }
}
'@
$target = $env:NOVADESK_AGENTONE_TARGET
if ([string]::IsNullOrWhiteSpace($target)) { exit 2 }
$value = [NovaDeskAgentOneCred]::ReadBase64($target)
if ($null -eq $value) { exit 3 }
$value
exit 0
`

async function fromWindowsCredential(exec, notes) {
  const script = Buffer.from(PS_READ, "utf16le").toString("base64")
  const args = ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", script]
  let lastError = ""
  for (const service of ALT_SERVICES) {
    for (const key of SECRET_KEYS) {
      const target = `${key}.${service}`
      const res = await exec("powershell", args, { env: { ...process.env, NOVADESK_AGENTONE_TARGET: target } })
      if (res.code === 0) {
        const token = normalizeSecret(decodeWindowsBlob(res.stdout))
        if (looksLikeToken(token)) return { token, source: "Windows 凭据管理器", key, service, notes }
        notes.push(`${target}：内容不像 token`)
        continue
      }
      if (res.code === 3) {
        notes.push(`${target}：没有这条凭据`)
        continue
      }
      lastError = `${target}：powershell 退出码 ${res.code}${trimError(res.stderr)}`
      notes.push(lastError)
      if (res.code === -1 || res.code === -2) return null
    }
  }
  if (lastError) notes.push("Windows 凭据读取失败，可以改用「浏览器登录」或粘贴 token")
  return null
}

export function decodeWindowsBlob(stdout) {
  const b64 = String(stdout ?? "").trim().split(/\r?\n/).pop()?.trim() ?? ""
  if (!b64) return ""
  let bytes
  try {
    bytes = Buffer.from(b64, "base64")
  } catch {
    return ""
  }
  let text = bytes.toString("utf16le")
  if (!/^[\x20-\x7e"'{}[\]:,\s]+$/.test(text)) {
    const utf8 = bytes.toString("utf8")
    if (/^[\x20-\x7e"'{}[\]:,\s]+$/.test(utf8)) text = utf8
  }
  return text.replace(/\u0000+$/g, "").replace(/\0+$/g, "")
}

async function fromMacKeychain(exec, notes) {
  for (const service of ALT_SERVICES) {
    for (const key of SECRET_KEYS) {
      const res = await exec("security", ["find-generic-password", "-s", service, "-a", key, "-w"], {})
      if (res.code === 0) {
        const token = normalizeSecret(res.stdout)
        if (looksLikeToken(token)) return { token, source: "macOS 钥匙串", key, service, notes }
        notes.push(`${service}/${key}：内容不像 token`)
        continue
      }
      notes.push(`${service}/${key}：security 退出码 ${res.code}${trimError(res.stderr)}`)
      if (res.code === -1 || res.code === -2) return null
    }
  }
  return null
}

const SECRET_TOOL_ATTRS = [
  ["service", "username"],
  ["service", "user"],
  ["service", "account"],
  ["application", "username"],
  ["target"],
]

async function fromSecretTool(exec, notes) {
  for (const service of ALT_SERVICES) {
    for (const key of SECRET_KEYS) {
      for (const attrs of SECRET_TOOL_ATTRS) {
        const args = ["lookup"]
        if (attrs.length === 1) args.push(attrs[0], service)
        else args.push(attrs[0], service, attrs[1], key)
        const res = await exec("secret-tool", args, {})
        if (res.code === 0) {
          const token = normalizeSecret(res.stdout)
          if (looksLikeToken(token)) return { token, source: "Secret Service", key, service, notes }
        }
        if (res.code === -1) {
          notes.push("没有 secret-tool（libsecret 未安装），跳过 Secret Service")
          return null
        }
      }
    }
  }
  notes.push("Secret Service 里没找到 AgentOne 登录态")
  return null
}

async function fromKeyctl(exec, notes) {
  for (const service of ALT_SERVICES) {
    for (const key of SECRET_KEYS) {
      const desc = `${service}:${key}`
      const search = await exec("keyctl", ["search", "@u", "user", desc], {})
      if (search.code !== 0) {
        if (search.code === -1) {
          notes.push("没有 keyctl / keyutils，跳过 kernel keyring")
          return null
        }
        continue
      }
      const id = String(search.stdout ?? "").trim().split(/\s+/).pop() ?? ""
      if (!/^\d+$/.test(id)) continue
      const print = await exec("keyctl", ["print", id], {})
      if (print.code !== 0) continue
      const token = normalizeSecret(print.stdout)
      if (looksLikeToken(token)) return { token, source: "kernel keyring", key, service, notes }
    }
  }
  return null
}

function trimError(stderr) {
  const text = String(stderr ?? "").trim().replace(/\s+/g, " ")
  return text ? ` · ${text.slice(0, 160)}` : ""
}
