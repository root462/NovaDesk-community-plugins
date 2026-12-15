// auth 对象装配 —— 各钩子摆到一起
//
//   refreshLead   凭据 7 天，提前 12 小时续
//   checkin       上游没有签到接口（2api WEB_RESEARCH 实锤：主进程 grep「签到」零命中），
//                 恒回 ineligible，永不 throw

import { PROVIDER, REFRESH_LEAD_MS } from "./context.mjs"
import { methods } from "./hooks/methods.mjs"
import { refreshHook } from "./hooks/refresh.mjs"
import { loaderHook } from "./hooks/loader.mjs"
import { usageHook } from "./hooks/usage.mjs"

export function authHooks() {
  return {
    provider: PROVIDER,
    maxConcurrency: 2,
    refreshLead: REFRESH_LEAD_MS,
    methods: methods(),
    refresh: refreshHook(),
    loader: loaderHook(),
    usage: usageHook(),
    async checkin() {
      return { outcome: "ineligible", message: "小艺Work 上游没有签到接口" }
    },
  }
}
