import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile, readdir, chmod, stat } from 'node:fs/promises';
import path from 'node:path';
import { fixture } from '../helpers.mjs';
import { atomicWrite } from '../../src/files/atomic-write.mjs';

const execute = promisify(execFile);
const describeAcl = "$acl = Get-Acl -LiteralPath $env:RULES_ACL_SOURCE; [pscustomobject]@{ Owner = $acl.GetOwner([System.Security.Principal.SecurityIdentifier]).Value; Group = $acl.GetGroup([System.Security.Principal.SecurityIdentifier]).Value; Protected = $acl.AreAccessRulesProtected; Rules = @($acl.GetAccessRules($true, $true, [System.Security.Principal.SecurityIdentifier]) | ForEach-Object { [pscustomobject]@{ Identity = $_.IdentityReference.Value; Rights = [int]$_.FileSystemRights; Type = [int]$_.AccessControlType; Inherited = $_.IsInherited; Inheritance = [int]$_.InheritanceFlags; Propagation = [int]$_.PropagationFlags } }) } | ConvertTo-Json -Depth 4 -Compress";

async function aclSnapshot(source, protect = false) {
  const env = { ...process.env, RULES_ACL_SOURCE: source };
  for (const key of Object.keys(env)) if (key.toLowerCase() === 'psmodulepath') delete env[key];
  const setup = protect ? "$acl = Get-Acl -LiteralPath $env:RULES_ACL_SOURCE; $acl.SetAccessRuleProtection($true, $false); $identity = [System.Security.Principal.WindowsIdentity]::GetCurrent().User; $rule = New-Object System.Security.AccessControl.FileSystemAccessRule($identity, 'FullControl', 'Allow'); $acl.SetAccessRule($rule); Set-Acl -LiteralPath $env:RULES_ACL_SOURCE -AclObject $acl; " : '';
  const { stdout } = await execute('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', "$ErrorActionPreference='Stop'; " + setup + describeAcl], { env, shell: false, windowsHide: true, timeout: 10000, maxBuffer: 16384 });
  return JSON.parse(stdout.trim());
}

test('Windows replacement retains the protected original owner, group and access rules', { skip: process.platform !== 'win32' }, async context => {
  const root = await fixture(context, { 'AGENTS.md': 'protected-original' });
  const target = path.join(root, 'AGENTS.md');
  const before = await aclSnapshot(target, true);
  assert.equal(before.Protected, true);
  assert.equal(before.Rules.length, 1);
  assert.equal(before.Rules[0].Inherited, false);
  await atomicWrite(target, Buffer.from('protected-saved'));
  const after = await aclSnapshot(target);
  assert.deepEqual(after, before);
  assert.equal(await readFile(target, 'utf8'), 'protected-saved');
  assert.deepEqual(await readdir(root), ['AGENTS.md']);
});

test('macOS replacement retains mode, owner, group, ACL and extended attributes without trailing bytes', { skip: process.platform !== 'darwin' }, async context => {
  const root = await fixture(context, { '规则 & notes.md': '\ufefflong original content\r\n' });
  const target = path.join(root, '规则 & notes.md');
  await chmod(target, 0o640);
  await execute('/bin/chmod', ['+a', 'everyone deny execute', target]);
  await execute('/usr/bin/xattr', ['-w', 'org.novadesk.fixture', 'preserved', target]);
  const before = await stat(target);
  const acl = (await execute('/bin/ls', ['-lde', target])).stdout.split('\n').slice(1);
  assert.ok(acl.some(line => line.includes('deny execute')));
  await atomicWrite(target, Buffer.from('\ufeffok\r\n'));
  const after = await stat(target);
  assert.deepEqual([after.mode, after.uid, after.gid], [before.mode, before.uid, before.gid]);
  assert.deepEqual((await execute('/bin/ls', ['-lde', target])).stdout.split('\n').slice(1), acl);
  assert.equal((await execute('/usr/bin/xattr', ['-p', 'org.novadesk.fixture', target])).stdout.trim(), 'preserved');
  assert.equal(await readFile(target, 'utf8'), '\ufeffok\r\n');
  assert.deepEqual(await readdir(root), ['规则 & notes.md']);
});

test('macOS permission changes before replacement reject the save and remove the temporary file', { skip: process.platform !== 'darwin' }, async context => {
  const root = await fixture(context, { 'AGENTS.md': 'original' });
  const target = path.join(root, 'AGENTS.md');
  await chmod(target, 0o600);
  await assert.rejects(atomicWrite(target, Buffer.from('new'), { beforeReplace: () => chmod(target, 0o640) }), { code: 'unsupported' });
  assert.equal(await readFile(target, 'utf8'), 'original');
  assert.deepEqual(await readdir(root), ['AGENTS.md']);
});
