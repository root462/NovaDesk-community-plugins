import { execFile } from 'node:child_process';
import { Problem } from '../errors.mjs';
import { lstat } from 'node:fs/promises';
import { promisify } from 'node:util';

const execute = promisify(execFile);
const macOptions = { shell: false, timeout: 10000, maxBuffer: 65536, env: { ...process.env, LC_ALL: 'C' } };

async function macPermissions(source) {
  const info = await lstat(source, { bigint: true });
  if (!info.isFile() || info.nlink !== 1n) throw new Problem('unsupported', 503);
  const { stdout } = await execute('/bin/ls', ['-lde', source], macOptions);
  return JSON.stringify({ mode: String(info.mode), uid: String(info.uid), gid: String(info.gid), acl: stdout.split('\n').slice(1) });
}

async function macPreserve(source, temporary) {
  try {
    const expected = await macPermissions(source);
    await execute('/bin/cp', ['-p', source, temporary], macOptions);
    if (await macPermissions(temporary) !== expected) throw new Error('permissions');
    return expected;
  } catch { throw new Problem('unsupported', 503, '无法可靠保留 macOS 文件访问权限，未替换原文件。'); }
}

function aclCommand(command, source, target, expected = '') {
  return new Promise((resolve, reject) => {
    const env = { ...process.env, RULES_ACL_SOURCE: source, RULES_ACL_TARGET: target, RULES_ACL_EXPECTED: expected };
    for (const key of Object.keys(env)) if (key.toLowerCase() === 'psmodulepath') delete env[key];
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', "$ErrorActionPreference='Stop'; " + command], { windowsHide: true, shell: false, timeout: 10000, maxBuffer: 16384, env }, (error, output) => {
      if (error) reject(new Problem('unsupported', 503, '无法可靠保留 Windows 文件访问权限，未替换原文件。'));
      else resolve(output.trim());
    });
  });
}

export async function preserveAcl(source, temporary) {
  if (process.platform === 'darwin') return macPreserve(source, temporary);
  if (process.platform !== 'win32') throw new Problem('unsupported', 503);
  return aclCommand("function Normalize-Descriptor($sddl) { $descriptor = New-Object System.Security.AccessControl.RawSecurityDescriptor($sddl); $descriptor.SetFlags($descriptor.ControlFlags -band (-bnot [System.Security.AccessControl.ControlFlags]::DiscretionaryAclAutoInherited)); $descriptor.GetSddlForm([System.Security.AccessControl.AccessControlSections]::All) }; $acl = Get-Acl -LiteralPath $env:RULES_ACL_SOURCE; Set-Acl -LiteralPath $env:RULES_ACL_TARGET -AclObject $acl; $copy = Get-Acl -LiteralPath $env:RULES_ACL_TARGET; if ((Normalize-Descriptor $copy.Sddl) -ne (Normalize-Descriptor $acl.Sddl) -or $copy.AreAccessRulesProtected -ne $acl.AreAccessRulesProtected) { throw 'ACL verification' }; $acl.Sddl", source, temporary);
}

export async function verifyAcl(source, expected) {
  if (process.platform === 'darwin') {
    try {
      if (await macPermissions(source) !== expected) throw new Error('permissions changed');
      return;
    } catch { throw new Problem('unsupported', 503, '文件访问权限已变化或无法验证，未替换原文件。'); }
  }
  await aclCommand("$acl = Get-Acl -LiteralPath $env:RULES_ACL_SOURCE; if ($acl.Sddl -ne $env:RULES_ACL_EXPECTED) { throw 'ACL changed' }", source, '', expected);
}
