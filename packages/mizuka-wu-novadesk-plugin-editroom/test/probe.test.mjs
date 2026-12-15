import assert from "node:assert/strict";
import test from "node:test";
import { EventEmitter } from "node:events";
import { editroomAnswers } from "../lib/probe.mjs";

/** A stand-in socket, so the probe is tested without a port or the app. */
function fakeSocket(settle = () => {}) {
  const socket = new EventEmitter();
  socket.destroy = () => {};
  socket.setTimeout = (ms) => {
    const timer = globalThis.setTimeout(() => socket.emit("timeout"), ms);
    timer.unref?.();
    return socket;
  };
  queueMicrotask(() => settle(socket));
  return socket;
}

test("a port that accepts answers true, and the socket is left behind", async () => {
  let destroyed = false;
  const socket = fakeSocket((sock) => {
    sock.destroy = () => {
      destroyed = true;
    };
    sock.emit("connect");
  });
  assert.equal(await editroomAnswers({ port: 47920, connect: () => socket }), true);
  assert.equal(destroyed, true);
});

test("a port nobody is listening on answers false", async () => {
  const socket = fakeSocket((sock) => sock.emit("error", Object.assign(new Error("ECONNREFUSED"), { code: "ECONNREFUSED" })));
  assert.equal(await editroomAnswers({ port: 47920, connect: () => socket }), false);
});

test("a port that takes the connection but never settles it is not Editroom", async () => {
  const started = Date.now();
  assert.equal(await editroomAnswers({ port: 47920, timeout: 60, connect: () => fakeSocket() }), false);
  assert.ok(Date.now() - started < 2_000, "the wait is the timeout given, not forever");
});

test("the port asked of is the one given, and a blank one falls back to Editroom's", async () => {
  const asked = [];
  const connect = (port, host) => {
    asked.push([port, host]);
    return fakeSocket((sock) => sock.emit("connect"));
  };
  await editroomAnswers({ port: 48000, connect });
  await editroomAnswers({ connect });
  assert.deepEqual(asked, [[48000, "127.0.0.1"], [47920, "127.0.0.1"]]);
});
