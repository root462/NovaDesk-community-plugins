# routing-planner

novadesk 插件：用规划模型重排路由组的规则。读分组现状和成员的稳定指标，生成意图/压缩/长度/带图规则；**先出方案，你确认后才写回**，写回前自动备份，可一键恢复上一版。

## 安装

```
novadesk plugin add routing-planner
```

或从源码：`git clone https://github.com/chen-xiaochen/novadesk-routing-planner` 后 `novadesk plugin add ./packages/routing-planner`。

## 打开页面

novadesk App → 侧边栏「插件」组 → 「路由规则规划」，会直接进入规划界面（本地服务页，默认 `http://127.0.0.1:3990`）。

本地服务只监听 `127.0.0.1`，校验请求的 `Host` 和 `Origin`，只服务插件自己的页面和本机直接打开的页面，其他网页的请求一律拒绝。

## 用法

1. 选分组和规划模型，需求可留空，点「开始规划」。第一次使用先在「规划模型」下拉里选一个（没有预置默认模型），选过就记住。
2. 出来的只是**方案**，分组没动：规则表里前几条标「手写保留」的是你原来写的（时段、目录、暂停等），原样不动；下面是规划出来的。再看「和上一版的差别」和「规划说明」。
3. 方案带意图规则时会建议一个**意图判断模型**（classifier），「应用到分组」旁的下拉里默认选它，可以换成分组现在用的或任何模型；不动它就按方案建议写。
4. 满意就点「**应用到分组**」：先备份，再写回。不满意就改需求，点「**重新生成**」。两个按钮跑起来都有进度提示。

- 方案会存盘：关掉页面再回来，选到那个分组会自动摆出来，接着应用或重做都行。
- 方案出了之后分组被改过（比如移走了成员），应用时会提示方案已失效，不会写。
- 规划模型**自动用 low 思考强度**：规划是轻活，下拉里选哪个模型都不会因为高强度思考而变慢。
- 模型备注可勾「**不进替补**」：这是硬要求，校验会拒绝把它放进任何替补的方案，不合法就整体打回。
- 方案不合法或超时什么都不写，分组保持原样，并说明原因。
- 规划和写回的过程都记在 `<配置目录>/routing-planner/log.txt`（超 512KB 自动轮转成 `log.old.txt`），失败提示里会带路径；规划模型的原始回包、校验错误和当时的已知模型清单都在里面，方便事后查。

## 规划看哪些数据

规则是长期生效的，所以只按稳定信号定档位：模型的代际和定位、订阅内含还是按 token 计费、单价、上下文、能否看图。调用量、输出速度、思考占比只作参考。额度窗口、近期错误率、平均首字延迟这类几小时就恢复的数据**不进规划输入**，免得规则跟着瞬时波动走。

## 恢复上一版

应用之后，页面上点「恢复上一版」。备份文件在 `<配置目录>/routing-planner/backups/`（Windows 默认 `C:\Users\<用户>\.config\novadesk\routing-planner\backups\`），每个分组留最近 10 份。

## 命令行调工具

```
novadesk tool routing-planner_plan_rules --group <分组>              # 只出方案，不写回
novadesk tool routing-planner_plan_rules --group <分组> --apply      # 把该分组的待确认方案写回
```

出方案时可以带 `--planner <模型id>` 和 `--request "<一句话需求>"`。没在页面选过规划模型的话，第一次要带 `--planner <模型id>`，或先去页面选一次。两步走是为了让 agent 先把方案给你看，你点头它再写回。工具全名以 `novadesk tools` 列出的为准。

## 换规划模型

页面上拉一次就记住（存在插件 settings 里）；或直接调服务：

```
TOKEN=$(curl -s http://127.0.0.1:3990/ | grep -o '__TOKEN__ = "[0-9a-f]*"' | grep -o '[0-9a-f]\{16,\}')
curl -X PUT http://127.0.0.1:3990/settings -H "authorization: Bearer $TOKEN" \
  -H "content-type: application/json" -d '{"planner":"<模型id>"}'
```

## 换端口

默认端口 3990。端口被占或被系统保留（Windows 的保留范围可用 `netsh int ipv4 show excludedportrange protocol=tcp` 查）时换一个：

```
novadesk plugin options routing-planner '{"port":<端口>}'
```

## 要求

novadesk 0.1.5052 及以上；至少一个能用的模型当规划模型；零运行时依赖。
