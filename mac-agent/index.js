import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import WebSocket, { WebSocketServer } from 'ws';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CONFIG_PATH = process.env.CONFIG_PATH || path.join(__dirname, 'config.json');
const HELPER_BIN = path.join(__dirname, 'bin', 'mac-remote-helper');

const isGrantMode = process.argv.includes('--grant');

function getLanIPs() {
  const nets = os.networkInterfaces();
  const ips = [];
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === 'IPv4' && !net.internal) {
        ips.push(net.address);
      }
    }
  }
  return ips;
}

function loadOrCreateConfig() {
  let cfg = {
    relayUrl: '',
    relaySecret: '',
    deviceId: os.hostname().replace(/\.local$/i, '').toLowerCase().replace(/[^a-z0-9-_]/g, '-') || 'my-mac',
    password: crypto.randomBytes(4).toString('hex'),
    localPort: 9787,
    stream: {
      fps: 15,
      maxWidth: 1280,
      quality: 0.55,
    },
  };

  if (fs.existsSync(CONFIG_PATH)) {
    try {
      const saved = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
      cfg = {
        ...cfg,
        ...saved,
        stream: { ...cfg.stream, ...(saved.stream || {}) },
      };
    } catch (err) {
      console.error('Failed to parse config.json:', err.message);
    }
  } else {
    fs.mkdirSync(path.dirname(CONFIG_PATH), { recursive: true });
    fs.writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2) + '\n', 'utf8');
    console.log(`已自动生成配置文件: ${CONFIG_PATH}`);
  }

  // 环境变量优先覆盖
  if (process.env.RELAY_URL !== undefined) cfg.relayUrl = process.env.RELAY_URL;
  if (process.env.RELAY_SECRET !== undefined) cfg.relaySecret = process.env.RELAY_SECRET;
  if (process.env.DEVICE_ID) cfg.deviceId = process.env.DEVICE_ID;
  if (process.env.PASSWORD) cfg.password = process.env.PASSWORD;
  if (process.env.LOCAL_PORT) cfg.localPort = Number(process.env.LOCAL_PORT);

  return cfg;
}

function sha256(str) {
  return crypto.createHash('sha256').update(String(str)).digest('hex');
}

