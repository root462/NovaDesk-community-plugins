// NovaDesk selects exports["./server"]. Its MCP tools use NovaDesk's account
// store; the OpenCode entry points expose the two chat providers.
export { MiniMaxCodeAuthPlugin, MiniMaxCodeGlobalAuthPlugin, MiniMaxCodeToolsPlugin } from "./index.mjs"
