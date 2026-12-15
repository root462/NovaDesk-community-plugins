import { createHash, randomBytes } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open } from 'node:fs/promises';
import { dirname, isAbsolute, join, parse } from 'node:path';
import { requireValue } from './protocol.js';
import { windowsJournal } from './novadesk-windows-journal.js';
const digest = (value) => createHash('sha256').update(value).digest('hex');
function parseRecord(content) {
    const kept = JSON.parse(content);
    requireValue(/^[a-f0-9]{64}$/.test(kept.rotation) && Number.isSafeInteger(kept.started) && kept.started > 0 && Date.now() >= kept.started && Date.now() - kept.started < 600_000, 'NovaDesk refresh recovery expired or is invalid. Reconnect this account.');
    return kept;
}
/** Immutable operation records survive host restarts; no credential is stored here. */
export class NovaDeskJournal {
    directory;
    constructor(directory) { this.directory = directory; }
    async prepare() {
        requireValue(isAbsolute(this.directory), 'NovaDesk refresh storage must be absolute.');
        const parents = [];
        for (let path = this.directory; path !== parse(path).root; path = dirname(path))
            parents.unshift(path);
        for (const path of parents) {
            try {
                await mkdir(path, { mode: 0o700 });
            }
            catch (error) {
                if (error.code !== 'EEXIST')
                    throw new Error('NovaDesk refresh storage is unavailable.');
            }
            const info = await lstat(path);
            requireValue(info.isDirectory() && !info.isSymbolicLink(), 'NovaDesk refresh storage contains an unsafe path.');
        }
        const info = await lstat(this.directory);
        requireValue((info.mode & 0o777) === 0o700 && info.uid === process.getuid?.(), 'NovaDesk refresh storage must be private (0700).');
    }
    path(binding) { return join(this.directory, `${digest(binding)}.json`); }
    async pending(binding) {
        if (process.platform === 'win32')
            return (await windowsJournal(this.directory, digest(binding) + '.json', 'pending')).exists;
        await this.prepare();
        try {
            await lstat(this.path(binding));
            return true;
        }
        catch (error) {
            if (error.code === 'ENOENT')
                return false;
            throw new Error('NovaDesk refresh state is unavailable.');
        }
    }
    async begin(binding) {
        if (process.platform === 'win32') {
            const record = { rotation: randomBytes(32).toString('hex'), started: Date.now() };
            const result = await windowsJournal(this.directory, digest(binding) + '.json', 'begin', JSON.stringify(record));
            requireValue(typeof result.content === 'string', 'NovaDesk refresh state is unavailable.');
            return parseRecord(result.content);
        }
        await this.prepare();
        const path = this.path(binding);
        const record = { rotation: randomBytes(32).toString('hex'), started: Date.now() };
        let handle;
        try {
            handle = await open(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
        }
        catch (error) {
            if (error.code !== 'EEXIST')
                throw new Error('NovaDesk refresh could not be recorded.');
        }
        if (handle) {
            try {
                await handle.writeFile(JSON.stringify(record));
                await handle.sync();
            }
            finally {
                await handle.close();
            }
            const directory = await open(this.directory, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
            try {
                await directory.sync();
            }
            finally {
                await directory.close();
            }
        }
        const reader = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
        try {
            const info = await reader.stat();
            requireValue(info.isFile() && info.size < 256 && (info.mode & 0o777) === 0o600 && info.uid === process.getuid?.(), 'NovaDesk refresh record is unsafe.');
            const kept = parseRecord(await reader.readFile('utf8'));
            // Sync even when recovering a record another host created before a crash.
            await reader.sync();
            return kept;
        }
        finally {
            await reader.close();
        }
    }
}
