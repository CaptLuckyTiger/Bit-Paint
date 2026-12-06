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

  publishPatch(canvas, dirtyRect = null) {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) return;
    const context = canvas.getContext("2d");
    const fullCanvas = !dirtyRect || !this.lastPublished
      || this.lastPublished.width !== canvas.width || this.lastPublished.height !== canvas.height;
    const left = fullCanvas ? 0 : Math.max(0, Math.floor(dirtyRect.x));
    const top = fullCanvas ? 0 : Math.max(0, Math.floor(dirtyRect.y));
    const right = fullCanvas ? canvas.width : Math.min(canvas.width, Math.ceil(dirtyRect.x + dirtyRect.width));
    const bottom = fullCanvas ? canvas.height : Math.min(canvas.height, Math.ceil(dirtyRect.y + dirtyRect.height));
    if (right <= left || bottom <= top) return;
    const current = context.getImageData(left, top, right - left, bottom - top);
    if (fullCanvas) {
      this.lastPublished = current;
      this.socket.send(JSON.stringify({ type: "state", state: encodeCanvas(canvas) }));
      return;
    }
    let changed = false;
    for (let y = 0; y < current.height && !changed; y += 1) for (let x = 0; x < current.width; x += 1) {
      const currentIndex = (y * current.width + x) * 4;
      const previousIndex = ((top + y) * this.lastPublished.width + left + x) * 4;
      if (current.data[currentIndex] !== this.lastPublished.data[previousIndex]
        || current.data[currentIndex + 1] !== this.lastPublished.data[previousIndex + 1]
        || current.data[currentIndex + 2] !== this.lastPublished.data[previousIndex + 2]
        || current.data[currentIndex + 3] !== this.lastPublished.data[previousIndex + 3]) {
        changed = true;
        break;
      }
    }
    if (!changed) return;
    const patchCanvas = document.createElement("canvas"); patchCanvas.width = current.width; patchCanvas.height = current.height;
    patchCanvas.getContext("2d").putImageData(current, 0, 0);
    this.socket.send(JSON.stringify({ type: "patch", patch: { x: left, y: top, width: current.width, height: current.height, image: patchCanvas.toDataURL("image/png") } }));
    for (let y = 0; y < current.height; y += 1) {
      const sourceStart = y * current.width * 4;
      const targetStart = ((top + y) * this.lastPublished.width + left) * 4;
      this.lastPublished.data.set(current.data.subarray(sourceStart, sourceStart + current.width * 4), targetStart);
    }
  }

  noteRemoteApplied(canvas, dirtyRect = null) {
    const context = canvas.getContext("2d");
    if (!dirtyRect || !this.lastPublished
      || this.lastPublished.width !== canvas.width || this.lastPublished.height !== canvas.height) {
      this.lastPublished = context.getImageData(0, 0, canvas.width, canvas.height);
      return;
    }
    const left = Math.max(0, dirtyRect.x);
    const top = Math.max(0, dirtyRect.y);
    const width = Math.min(canvas.width - left, dirtyRect.width);
    const height = Math.min(canvas.height - top, dirtyRect.height);
    const region = context.getImageData(left, top, width, height);
    for (let y = 0; y < height; y += 1) {
      const sourceStart = y * width * 4;
      const targetStart = ((top + y) * this.lastPublished.width + left) * 4;
      this.lastPublished.data.set(region.data.subarray(sourceStart, sourceStart + width * 4), targetStart);
    }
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
