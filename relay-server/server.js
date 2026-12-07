import http from 'node:http';
import crypto from 'node:crypto';
import { WebSocketServer, WebSocket } from 'ws';

const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || '0.0.0.0';
const RELAY_SECRET = process.env.RELAY_SECRET || ''; // 可选：全局服务端密钥，留空则仅校验设备自己的配对密码
const HEARTBEAT_MS = 20000;

/**
 * rooms: Map<deviceId, {
 *   host: WebSocket | null,
 *   passHash: string,
 *   hostInfo: object,
 *   clients: Set<WebSocket>,
 *   createdAt: number
 * }>
 */
const rooms = new Map();

function sha256(str) {
  return crypto.createHash('sha256').update(String(str)).digest('hex');
}

function safeEqual(a, b) {
  const bufA = Buffer.from(String(a));
  const bufB = Buffer.from(String(b));
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function sendJSON(ws, obj) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(obj));
  }
}

const server = http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  if (req.url === '/health') {
    const summary = [];
    for (const [deviceId, room] of rooms.entries()) {
      summary.push({
        deviceId,
        hostOnline: Boolean(room.host && room.host.readyState === WebSocket.OPEN),
        clientCount: room.clients.size,
      });
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, uptime: Math.floor(process.uptime()), rooms: summary }));
    return;
  }
  res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Mac Remote Relay Server is running.\n');
});

const wss = new WebSocketServer({
  server,
  path: '/ws',
  maxPayload: 16 * 1024 * 1024, // 16MB max frame
});

