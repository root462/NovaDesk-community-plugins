import { execFile } from 'node:child_process';
import path from 'node:path';
import { statfs } from 'node:fs/promises';

const volumes = new Map();
export async function writableVolume(root, { platform = process.platform, inspectVolume = statfs } = {}) {
  if (platform === 'darwin') {
    try { return [0x1a, 0x11].includes(Number((await inspectVolume(root)).type)); }
    catch { return false; }
  }
  if (platform !== 'win32') return false;
  const drive = path.parse(root).root.slice(0, 2).toUpperCase();
  if (!/^[A-Z]:$/.test(drive) || /^(?:\\\\|\/\/)/.test(root)) return false;
  if (!volumes.has(drive)) volumes.set(drive, new Promise(resolve => {
    const command = `$volume = Get-CimInstance Win32_LogicalDisk -Filter "DeviceID='${drive}'"; if ($volume.DriveType -eq 3 -and $volume.FileSystem -eq 'NTFS') { 'supported' }`;
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], { windowsHide: true, timeout: 10000, maxBuffer: 4096, shell: false }, (error, output) => resolve(!error && output.trim() === 'supported'));
  }));
  return volumes.get(drive);
}
