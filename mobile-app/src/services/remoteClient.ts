import type { ConnectionProfile, HostInfo } from '../types';

export type ClientStatus = 'disconnected' | 'connecting' | 'connected' | 'error';

export interface RemoteClientCallbacks {
  onStatusChange: (status: ClientStatus, message?: string) => void;
  onHostInfo: (info: HostInfo) => void;
  onFrame: (blob: Blob) => void;
  onMetrics: (metrics: { rtt: number; fps: number }) => void;
  onHostError?: (message: string) => void;
}

export class RemoteClient {
  private ws: WebSocket | null = null;
  private callbacks: RemoteClientCallbacks;
  private pingTimer: number | null = null;
  private fpsTimer: number | null = null;
  private frameCounter = 0;
  private latestRtt = 0;

  constructor(callbacks: RemoteClientCallbacks) {
    this.callbacks = callbacks;
  }

  private normalizeUrl(raw: string): string {
    let url = raw.trim();
    if (!url) return '';
    if (!/^wss?:\/\//i.test(url)) {
      url = url.startsWith('https://')
        ? url.replace(/^https:\/\//i, 'wss://')
        : url.startsWith('http://')
          ? url.replace(/^http:\/\//i, 'ws://')
          : `ws://${url}`;
    }
    try {
      const parsed = new URL(url);
      if (!parsed.pathname || parsed.pathname === '/') {
        parsed.pathname = '/ws';
      }
      return parsed.toString();
    } catch {
      return url;
    }
  }

  connect(profile: ConnectionProfile) {
    this.disconnect();
    const wsUrl = this.normalizeUrl(profile.serverUrl);
    if (!wsUrl) {
      this.callbacks.onStatusChange('error', '请输入有效的服务器地址');
      return;
    }

    this.callbacks.onStatusChange('connecting', '正在连接服务器...');

    let ws: WebSocket;
    try {
      ws = new WebSocket(wsUrl);
      ws.binaryType = 'blob';
    } catch (err) {
      this.callbacks.onStatusChange('error', `无法创建连接: ${(err as Error).message}`);
      return;
    }

    this.ws = ws;
    let authed = false;

    ws.onopen = () => {
      this.callbacks.onStatusChange('connecting', '正在验证密码...');
      ws.send(
        JSON.stringify({
          type: 'auth_client',
          deviceId: profile.mode === 'relay' ? profile.deviceId.trim() : profile.deviceId.trim() || 'local',
          password: profile.password,
          relaySecret: profile.relaySecret || undefined,
        })
      );
    };

    ws.onmessage = (event) => {
      if (event.data instanceof Blob) {
        this.frameCounter++;
        this.callbacks.onFrame(event.data);
        return;
      }

      if (typeof event.data !== 'string') return;
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(event.data);
      } catch {
        return;
      }

      if (msg.type === 'auth_ok') {
        authed = true;
        if (msg.hostInfo) {
          this.callbacks.onHostInfo(msg.hostInfo as HostInfo);
        }
        this.callbacks.onStatusChange('connected');
        this.startTimers();
      } else if (msg.type === 'host_info_update' && msg.hostInfo) {
        this.callbacks.onHostInfo(msg.hostInfo as HostInfo);
      } else if (msg.type === 'host_status') {
        if (msg.online === false) {
          this.callbacks.onStatusChange('error', '目标 Mac 已离线');
        } else if (msg.hostInfo) {
          this.callbacks.onHostInfo(msg.hostInfo as HostInfo);
        }
      } else if (msg.type === 'pong') {
        const ts = Number(msg.ts || 0);
        if (ts > 0) {
          this.latestRtt = Math.max(1, Date.now() - ts);
        }
      } else if (msg.type === 'error') {
        this.callbacks.onStatusChange('error', String(msg.message || '认证失败'));
      } else if (msg.type === 'host_error') {
        this.callbacks.onHostError?.(String(msg.message || 'Mac 端异常'));
      }
    };

    ws.onerror = () => {
      if (!authed) {
        this.callbacks.onStatusChange('error', '无法连接到服务器，请检查地址、端口及防火墙');
      }
    };

    ws.onclose = (ev) => {
      this.stopTimers();
      if (this.ws === ws) {
        this.ws = null;
        if (authed) {
          this.callbacks.onStatusChange('disconnected', ev.reason || '连接已断开');
        }
      }
    };
  }

  disconnect() {
    this.stopTimers();
    if (this.ws) {
      const target = this.ws;
      this.ws = null;
      target.onclose = null;
      target.onerror = null;
      target.onmessage = null;
      try {
        target.close();
      } catch {
        // ignore
      }
    }
    this.callbacks.onStatusChange('disconnected');
  }

  private startTimers() {
    this.stopTimers();
    this.frameCounter = 0;

    this.pingTimer = window.setInterval(() => {
      this.send({ type: 'ping', ts: Date.now() });
    }, 3000);

    this.fpsTimer = window.setInterval(() => {
      this.callbacks.onMetrics({ rtt: this.latestRtt, fps: this.frameCounter });
      this.frameCounter = 0;
    }, 1000);
  }

  private stopTimers() {
    if (this.pingTimer !== null) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    if (this.fpsTimer !== null) {
      clearInterval(this.fpsTimer);
      this.fpsTimer = null;
    }
  }

  send(payload: Record<string, unknown>) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
    }
  }
}
