// Reproduce the production vnode path without Vue's development-only element parent hook.
export function mountComposer(root, textarea, session, send, stop) {
  const badge = { props: { max: 15, value: 0 } };
  const previous = { type: { __name: 'MessageGroup' }, props: { item: { userText: 'fixture history' }, onStop: stop } };
  const chat = { type: { __name: 'chat' }, subTree: { children: [previous] } };
  const input = { type: { __name: 'ChatInput' }, props: { item: session, showExport: 1, disableClearBtn: false },
    vnode: { props: { onSend: send } }, parent: chat, subTree: { children: [badge, { el: textarea }] } };
  chat.subTree.children.push({ component: input });
  root._vnode = { component: chat };
  return { input, badge, chat, previous };
}
