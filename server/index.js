import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocketServer } from "ws";

const root = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const port = Number(process.env.PORT || 8000);
const host = process.env.HOST || "0.0.0.0";
const maxMessageBytes = 12 * 1024 * 1024;
const rooms = new Map();
const mimeTypes = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".webmanifest": "application/manifest+json"
};

function roomFor(id) {
  if (!rooms.has(id)) rooms.set(id, { clients: new Map(), state: null, patches: [], sequence: 0 });
  return rooms.get(id);
}

function send(socket, message) {
  if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(message));
}

function broadcast(room, message, except = null) {
  room.clients.forEach(({ socket }) => {
    if (socket !== except) send(socket, message);
  });
}

function removeClient(socket) {
  const room = socket.roomId && rooms.get(socket.roomId);
  if (!room) return;
  const participant = room.clients.get(socket);
  room.clients.delete(socket);
  broadcast(room, { type: "presence", participants: [...room.clients.values()].map(({ user }) => user) });
  if (!room.clients.size) rooms.delete(socket.roomId);
  socket.roomId = null;
  return participant;
}

function handleMessage(socket, raw) {
  if (Buffer.byteLength(raw) > maxMessageBytes) {
    socket.close(1009, "Mensagem muito grande");
    return;
  }
  let message;
  try { message = JSON.parse(raw); } catch { socket.close(1003, "Mensagem inválida"); return; }
  if (message.type === "join") {
    const roomId = typeof message.roomId === "string" && /^[a-z0-9-]{6,64}$/i.test(message.roomId) ? message.roomId : null;
    const name = typeof message.name === "string" ? message.name.trim().slice(0, 40) : "";
    if (!roomId || !name) { send(socket, { type: "error", message: "Sala ou nome inválido." }); return; }
    removeClient(socket);
    const room = roomFor(roomId);
    const user = { id: crypto.randomUUID(), name, color: `hsl(${Math.floor(Math.random() * 360)} 75% 45%)` };
    socket.roomId = roomId;
    room.clients.set(socket, { socket, user });
    send(socket, { type: "joined", roomId, user, state: room.state, patches: room.patches });
    broadcast(room, { type: "presence", participants: [...room.clients.values()].map(({ user: item }) => item) });
    return;
  }
  const room = socket.roomId && rooms.get(socket.roomId);
  if (!room || !room.clients.has(socket)) { send(socket, { type: "error", message: "Entre em uma sala primeiro." }); return; }
  if (message.type === "state") {
    if (!message.state || !Number.isInteger(message.state.width) || !Number.isInteger(message.state.height)
      || message.state.width < 1 || message.state.width > 8192
      || message.state.height < 1 || message.state.height > 8192
      || typeof message.state.image !== "string" || !message.state.image.startsWith("data:image/png;base64,")) {
      send(socket, { type: "error", message: "Estado do desenho inválido." });
      return;
    }
    room.sequence += 1;
    room.state = { width: message.state.width, height: message.state.height, image: message.state.image };
    room.patches = [];
    broadcast(room, { type: "state", sequence: room.sequence, state: room.state, user: room.clients.get(socket).user }, socket);
  }
  if (message.type === "patch") {
    const patch = message.patch;
    if (!patch || !Number.isInteger(patch.x) || !Number.isInteger(patch.y)
      || !Number.isInteger(patch.width) || !Number.isInteger(patch.height)
      || patch.x < 0 || patch.y < 0 || patch.width < 1 || patch.height < 1
      || patch.x + patch.width > 8192 || patch.y + patch.height > 8192
      || typeof patch.image !== "string" || !patch.image.startsWith("data:image/png;base64,")) {
      send(socket, { type: "error", message: "Alteração inválida." });
      return;
    }
    room.sequence += 1;
    room.patches.push(patch);
    if (room.patches.length > 500) room.patches.shift();
    broadcast(room, { type: "patch", sequence: room.sequence, patch, user: room.clients.get(socket).user }, socket);
  }
}

const httpServer = createServer((request, response) => {
  const requested = decodeURIComponent((request.url || "/").split("?")[0]);
  const relative = requested === "/" ? "index.html" : requested.replace(/^\/+/, "");
  const file = normalize(join(root, relative));
  if ((file !== root && !file.startsWith(root + "\\")) || !existsSync(file) || !statSync(file).isFile()) {
    response.writeHead(404); response.end("Not found"); return;
  }
  response.writeHead(200, { "Content-Type": mimeTypes[extname(file)] || "application/octet-stream" });
  createReadStream(file).pipe(response);
});

const webSocketServer = new WebSocketServer({ server: httpServer, maxPayload: maxMessageBytes });
webSocketServer.on("connection", (socket) => {
  socket.on("message", (raw) => handleMessage(socket, raw.toString()));
  socket.on("close", () => removeClient(socket));
  socket.on("error", () => removeClient(socket));
});

if (process.env.NODE_ENV !== "test" && !process.argv.includes("--test")) {
  httpServer.listen(port, host, () => console.log(`Bit Paint em http://localhost:${port}`));
}

export { handleMessage, httpServer, rooms };
