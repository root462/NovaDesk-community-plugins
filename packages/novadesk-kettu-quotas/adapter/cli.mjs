import { readFile, writeFile, realpath } from 'node:fs/promises'
import { basename, resolve } from 'node:path'
import { replaceArchive } from './manage.mjs'
import { prepare, build } from './archive.mjs'

async function run() {
  const [, , action, source, target] = process.argv
  if (!['check','build','install','restore'].includes(action) || !source)
    throw Error('node adapter/cli.mjs check|build|install|restore <app.asar> [build 输出路径]')
  const input = await realpath(source)
  if (action === 'check') {
    const {target} = prepare(await readFile(input))
    console.log('Kettu '+target.version+' 已验证构建，未修改文件')
    return
  }
  if (action === 'build') {
    if (!target) throw Error('请指定新文件作为输出')
    await writeFile(resolve(target), build(await readFile(input)), {flag:'wx'})
    console.log('已生成本地适配副本，未修改原件')
    return
  }
  if (process.platform !== 'win32' || basename(input) !== 'app.asar')
    throw Error('只支持 Windows 的 app.asar')
  if (!await replaceArchive(action, input)) return console.log('已取消，未修改 Kettu。')
  console.log(action === 'install' ? '已启用 Kettu 额度，原件已备份。' : '已还原 Kettu 原版。')
}
run().catch(e=>{console.error(e.message);process.exitCode=1})
