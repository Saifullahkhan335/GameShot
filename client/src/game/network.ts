import { SERVER_PORT, type ClientMessage, type ServerMessage } from "@game/shared";

// Thin WebSocket wrapper with auto-reconnect. The game works offline too.

export class Network {
  private ws: WebSocket | null = null;
  id: string | null = null;
  connected = false;

  constructor(
    private onMessage: (msg: ServerMessage) => void,
    private onStatus: (status: string) => void,
  ) {
    this.connect();
  }

  private connect() {
    const url = import.meta.env.VITE_SERVER_URL ?? `ws://${location.hostname}:${SERVER_PORT}`;
    const ws = new WebSocket(url);
    this.ws = ws;
    ws.onopen = () => {
      this.connected = true;
      this.onStatus("online");
    };
    ws.onmessage = (e) => {
      const msg = JSON.parse(e.data) as ServerMessage;
      if (msg.t === "welcome") this.id = msg.id;
      this.onMessage(msg);
    };
    ws.onclose = () => {
      this.connected = false;
      this.id = null;
      this.onStatus("offline – retrying…");
      setTimeout(() => this.connect(), 2000);
    };
  }

  send(msg: ClientMessage) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }
}