function safeEqual(a, b) {
  const bufA = Buffer.from(String(a));
  const bufB = Buffer.from(String(b));
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

// ============================================================================
// Native Swift Helper Bridge
// ============================================================================

class NativeHelper {
  constructor() {
    this.proc = null;
    this.buffer = Buffer.alloc(0);
    this.onFrame = null;
    this.onEvent = null;
  }

  start() {
    if (!fs.existsSync(HELPER_BIN)) {
      console.error(`未找到原生辅助程序: ${HELPER_BIN}`);
      console.error('请先运行: npm run build:native');
      process.exit(1);
    }

    this.proc = spawn(HELPER_BIN, [], {
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    this.proc.stdout.on('data', (chunk) => {
      this.buffer = Buffer.concat([this.buffer, chunk]);
      this.parsePackets();
    });

    this.proc.stderr.on('data', (chunk) => {
      const text = chunk.toString('utf8').trim();
      if (text) console.error('[Helper stderr]', text);
    });

    this.proc.on('exit', (code, signal) => {
      console.warn(`[Helper] exited (code=${code}, signal=${signal})`);
    });
  }

  parsePackets() {
    while (this.buffer.length >= 5) {
      const type = this.buffer.readUInt8(0);
      const len = this.buffer.readUInt32BE(1);
      if (this.buffer.length < 5 + len) break;

      const payload = this.buffer.subarray(5, 5 + len);
      this.buffer = this.buffer.subarray(5 + len);

      if (type === 0x01) {
        if (this.onFrame) this.onFrame(payload);
      } else if (type === 0x02) {
        try {
          const ev = JSON.parse(payload.toString('utf8'));
          if (this.onEvent) this.onEvent(ev);
        } catch {
          // ignore malformed event
        }
      }
    }
  }

  send(obj) {
    if (this.proc && this.proc.stdin && !this.proc.stdin.destroyed) {
      this.proc.stdin.write(JSON.stringify(obj) + '\n');
    }
  }

  stop() {
    if (this.proc) {
      this.proc.kill();
      this.proc = null;
    }
  }
}

// ============================================================================
// Main Agent Coordinator
// ============================================================================

const config = loadOrCreateConfig();
const passHash = sha256(config.password);
const helper = new NativeHelper();

let hostInfo = {
  hostname: os.hostname(),
  platform: 'macos',
  arch: os.arch(),
  displayWidth: 1440,
  displayHeight: 900,
  streamWidth: config.stream.maxWidth,
  streamHeight: 800,
  fps: config.stream.fps,
  quality: config.stream.quality,
};

let relayWs = null;
let relayClientCount = 0;
const localClients = new Set();
let isStreaming = false;
let currentStreamOpts = { ...config.stream };

function totalClients() {
  return relayClientCount + localClients.size;
}

function syncStreamState() {
  const count = totalClients();
  if (count > 0 && !isStreaming) {
    isStreaming = true;
    console.log(`[Stream] 启动屏幕推流 (活跃手机数: ${count}, ${currentStreamOpts.maxWidth}px @ ${currentStreamOpts.fps}fps)`);
    helper.send({ cmd: 'start_stream', ...currentStreamOpts });
  } else if (count === 0 && isStreaming) {
    isStreaming = false;
    console.log('[Stream] 所有手机已断开，停止屏幕推流以节省资源');
    helper.send({ cmd: 'stop_stream' });
  }
}

function broadcastJSON(obj) {
  const str = JSON.stringify(obj);
  if (relayWs && relayWs.readyState === WebSocket.OPEN && relayClientCount > 0) {
    relayWs.send(str);
  }
  for (const ws of localClients) {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(str);
    }
  }
}

function handleClientControl(msg) {
  if (!msg || typeof msg !== 'object') return;
  switch (msg.type) {
    case 'mouse_move_abs':
      helper.send({ cmd: 'mouse_move_abs', x: msg.x, y: msg.y });
      break;
    case 'mouse_move_rel':
      helper.send({ cmd: 'mouse_move_rel', dx: msg.dx, dy: msg.dy });
      break;
    case 'mouse_down':
      helper.send({ cmd: 'mouse_down', button: msg.button || 'left', x: msg.x, y: msg.y });
      break;
    case 'mouse_up':
      helper.send({ cmd: 'mouse_up', button: msg.button || 'left', x: msg.x, y: msg.y });
      break;
    case 'mouse_drag_abs':
      helper.send({ cmd: 'mouse_drag_abs', button: msg.button || 'left', x: msg.x, y: msg.y });
      break;
    case 'mouse_drag_rel':
      helper.send({ cmd: 'mouse_drag_rel', button: msg.button || 'left', dx: msg.dx, dy: msg.dy });
      break;
    case 'mouse_click':
      helper.send({
        cmd: 'mouse_click',
        button: msg.button || 'left',
        clicks: msg.clicks || 1,
        x: msg.x,
        y: msg.y,
      });
      break;
    case 'scroll':
      helper.send({ cmd: 'scroll', dx: msg.dx || 0, dy: msg.dy || 0 });
      break;
    case 'key_press':
      helper.send({ cmd: 'key_press', key: msg.key, modifiers: msg.modifiers || [] });
      break;
    case 'type_text':
      helper.send({ cmd: 'type_text', text: String(msg.text || '') });
      break;
    case 'set_stream_quality': {
      const fps = Math.max(5, Math.min(30, Number(msg.fps) || currentStreamOpts.fps));
      const maxWidth = Math.max(480, Math.min(1920, Number(msg.maxWidth) || currentStreamOpts.maxWidth));
      const quality = Math.max(0.2, Math.min(0.9, Number(msg.quality) || currentStreamOpts.quality));
      currentStreamOpts = { fps, maxWidth, quality };
      hostInfo.fps = fps;
      hostInfo.quality = quality;
      if (isStreaming) {
        console.log(`[Stream] 调整画质: ${maxWidth}px @ ${fps}fps (q=${quality})`);
        helper.send({ cmd: 'start_stream', ...currentStreamOpts });
      }
      break;
    }
    default:
      break;
  }
}

helper.onFrame = (jpegBuf) => {
  // 推送给 VPS 中转通道
  if (relayWs && relayWs.readyState === WebSocket.OPEN && relayClientCount > 0) {
    if (relayWs.bufferedAmount < 2 * 1024 * 1024) {
      relayWs.send(jpegBuf, { binary: true });
    }
  }
  // 推送给局域网直连手机
  for (const ws of localClients) {
    if (ws.readyState === WebSocket.OPEN && ws.bufferedAmount < 2 * 1024 * 1024) {
      ws.send(jpegBuf, { binary: true });
    }
  }
};

helper.onEvent = (ev) => {
  if (ev.type === 'helper_ready') {
    helper.send({ cmd: 'check_permissions', prompt: isGrantMode });
  } else if (ev.type === 'permissions') {
    hostInfo.displayWidth = ev.displayWidth || hostInfo.displayWidth;
    hostInfo.displayHeight = ev.displayHeight || hostInfo.displayHeight;
    console.log(`[权限检查] 屏幕录制: ${ev.screenRecording ? '✅ 已授权' : '❌ 未授权'} | 辅助功能(鼠键控制): ${ev.accessibility ? '✅ 已授权' : '❌ 未授权'}`);
    if (!ev.screenRecording || !ev.accessibility) {
      console.log('⚠️  请在「系统设置 -> 隐私与安全性」中为当前终端（或 mac-remote-helper）开启「屏幕录制」和「辅助功能」权限。');
      console.log('   也可运行 npm run grant 触发系统授权弹窗。');
    }
    if (isGrantMode) {
      setTimeout(() => {
        helper.stop();
        process.exit(0);
      }, 1500);
    }
  } else if (ev.type === 'stream_started') {
    hostInfo.displayWidth = ev.displayWidth;
    hostInfo.displayHeight = ev.displayHeight;
    hostInfo.streamWidth = ev.streamWidth;
    hostInfo.streamHeight = ev.streamHeight;
    hostInfo.fps = ev.fps;
    broadcastJSON({ type: 'host_info_update', hostInfo });
  } else if (ev.type === 'helper_error') {
    console.error(`[Helper Error] ${ev.message}`);
    broadcastJSON({ type: 'host_error', code: ev.code || 'HELPER_ERROR', message: ev.message });
  }
};

helper.start();

if (!isGrantMode) {
  // 1. 启动局域网直连 WebSocket 服务（同样可用于 frp 映射）
  const localServer = http.createServer((req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    if (req.url === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, deviceId: config.deviceId, hostInfo }));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Mac Remote Agent (Local Direct Mode) is running.\n');
  });

  const localWss = new WebSocketServer({ server: localServer, path: '/ws' });

  localWss.on('connection', (ws) => {
    ws.authed = false;
    const timer = setTimeout(() => {
      if (!ws.authed) ws.close(4001, 'Auth timeout');
    }, 10000);

    ws.on('message', (data, isBinary) => {
      if (isBinary) return;
      let msg;
      try {
        msg = JSON.parse(data.toString('utf8'));
      } catch {
        return;
      }

      if (!ws.authed) {
        if (msg.type === 'auth_client') {
          if (!safeEqual(sha256(msg.password || ''), passHash)) {
            ws.send(JSON.stringify({ type: 'error', code: 'WRONG_PASSWORD', message: '访问密码错误' }));
            ws.close(4003, 'Wrong password');
            return;
          }
          ws.authed = true;
          clearTimeout(timer);
          localClients.add(ws);
          console.log(`[直连模式] 手机已接入 (当前直连数: ${localClients.size})`);
          ws.send(JSON.stringify({ type: 'auth_ok', deviceId: config.deviceId, hostInfo }));
          syncStreamState();
        }
        return;
      }

      if (msg.type === 'ping') {
        ws.send(JSON.stringify({ type: 'pong', ts: msg.ts || Date.now() }));
        return;
      }

      handleClientControl(msg);
    });

    ws.on('close', () => {
      clearTimeout(timer);
      if (localClients.delete(ws)) {
        console.log(`[直连模式] 手机已断开 (当前直连数: ${localClients.size})`);
        syncStreamState();
      }
    });
  });

  localServer.listen(config.localPort, '0.0.0.0', () => {
    const ips = getLanIPs();
    console.log('\n======================================================');
    console.log('  Mac Remote Agent 已启动');
    console.log('======================================================');
    console.log(`  设备 ID   : ${config.deviceId}`);
    console.log(`  访问密码  : ${config.password}`);
    console.log(`  配置文件  : ${CONFIG_PATH}`);
    if (ips.length > 0) {
      console.log(`  局域网直连: ws://${ips[0]}:${config.localPort}/ws`);
    } else {
      console.log(`  局域网直连: ws://127.0.0.1:${config.localPort}/ws`);
    }
    if (config.relayUrl) {
      console.log(`  VPS 中转  : ${config.relayUrl}`);
    } else {
      console.log('  VPS 中转  : 未配置（可在 config.json 中填写 relayUrl 启用跨局域网连接）');
    }
    console.log('======================================================\n');
  });

  // 2. 连接 VPS 中转服务器（如果配置了 relayUrl）
  let reconnectDelay = 1500;
  function connectRelay() {
    if (!config.relayUrl) return;
    console.log(`[VPS Relay] 正在连接 ${config.relayUrl} ...`);
    const ws = new WebSocket(config.relayUrl);
    relayWs = ws;

    ws.on('open', () => {
      reconnectDelay = 1500;
      ws.send(JSON.stringify({
        type: 'register_host',
        deviceId: config.deviceId,
        password: config.password,
        relaySecret: config.relaySecret || undefined,
        hostInfo,
      }));
    });

    ws.on('message', (data, isBinary) => {
      if (isBinary) return;
      let msg;
      try {
        msg = JSON.parse(data.toString('utf8'));
      } catch {
        return;
      }

      if (msg.type === 'host_registered') {
        relayClientCount = msg.clientCount || 0;
        console.log(`[VPS Relay] ✅ 已上线注册 (deviceId=${config.deviceId}, 在线手机=${relayClientCount})`);
        syncStreamState();
      } else if (msg.type === 'client_connected') {
        relayClientCount = msg.clientCount || 1;
        console.log(`[VPS Relay] 手机已通过公网接入 (当前数: ${relayClientCount})`);
        syncStreamState();
      } else if (msg.type === 'client_disconnected') {
        relayClientCount = msg.clientCount || 0;
        console.log(`[VPS Relay] 手机已断开 (剩余数: ${relayClientCount})`);
        syncStreamState();
      } else if (msg.type === 'error') {
        console.error(`[VPS Relay Error] ${msg.message}`);
      } else {
        handleClientControl(msg);
      }
    });

    ws.on('close', (code, reason) => {
      if (relayWs === ws) {
        relayWs = null;
        relayClientCount = 0;
        syncStreamState();
      }
      console.warn(`[VPS Relay] 连接断开 (code=${code} ${reason?.toString() || ''})，${Math.round(reconnectDelay / 1000)}秒后重连...`);
      setTimeout(connectRelay, reconnectDelay);
      reconnectDelay = Math.min(15000, Math.round(reconnectDelay * 1.5));
    });

    ws.on('error', (err) => {
      console.error(`[VPS Relay] 连接异常: ${err.message}`);
    });
  }

  connectRelay();

  process.on('SIGINT', () => {
    console.log('\n正在关闭 Mac Remote Agent...');
    helper.stop();
    process.exit(0);
  });
}
