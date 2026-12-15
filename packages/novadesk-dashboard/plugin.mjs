// novadesk-dashboard 只提供窗口页面（package.json > novadesk.page），不提供供应商钩子。
// 插件宿主要求至少一个可调用的导出：导出一个空插件即可，页面本身由 novadesk.page 声明。
export async function dashboard() {
  return {};
}
