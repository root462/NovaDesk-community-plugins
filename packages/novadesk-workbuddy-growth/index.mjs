// novadesk-workbuddy-growth：发现页入口包（pi-package）。
// novadesk 对带 pi-package 关键词的包走 pi 扩展加载路径，只装配 provider、忽略工具，
// 因此真正的 wb_growth 工具在姊妹包 novadesk-workbuddy-growth-core 里。
export default async function WorkbuddyGrowthEntry() {
  console.log(
    "[novadesk-workbuddy-growth] 本包是发现页入口。请执行: novadesk plugin add npm:novadesk-workbuddy-growth-core 来启用 wb_growth 工具",
  )
  return {}
}
