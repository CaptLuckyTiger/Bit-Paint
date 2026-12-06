function defaultSocketUrl() {
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  const isLocalLiveServer = ["localhost", "127.0.0.1", "::1"].includes(window.location.hostname)
    && ["5500", "5501", "5502", "5503"].includes(window.location.port);
  const port = isLocalLiveServer ? "8000" : window.location.port;
  return `${protocol}//${window.location.hostname}${port ? `:${port}` : ""}`;
}

export class Collaboration {
  constructor({ onState, onPatch, onPresence, onStatus, onReady, socketUrl = defaultSocketUrl() }) {
    this.onState = onState;
    this.onPatch = onPatch;
    this.onPresence = onPresence;
    this.onStatus = onStatus;
    this.onReady = onReady;
    this.socketUrl = socketUrl;
    this.socket = null;
    this.roomId = null;
    this.name = null;
    this.lastPublished = null;
  }

  connect(roomId, name) {
    this.disconnect();
    this.roomId = roomId;
    this.name = name;
    this.onStatus("conectando");
    this.socket = new WebSocket(this.socketUrl);
    this.socket.addEventListener("open", () => {
      this.socket.send(JSON.stringify({ type: "join", roomId, name }));
      this.onStatus("conectado");
    });
    this.socket.addEventListener("message", async (event) => {
      let message;
      try { message = JSON.parse(event.data); } catch { this.onStatus("erro"); return; }
      if (message.type === "joined") {
        if (message.state) await this.onState(message.state, true);
        message.patches?.forEach((patch) => this.onPatch?.(patch));
        this.onReady?.(!message.state);
      }
      if (message.type === "state") this.onState(message.state, false);
      if (message.type === "patch") this.onPatch?.(message.patch);
      if (message.type === "presence") this.onPresence(message.participants);
      if (message.type === "error") this.onStatus(message.message || "erro");
    });
    this.socket.addEventListener("close", () => this.onStatus("desconectado"));
    this.socket.addEventListener("error", () => this.onStatus("erro"));
  }

  publish(state) {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) return;
    this.lastPublished = null;
    this.socket.send(JSON.stringify({ type: "state", state }));
  }

  publishPatch(canvas) {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) return;
    const current = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height);
    if (!this.lastPublished || this.lastPublished.width !== current.width || this.lastPublished.height !== current.height) {
      this.lastPublished = current;
      this.socket.send(JSON.stringify({ type: "state", state: encodeCanvas(canvas) }));
      return;
    }
    let left = current.width; let top = current.height; let right = -1; let bottom = -1;
    for (let y = 0; y < current.height; y += 1) for (let x = 0; x < current.width; x += 1) {
      const index = (y * current.width + x) * 4;
      if (current.data[index] !== this.lastPublished.data[index]
        || current.data[index + 1] !== this.lastPublished.data[index + 1]
        || current.data[index + 2] !== this.lastPublished.data[index + 2]
        || current.data[index + 3] !== this.lastPublished.data[index + 3]) {
        left = Math.min(left, x); top = Math.min(top, y); right = Math.max(right, x); bottom = Math.max(bottom, y);
      }
    }
    if (right < 0) return;
    const patchCanvas = document.createElement("canvas");
    patchCanvas.width = right - left + 1; patchCanvas.height = bottom - top + 1;
    patchCanvas.getContext("2d").putImageData(current, -left, -top);
    this.socket.send(JSON.stringify({ type: "patch", patch: { x: left, y: top, width: patchCanvas.width, height: patchCanvas.height, image: patchCanvas.toDataURL("image/png") } }));
    this.lastPublished = current;
  }

  noteRemoteApplied(canvas) {
    this.lastPublished = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height);
  }

  disconnect() {
    if (this.socket) this.socket.close();
    this.socket = null;
    this.roomId = null;
    this.lastPublished = null;
    this.onPresence([]);
    this.onStatus("offline");
  }

  isConnected() { return Boolean(this.socket && this.socket.readyState === WebSocket.OPEN && this.roomId); }
}

export function encodeCanvas(canvas) {
  return { width: canvas.width, height: canvas.height, image: canvas.toDataURL("image/png") };
}
