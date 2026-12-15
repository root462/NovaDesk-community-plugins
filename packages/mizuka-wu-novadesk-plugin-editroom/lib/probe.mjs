import net from "node:net";

/**
 * Whether Editroom is answering on its MCP port right now, which it is only
 * while the app is open. A TCP connect is all it takes: the app never sees a
 * request, and nothing is launched.
 */
export function editroomAnswers({ port = 47920, timeout = 400, connect = net.connect } = {}) {
  return new Promise((resolve) => {
    let settled = false;
    const socket = connect(Number(port) || 47920, "127.0.0.1");
    const done = (answers) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      resolve(answers);
    };
    const timer = setTimeout(() => done(false), Math.max(50, Number(timeout) || 400));
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
    socket.once("close", () => done(false));
  });
}
