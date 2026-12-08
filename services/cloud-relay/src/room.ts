import { DurableObject } from 'cloudflare:workers';

const MAX_FRAME = 64 * 1024;

/**
 * 계정마다 하나씩 생기는 릴레이 방. 같은 계정의 기기끼리만 서로에게 닿는다.
 * 받은 `{to, d}`를 상대에게 `{from, d}`로 넘기기만 한다. d는 기기끼리 맺은 암호 채널의 프레임이라
 * 이 서버는 내용을 읽을 수 없고, 저장하지도 않는다. 상대가 없으면 버리고 `offline`을 알린다.
 */
export class RelayRoom extends DurableObject {
  override async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === '/kick') {
      const device = url.searchParams.get('device');
      for (const ws of device ? this.ctx.getWebSockets(device) : this.ctx.getWebSockets()) ws.close(4001, 'revoked');
      return new Response(null, { status: 204 });
    }
    const deviceId = req.headers.get('x-device-id');
    if (!deviceId) return new Response(null, { status: 400 });
    // 같은 기기가 다시 접속하면 이전 연결을 닫는다.
    for (const old of this.ctx.getWebSockets(deviceId)) old.close(4000, 'replaced');
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server, [deviceId]);
    return new Response(null, { status: 101, webSocket: client, headers: { 'sec-websocket-protocol': 'ocu1' } });
  }

  override webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): void {
    if (typeof message !== 'string' || message.length > MAX_FRAME) return ws.close(1009, 'frame too large');
    let envelope: { to?: unknown; d?: unknown };
    try {
      envelope = JSON.parse(message);
    } catch {
      return;
    }
    if (typeof envelope.to !== 'string' || typeof envelope.d !== 'string') return;
    const targets = this.ctx.getWebSockets(envelope.to);
    if (targets.length === 0) return ws.send(JSON.stringify({ t: 'offline', to: envelope.to }));
    const out = JSON.stringify({ from: this.ctx.getTags(ws)[0], d: envelope.d });
    for (const target of targets) target.send(out);
  }

  override webSocketClose(ws: WebSocket): void {
    try {
      ws.close(1000);
    } catch {
      // 이미 닫힌 소켓
    }
  }
}
