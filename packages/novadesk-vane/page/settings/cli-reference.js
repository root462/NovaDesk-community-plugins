'use strict'

// Registration keys are stable. NovaDesk constructs the public name from the installation spec.
const vaneCli = (() => {
  const name = key => `novadesk-vane_${key}`
  const call = (key, args = '') => `novadesk tool ${name(key)}${args ? ' ' + args : ''}`
  const binding = { role: 'provider', nodeId: 'my-channel', iconId: 'my-icon' }
  const manifest = { format: 'vane-icon-library', version: 1, bindings: [binding] }
  const groups = [
    ['图标与节点', [
      ['nodes_list', '查询节点', '可选 --role agent 或 provider。返回稳定 nodeId、名称和接入或启用状态。', '--role provider'],
      ['icons_list', '查询图标库', '可选 --role 和 --source common 或 custom。返回 iconId、名称、角色及绑定数量。', '--role provider --source custom'],
      ['bindings_list', '读取节点绑定', '可选 --role、--node_id。返回显式绑定及其来源、HTTPS 地址和自定义颜色。未绑定的节点通过 nodes_list 查看。', '--role provider --node_id my-channel'],
      ['icons_apply', '批量导入图标和绑定', '任选 --manifest（JSON 对象）或 --file（同机清单文件）。assets 和 bindings 可单独或一起提供。示例引用库中已有的 my-icon。文件模式支持清单目录内的相对图片路径，跨机传图使用 dataUrl。--dry_run true 预检；显式覆盖已有绑定或同 ID 图片内容用 --overwrite true。返回新增、替换、复用、改绑、跳过及图标主色 mainColor。', `--manifest '${JSON.stringify(manifest)}' --dry_run true`],
      ['icon_rename', '重命名自定义图标', '必填 --role、--icon_id、--name。保留图标 ID 和已有绑定。', '--role provider --icon_id my-icon --name 我的渠道图标'],
      ['icon_remove', '移除自定义图标', '必填 --role、--icon_id。被引用时返回受影响节点。指定 --unbind true 后移除并恢复自动图标。', '--role provider --icon_id my-icon'],
      ['binding_set', '调整单个节点', '必填 --role、--node_id 与 --patch（JSON）。iconId、url、auto 三选一，也可单改 color；color 为 null 时恢复自动取色。支持 --dry_run true。', `--role provider --node_id my-channel --patch '{"auto":true}' --dry_run true`],
    ]],
    ['看板与路由', [
      ['activity_get', '查看当前流向', '无需参数。返回活动链路、方向、并发数、模型及可用的输出速度。', ''],
      ['summary_get', '读取时段指标', '可选 --window，默认 last:24h，all 表示全部。返回请求数、非缓存 Token、成功率和首内容 P50。', '--window last:24h'],
      ['requests_list', '列出历史请求', '可选 --window、--role 与 --node_id、--cursor。返回请求摘要、requestId 和下一页游标。', '--window all --role provider --node_id my-channel'],
      ['request_get', '查看请求详情', '必填 --request_id，使用列表返回的 ID。返回可用的路由尝试、耗时、模型、用量及上下文摘要，并标明数据缺项。', '--request_id REQUEST_ID'],
    ]],
    ['外观方案', [
      ['appearance_schema', '获取可配置字段', '返回 vane-appearance v1/v2 格式、背景、形象和节点样式标识、深浅色背景模板、七种状态的速度与亮度、相位和静帧约定。', ''],
      ['appearance_list', '列出方案与版本', '无需参数。返回方案 ID、名称、各修订号以及内嵌和副屏各自启用的版本。', ''],
      ['appearance_get', '读取外观版本', '必填 --id，可选 --revision，省略时读取该方案最新版本。返回完整参数、深浅色 SVG 原件及 effect.response。', '--id aurora --revision 1'],
      ['appearance_save', '创建或修改版本', '必填 --id。--patch 可写 name、settings、tokens、effect 及组合 v2 的分项参数，可与 --file（同机 JSON 或 SVG）组合。默认款可用新 ID 另存。新方案继承当前外观；已有方案基于 --base_revision 更新，冲突返回最新修订号。effect.lightSvg 为浅色原件，effect.response 设置运动方式、回传速度权重和速度上限。对嵌套对象逐字段合并，先读取文件再合并 patch，effect 为 null 时恢复内置光团。--dry_run true 返回差异；写入后用 activate 切换。', `--id mist-study --file ./background-template.vane.json --patch '{"effect":{"response":{"movement":"drift","speedWeight":0.6,"maxSpeed":1.5}}}' --dry_run true`],
      ['appearance_part_apply', '只替换一个分项', '指定 --scope、--category background、bird 或 nodes、--id。背景可指定 --revision，使用 --dry_run true 预检。确认后创建并启用新修订。', '--scope standalone --category bird --id spirit --dry_run true'],
      ['appearance_activate', '启用或回退版本', '指定 --scope embedded 或 standalone、--id 和 --revision，切换该场景的外观。', '--scope standalone --id aurora --revision 1'],
      ['appearance_export', '导出外观文件', '必填 --id，可选 --revision、--format profile 或 svg。默认 profile 含双主题原件与状态响应。单独导出 svg 可用 --theme light 或 dark，缺少浅色原件时使用共用图。', '--id aurora --format profile'],
    ]],
    ['设置与迁移', [
      ['settings_get', '读取看板设置', '默认返回两套显示设置，可用 --scope embedded 或 standalone 读取一套。', ''],
      ['settings_update', '更新看板设置', '指定 --scope 和 --patch（JSON）。两端分别设置时间范围和节点展示。内嵌可设置网页入口，副屏可设置 backdrop.enabled、light 和 dark。外观字段由 appearance_save 保存为方案修订。数组按提供顺序替换。支持 --dry_run true，返回变更字段和生效值。', `--scope embedded --patch '{"window":"24","showStandaloneShortcut":true}' --dry_run true`],
      ['settings_reset', '恢复默认显示设置', '指定 --scope，可选 --dry_run true。恢复该场景的常规与节点展示设置。外观方案的回退使用 appearance_activate。', '--scope standalone --dry_run true'],
      ['backup_export', '导出 Vane 备份', '生成完整 ZIP，包含设置、全部外观修订、效果原件、两类图库及节点绑定。可显式指定 --format full，返回文件名和内容摘要。', '--format full'],
      ['backup_restore', '恢复 Vane 备份', '必填 --file（同机备份文件）。支持完整 ZIP 和旧版配置 JSON；--dry_run true 列出差异，校验通过后可恢复并读回。', '--file ./vane-backup.zip --dry_run true'],
    ]],
  ]
  const prompt = `请用 novadesk tools 查找 Vane 工具并核对节点、图标和绑定。按我的要求用 ${call('icons_apply')} 导入图标或绑定（本机名称以查询结果为准）。用 --dry_run true 预检，再应用并读回变更。`
  function mount(host) {
    for (const [title, tools] of groups) {
      const section = document.createElement('section')
      section.className = 'vane-settings-section vane-cli-group'
      const heading = document.createElement('h3')
      heading.textContent = title
      section.append(heading)
      for (const [key, label, description, args] of tools) {
        const row = document.createElement('div')
        row.className = 'vane-cli-entry'
        const title = document.createElement('h4')
        const id = document.createElement('code')
        id.textContent = name(key)
        title.append(label, id)
        const info = document.createElement('p')
        info.textContent = description
        const command = document.createElement('code')
        command.className = 'vane-cli-example'
        command.textContent = call(key, args)
        row.append(title, info, command)
        if (key === 'appearance_schema') {
          const sample = document.createElement('a')
          sample.href = 'settings/background-template.vane.json'; sample.download = ''; sample.textContent = '下载背景制作模板'
          const guide = document.createElement('a')
          guide.href = 'settings/background-authoring.md'; guide.target = '_blank'; guide.rel = 'noopener'; guide.textContent = '查看制作规范'
          row.append(sample,' · ',guide)
        }
        section.append(row)
      }
      host.append(section)
    }
  }
  const appearancePrompt = `请用 NovaDesk CLI 配置 Vane 外观。先用 novadesk tools 确认本机工具名，调用 ${call('appearance_schema')} 读取背景制作模板和状态权重；准备透明的深浅色 SVG，并指定 effect.response 的运动方式、速度权重和上限。用 ${name('appearance_list')} 和 ${name('appearance_get')} 读取当前方案。只换一项时用 ${name('appearance_part_apply')}。要修改参数或同时保存多个分项时用 ${name('appearance_save')}，先用 --dry_run true 预检；修改已有版本时带 --base_revision。保存后用 ${name('appearance_activate')} 按目标场景指定 --scope 启用并读回结果。`
  return { mount, prompt, appearancePrompt, help: `novadesk tools ${name('icons_apply')}` }
})()