wss.on('connection', (ws, req) => {
  ws.isAlive = true;
  ws.role = null;
  ws.deviceId = null;
  ws.authed = false;
  ws.clientId = crypto.randomBytes(6).toString('hex');

  const remoteIp = req.headers['x-forwarded-for'] || req.socket.remoteAddress;

  ws.on('pong', () => {
    ws.isAlive = true;
  });

  // 10秒内必须完成注册或鉴权
  const authTimer = setTimeout(() => {
    if (!ws.authed) {
      sendJSON(ws, { type: 'error', code: 'AUTH_TIMEOUT', message: 'Authentication timeout' });
      ws.close(4001, 'Auth timeout');
    }
  }, 10000);

  ws.on('message', (data, isBinary) => {
    // 1. 已鉴权的二进制帧（屏幕图像流）：零拷贝直接转发给所有已连接手机客户端
    if (isBinary) {
      if (!ws.authed || ws.role !== 'host') return;
      const room = rooms.get(ws.deviceId);
      if (!room || room.clients.size === 0) return;

      for (const client of room.clients) {
        if (client.readyState === WebSocket.OPEN) {
          // 如果客户端网络拥堵（积压 > 2MB），丢弃旧帧防止延迟堆积
          if (client.bufferedAmount < 2 * 1024 * 1024) {
            client.send(data, { binary: true });
          }
        }
      }
      return;
    }

    // 2. JSON 信令与控制消息
    let msg;
    try {
      msg = JSON.parse(data.toString('utf8'));
    } catch {
      return;
    }

    // 未鉴权时只允许 register_host 或 auth_client
    if (!ws.authed) {
      if (RELAY_SECRET && !safeEqual(msg.relaySecret || '', RELAY_SECRET)) {
        sendJSON(ws, { type: 'error', code: 'INVALID_RELAY_SECRET', message: 'Invalid relay secret' });
        ws.close(4003, 'Invalid relay secret');
        return;
      }

      if (msg.type === 'register_host') {
        const deviceId = String(msg.deviceId || '').trim();
        const password = String(msg.password || '');
        if (!deviceId || !password) {
          sendJSON(ws, { type: 'error', code: 'BAD_PARAMS', message: 'deviceId and password are required' });
          ws.close(4002, 'Bad params');
          return;
        }

        let room = rooms.get(deviceId);
        if (!room) {
          room = {
            host: null,
            passHash: sha256(password),
            hostInfo: msg.hostInfo || {},
            clients: new Set(),
            createdAt: Date.now(),
          };
          rooms.set(deviceId, room);
        } else {
          // 替换旧的 host 连接
          if (room.host && room.host !== ws && room.host.readyState === WebSocket.OPEN) {
            sendJSON(room.host, { type: 'replaced', message: 'Another host connected with same deviceId' });
            room.host.close(4009, 'Replaced');
          }
          room.passHash = sha256(password);
          room.hostInfo = msg.hostInfo || {};
        }

        room.host = ws;
        ws.role = 'host';
        ws.deviceId = deviceId;
        ws.authed = true;
        clearTimeout(authTimer);

        console.log(`[Host Online] device=${deviceId} ip=${remoteIp}`);
        sendJSON(ws, {
          type: 'host_registered',
          deviceId,
          clientCount: room.clients.size,
        });

        // 通知已等待的客户端主机已上线
        for (const client of room.clients) {
          sendJSON(client, { type: 'host_status', online: true, hostInfo: room.hostInfo });
        }
        return;
      }

      if (msg.type === 'auth_client') {
        const deviceId = String(msg.deviceId || '').trim();
        const password = String(msg.password || '');
        const room = rooms.get(deviceId);

        if (!room || !room.host || room.host.readyState !== WebSocket.OPEN) {
          sendJSON(ws, {
            type: 'error',
            code: 'HOST_OFFLINE',
            message: '目标电脑不在线，请确认 Mac 端已启动并连接到中转服务器',
          });
          ws.close(4004, 'Host offline');
          return;
        }

        if (!safeEqual(sha256(password), room.passHash)) {
          sendJSON(ws, {
            type: 'error',
            code: 'WRONG_PASSWORD',
            message: '访问密码错误',
          });
          ws.close(4003, 'Wrong password');
          return;
        }

        ws.role = 'client';
        ws.deviceId = deviceId;
        ws.authed = true;
        clearTimeout(authTimer);
        room.clients.add(ws);

        console.log(`[Client Joined] device=${deviceId} client=${ws.clientId} total=${room.clients.size} ip=${remoteIp}`);
        sendJSON(ws, {
          type: 'auth_ok',
          deviceId,
          clientId: ws.clientId,
          hostInfo: room.hostInfo,
        });

        // 通知 Mac 端有手机接入（Mac 端据此启动录屏推流）
        sendJSON(room.host, {
          type: 'client_connected',
          clientId: ws.clientId,
          clientCount: room.clients.size,
        });
        return;
      }

      sendJSON(ws, { type: 'error', code: 'UNAUTHORIZED', message: 'Must authenticate first' });
      return;
    }

    // 3. 已鉴权消息转发
    if (msg.type === 'ping') {
      sendJSON(ws, { type: 'pong', ts: msg.ts || Date.now() });
      return;
    }

    const room = rooms.get(ws.deviceId);
    if (!room) return;

    if (ws.role === 'client') {
      // 手机 -> Mac 控制指令
      if (room.host && room.host.readyState === WebSocket.OPEN) {
        room.host.send(data.toString('utf8'));
      }
    } else if (ws.role === 'host') {
      // Mac -> 手机 状态/元数据/屏幕尺寸/剪贴板同步
      if (msg.type === 'host_info_update') {
        room.hostInfo = { ...room.hostInfo, ...(msg.hostInfo || {}) };
      }
      const payload = data.toString('utf8');
      for (const client of room.clients) {
        if (client.readyState === WebSocket.OPEN) {
          client.send(payload);
        }
      }
    }
  });

  ws.on('close', () => {
    clearTimeout(authTimer);
    if (!ws.deviceId) return;
    const room = rooms.get(ws.deviceId);
    if (!room) return;

    if (ws.role === 'host' && room.host === ws) {
      room.host = null;
      console.log(`[Host Offline] device=${ws.deviceId}`);
      for (const client of room.clients) {
        sendJSON(client, { type: 'host_status', online: false });
      }
      if (room.clients.size === 0) {
        rooms.delete(ws.deviceId);
      }
    } else if (ws.role === 'client') {
      room.clients.delete(ws);
      console.log(`[Client Left] device=${ws.deviceId} client=${ws.clientId} remaining=${room.clients.size}`);
      if (room.host && room.host.readyState === WebSocket.OPEN) {
        sendJSON(room.host, {
          type: 'client_disconnected',
          clientId: ws.clientId,
          clientCount: room.clients.size,
        });
      }
      if (!room.host && room.clients.size === 0) {
        rooms.delete(ws.deviceId);
      }
    }
  });

  ws.on('error', () => {
    // 忽略单个 socket 异常，交给 close 清理
  });
});

// 心跳保活
const heartbeatInterval = setInterval(() => {
  for (const ws of wss.clients) {
    if (ws.isAlive === false) {
      ws.terminate();
      continue;
    }
    ws.isAlive = false;
    ws.ping();
  }
}, HEARTBEAT_MS);

wss.on('close', () => {
  clearInterval(heartbeatInterval);
});

server.listen(PORT, HOST, () => {
  console.log(`Mac Remote Relay Server listening on http://${HOST}:${PORT} (WebSocket path: /ws)`);
});
