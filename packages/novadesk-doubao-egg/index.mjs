// SPDX-FileCopyrightText: 2026 novadesk-doubao-egg contributors
// SPDX-License-Identifier: AGPL-3.0-only
// novadesk-doubao-egg 入口 —— 宿主只直接加载本文件。
//
// 铁律【实测 novadesk-workbuddy-tasks/index.mjs:4 注释 + 宿主加载行为】：
//   入口文件里**每个导出函数**都会被当作一个独立插件调用。
//   所以这里只导出插件函数本身，辅助函数一律留在 src/ 内部不导出。
export { default, DoubaoEggPlugin } from "./src/plugin.mjs";