import React, { useState } from 'react';
import { Globe, Wifi, Monitor, Lock, KeyRound, Trash2, ArrowRight, Server } from 'lucide-react';
import type { ConnectionMode, ConnectionProfile } from '../types';

interface Props {
  profiles: ConnectionProfile[];
  initialProfile: ConnectionProfile;
  connecting: boolean;
  errorText: string;
  onConnect: (profile: ConnectionProfile) => void;
  onDeleteProfile: (id: string) => void;
}

export const ConnectScreen: React.FC<Props> = ({
  profiles,
  initialProfile,
  connecting,
  errorText,
  onConnect,
  onDeleteProfile,
}) => {
  const [mode, setMode] = useState<ConnectionMode>(initialProfile.mode);
  const [name, setName] = useState(initialProfile.name);
  const [serverUrl, setServerUrl] = useState(initialProfile.serverUrl);
  const [deviceId, setDeviceId] = useState(initialProfile.deviceId);
  const [password, setPassword] = useState(initialProfile.password);
  const [relaySecret, setRelaySecret] = useState(initialProfile.relaySecret || '');
  const [showAdvanced, setShowAdvanced] = useState(Boolean(initialProfile.relaySecret));

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onConnect({
      id: initialProfile.id || crypto.randomUUID?.() || String(Date.now()),
      name: name.trim() || (mode === 'relay' ? deviceId.trim() || '我的 Mac' : '局域网 Mac'),
      mode,
      serverUrl: serverUrl.trim(),
      deviceId: deviceId.trim(),
      password,
      relaySecret: relaySecret.trim() || undefined,
    });
  };

  const applyProfile = (p: ConnectionProfile) => {
    setMode(p.mode);
    setName(p.name);
    setServerUrl(p.serverUrl);
    setDeviceId(p.deviceId);
    setPassword(p.password);
    setRelaySecret(p.relaySecret || '');
    onConnect(p);
  };

  return (
    <div className="connect-page">
      <div className="connect-header">
        <div className="app-logo">
          <Monitor size={28} />
        </div>
        <div>
          <h1>MacRemote</h1>
          <p>跨局域网远程操控你的 Mac</p>
        </div>
      </div>

      <div className="mode-tabs">
        <button
          type="button"
          className={`mode-tab ${mode === 'relay' ? 'active' : ''}`}
          onClick={() => setMode('relay')}
        >
          <Globe size={16} />
          <span>公网 VPS 中转</span>
        </button>
        <button
          type="button"
          className={`mode-tab ${mode === 'direct' ? 'active' : ''}`}
          onClick={() => setMode('direct')}
        >
          <Wifi size={16} />
          <span>局域网 / frp 直连</span>
        </button>
      </div>

      <form className="connect-card" onSubmit={handleSubmit}>
        <div className="field">
          <label>
            <Server size={14} />
            {mode === 'relay' ? 'VPS 中转地址' : 'Mac 局域网 / frp 地址'}
          </label>
          <input
            type="text"
            inputMode="url"
            autoCapitalize="none"
            autoCorrect="off"
            placeholder={mode === 'relay' ? 'wss://remote.你的域名.com/ws 或 1.2.3.4:8787' : '192.168.1.100:9787'}
            value={serverUrl}
            onChange={(e) => setServerUrl(e.target.value)}
            required
          />
        </div>

        {mode === 'relay' && (
          <div className="field">
            <label>
              <Monitor size={14} />
              Mac 设备 ID
            </label>
            <input
              type="text"
              autoCapitalize="none"
              autoCorrect="off"
              placeholder="例如 my-mac（见 Mac 端终端输出）"
              value={deviceId}
              onChange={(e) => setDeviceId(e.target.value)}
              required
            />
          </div>
        )}

        <div className="field">
          <label>
            <Lock size={14} />
            访问密码
          </label>
          <input
            type="password"
            placeholder="输入 Mac 端显示的访问密码"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </div>

        {mode === 'relay' && (
          <div className="advanced-toggle">
            <button type="button" onClick={() => setShowAdvanced((v) => !v)}>
              {showAdvanced ? '收起高级选项' : '高级选项（中转密钥 / 备注名）'}
            </button>
          </div>
        )}

        {showAdvanced && (
          <>
            <div className="field">
              <label>设备备注名称（可选）</label>
              <input
                type="text"
                placeholder="例如 书房 MacBook Pro"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>
            {mode === 'relay' && (
              <div className="field">
                <label>
                  <KeyRound size={14} />
                  VPS 全局中转密钥（可选）
                </label>
                <input
                  type="password"
                  placeholder="如 VPS 未设置 RELAY_SECRET 请留空"
                  value={relaySecret}
                  onChange={(e) => setRelaySecret(e.target.value)}
                />
              </div>
            )}
          </>
        )}

        {errorText && <div className="error-banner">{errorText}</div>}

        <button type="submit" className="connect-btn" disabled={connecting}>
          <span>{connecting ? '正在连接...' : '连接电脑'}</span>
          {!connecting && <ArrowRight size={18} />}
        </button>
      </form>

      {profiles.length > 0 && (
        <div className="saved-section">
          <div className="section-title">最近连接</div>
          <div className="saved-list">
            {profiles.map((p) => (
              <div key={p.id} className="saved-item" onClick={() => applyProfile(p)}>
                <div className="saved-icon">
                  {p.mode === 'relay' ? <Globe size={18} /> : <Wifi size={18} />}
                </div>
                <div className="saved-info">
                  <div className="saved-name">{p.name}</div>
                  <div className="saved-meta">
                    {p.mode === 'relay' ? `${p.deviceId} · ` : ''}
                    {p.serverUrl}
                  </div>
                </div>
                <button
                  type="button"
                  className="icon-ghost-btn"
                  onClick={(e) => {
                    e.stopPropagation();
                    onDeleteProfile(p.id);
                  }}
                  aria-label="删除"
                >
                  <Trash2 size={16} />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
