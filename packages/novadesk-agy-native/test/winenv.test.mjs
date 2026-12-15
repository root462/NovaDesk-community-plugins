// CLOUD_CODE_URL in HKCU\Volatile Environment, for Antigravity on Windows. The round
// trip through the real registry runs on Windows only, and puts back what was there.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { readVolatile, writeVolatile, forgetVolatile } from '../lib/winenv.mjs'
import { replaceFile } from '../lib/paths.mjs'
import { tempDir } from './tempdir.mjs'

test('an endpoint takes out only the value that points at it', async () => {
  let value = 'http://127.0.0.1:47390'
  const env = { read: async () => value, write: async url => (value = url) }
  assert.equal(await forgetVolatile('http://127.0.0.1:47391', env), false)
  assert.equal(value, 'http://127.0.0.1:47390')
  assert.equal(await forgetVolatile('http://127.0.0.1:47390', env), true)
  assert.equal(value, '')
  assert.equal(await forgetVolatile('http://127.0.0.1:47390', env), false)
})

test('only a URL on 127.0.0.1 is written', async () => {
  await assert.rejects(writeVolatile("http://127.0.0.1:1'; Remove-Item C:\\x; '"), /not a URL on 127\.0\.0\.1/)
  await assert.rejects(writeVolatile('https://example.com'), /not a URL on 127\.0\.0\.1/)
})

test('the value is written to, read from and taken out of HKCU\\Volatile Environment', { skip: process.platform !== 'win32' && 'Windows only', timeout: 60000 }, async t => {
  const before = await readVolatile()
  t.after(() => writeVolatile(before))
  const url = 'http://127.0.0.1:47399'
  await writeVolatile(url)
  assert.equal(await readVolatile(), url)
  assert.equal(await forgetVolatile('http://127.0.0.1:47398'), false)
  assert.equal(await forgetVolatile(url), true)
  assert.equal(await readVolatile(), '')
})

test('replaceFile puts a file in place, and leaves no temporary file when it cannot', () => {
  const dir = tempDir('agy-native-replace-')
  const file = path.join(dir, 'a.json')
  fs.writeFileSync(file, 'old')
  fs.writeFileSync(file + '.tmp', 'new')
  replaceFile(file + '.tmp', file)
  assert.equal(fs.readFileSync(file, 'utf8'), 'new')
  assert.deepEqual(fs.readdirSync(dir), ['a.json'])
  // a folder in the way can't be replaced by a file
  const folder = path.join(dir, 'folder')
  fs.mkdirSync(folder)
  fs.writeFileSync(path.join(folder, 'x'), '')
  fs.writeFileSync(folder + '.tmp', 'new')
  assert.throws(() => replaceFile(folder + '.tmp', folder))
  assert.equal(fs.existsSync(folder + '.tmp'), false)
})
