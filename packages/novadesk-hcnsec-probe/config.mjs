// 站点与探针配置。一个文件夹 = 一个站点 = novadesk 里一个供应商（模型列表不会串台）。
// 要接另一个站，复制整个文件夹改名（含域名），只改这里的 baseURL / provider.id。

export const config = {
  provider: {
    // novadesk 里的供应商 id。不要用 models.dev 已收录的 id（openai/anthropic/google…），
    // 否则会被当成内置供应商。冲突时 novadesk 会自动改名成 <id>-plugin。
    id: "hcnsec",
    name: "幻城网安 hcnsec",
    // 站点根地址（OpenAI 兼容）。iamhc.cn 与 hcnsec.cn 是同一后端，
    // 只是 iamhc 多套一层阿里云 ESA、/api/* 会 301 回 hcnsec。
    baseURL: "https://api.hcnsec.cn/v1",
    // 模型使用的 API 协议
    npm: "@ai-sdk/openai-compatible",
  },

  probe: {
    // 单模型单次请求超时。实测这个站的耗时抖动极大：同一个 glm-5.3
    // 两次分别是 2.4s 和 53s，慢的原因是站点排队、不是模型。
    // 所以 20s 一定会有随机误杀，靠 retryOnce 补回来。
    timeoutMs: 20000,
    // 整轮探测总预算（含补测），超时后剩余模型本轮沿用上次缓存结论
    budgetMs: 90000,
    // 并发探测数。开太大反而让上游排队、把 6s 的模型拖成超时
    concurrency: 3,
    // 回答长度上限。推理模型会先吃掉 reasoning token，实测同一个模型同一道题
    // 在 169-596 之间波动；给 256 会让好模型 finish=length 无正文被误判成 dead，
    // 512 在个别模型上也是边缘。2048 留足余量，按实际生成计费不吃亏。
    maxTokens: 2048,
    // 每个模型测几遍。路由类模型（auto）每次可能路由到不同后端，其中混着假货，
    // 只测一遍会漏。见 repeatModels。
    repeat: 1,
    // 指定模型的多测次数。auto 是路由组，实测会偏向返回广告的假模型，测 3 遍。
    repeatModels: { auto: 3 },
    // 多测的判定：任意一次命中 fake，整条判死（不列）。auto 就是这个用途。
    anyFakeFails: true,
    // 超时/5xx/网络类失败是否补测一次（404/400 这类确定性失败不补）
    retryOnce: true,
    // 蠢模型（答错但格式正常、有正文）是否也列出来给 agent 用。
    // false = 只列答案全对的。给 bot 用建议保持 false，见 README。
    includeDumb: false,
  },

  cache: {
    // ok/dumb/fake 结论的缓存时长。缓存新鲜时列模型是 0 请求；
    // 过期/不全时会先返回已有结论、后台补测，不阻塞界面。
    ttlMs: 6 * 60 * 60 * 1000,
    // dead 结论里"超时/5xx"这种临时失败的缓存时长。站点排队会误杀，
    // 30 分钟后重测一次给它复活机会；404/400 这种确定性失败仍按 ttlMs。
    deadTtlMs: 30 * 60 * 1000,
    // 多测模型（路由组）的结论缓存时长。auto 这种路由随时会换后端，
    // 按 6 小时算会把"已经挂了"的结论一直挂在列表里，30 分钟重测一次。
    unstableTtlMs: 30 * 60 * 1000,
    // null = ~/.novadesk/probe/<provider id>.json
    file: null,
  },

  // 无论探测结果如何，强制列入（如中转站的 auto 路由器，偶发 500 但能用）
  pinnedModels: [],
  // 无论探测结果如何，强制排除（如 stepaudio-2.5-chat 这类被站点套壳改写的）
  excludedModels: [],

  // 探到的模型没有上下文信息，给一个保守默认值
  limits: { context: 131072, output: 8192 },
}
