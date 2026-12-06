import test from "node:test";
import assert from "node:assert/strict";
import { handleMessage, rooms } from "./index.js";

test("sincroniza o estado de uma sala entre dois participantes", async () => {
  const first = fakeSocket();
  const second = fakeSocket();
  handleMessage(first, JSON.stringify({ type: "join", roomId: "test-room", name: "Ana" }));
  handleMessage(second, JSON.stringify({ type: "join", roomId: "test-room", name: "Bia" }));
  const state = { width: 10, height: 10, image: "data:image/png;base64,abc" };
  handleMessage(first, JSON.stringify({ type: "state", state }));
  const received = second.messages.find((item) => item.type === "state");
  assert.deepEqual(received.state, state);
  rooms.clear();
});

test("preserva o desenho existente quando uma pessoa nova entra", () => {
  const first = fakeSocket();
  const second = fakeSocket();
  handleMessage(first, JSON.stringify({ type: "join", roomId: "existing-room", name: "Ana" }));
  const state = { width: 10, height: 10, image: "data:image/png;base64,abc" };
  handleMessage(first, JSON.stringify({ type: "state", state }));
  handleMessage(second, JSON.stringify({ type: "join", roomId: "existing-room", name: "Bia" }));
  assert.deepEqual(second.messages.find((item) => item.type === "joined").state, state);
  assert.deepEqual(rooms.get("existing-room").state, state);
  rooms.clear();
});

test("retransmite alterações parciais sem substituir o estado da sala", () => {
  const first = fakeSocket();
  const second = fakeSocket();
  handleMessage(first, JSON.stringify({ type: "join", roomId: "patch-room", name: "Ana" }));
  handleMessage(second, JSON.stringify({ type: "join", roomId: "patch-room", name: "Bia" }));
  const patch = { x: 10, y: 20, width: 4, height: 5, image: "data:image/png;base64,patch" };
  handleMessage(first, JSON.stringify({ type: "patch", patch }));
  assert.deepEqual(second.messages.find((item) => item.type === "patch").patch, patch);
  assert.deepEqual(rooms.get("patch-room").patches, [patch]);
  rooms.clear();
});

test("suporta vários participantes enviando patches simultaneamente", () => {
  const clients = Array.from({ length: 12 }, (_, index) => fakeSocket());
  clients.forEach((client, index) => {
    handleMessage(client, JSON.stringify({ type: "join", roomId: "load-room", name: `Pessoa ${index}` }));
  });
  for (let patchIndex = 0; patchIndex < 100; patchIndex += 1) {
    const client = clients[patchIndex % clients.length];
    handleMessage(client, JSON.stringify({
      type: "patch",
      patch: { x: patchIndex, y: patchIndex, width: 2, height: 2, image: "data:image/png;base64,patch" }
    }));
  }
  clients.forEach((client, index) => {
    const ownPatches = Math.floor((99 - index) / clients.length) + 1;
    assert.equal(client.messages.filter((message) => message.type === "patch").length, 100 - ownPatches);
  });
  assert.equal(rooms.get("load-room").patches.length, 100);
  rooms.clear();
});

function fakeSocket() {
  return {
    OPEN: 1,
    readyState: 1,
    messages: [],
    send(value) { this.messages.push(JSON.parse(value)); },
    close() {}
  };
}
