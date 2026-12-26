// One Durable Object that holds every open browser connection and pushes live
// chat messages and notifications. Uses WebSocket hibernation, so it costs nothing while idle.
import { DurableObject } from 'cloudflare:workers';

export class ChatHub extends DurableObject {
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === '/broadcast' && request.method === 'POST') {
      const { to, payload } = await request.json();
      const data = JSON.stringify(payload);
      let sent = 0;
      for (const id of to || []) {
        for (const ws of this.ctx.getWebSockets('staff:' + id)) {
          try { ws.send(data); sent++; } catch {}
        }
      }
      return new Response(JSON.stringify({ sent }));
    }
    if (url.pathname === '/online' && request.method === 'POST') {
      // Which of these staff have the portal open right now (null = everyone).
      const { ids } = await request.json();
      const online = new Set();
      for (const ws of this.ctx.getWebSockets()) {
        for (const tag of this.ctx.getTags(ws)) if (tag.startsWith('staff:')) online.add(Number(tag.slice(6)));
      }
      const list = ids ? ids.filter((id) => online.has(id)) : [...online];
      return new Response(JSON.stringify({ online: list }));
    }
    if (url.pathname === '/connect') {
      const staffId = url.searchParams.get('staff');
      if (request.headers.get('upgrade') !== 'websocket' || !staffId) return new Response('Expected WebSocket', { status: 426 });
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      this.ctx.acceptWebSocket(server, ['staff:' + staffId]);
      return new Response(null, { status: 101, webSocket: client });
    }
    return new Response('Not found', { status: 404 });
  }

  async webSocketMessage(ws, message) {
    // Clients only send "ping" to keep the connection alive.
    if (message === 'ping') ws.send('{"type":"pong"}');
  }

  async webSocketClose(ws, code, reason) {
    try {
      if (code >= 1000 && code < 5000 && ![1004, 1005, 1006, 1015].includes(code)) ws.close(code, reason);
      else ws.close();
    } catch {}
  }
}
