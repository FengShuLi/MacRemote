export type ConnectionMode = 'relay' | 'direct';

export interface ConnectionProfile {
  id: string;
  name: string;
  mode: ConnectionMode;
  serverUrl: string;
  deviceId: string;
  password: string;
  relaySecret?: string;
}

export interface HostInfo {
  hostname?: string;
  platform?: string;
  arch?: string;
  displayWidth: number;
  displayHeight: number;
  streamWidth?: number;
  streamHeight?: number;
  fps?: number;
  quality?: number;
}

export type ControlMode = 'touch' | 'pointer' | 'trackpad';

export interface QualityPreset {
  id: 'eco' | 'balanced' | 'hd';
  label: string;
  desc: string;
  fps: number;
  maxWidth: number;
  quality: number;
}

export const QUALITY_PRESETS: QualityPreset[] = [
  { id: 'eco', label: '省流', desc: '720p · 10fps', fps: 10, maxWidth: 800, quality: 0.45 },
  { id: 'balanced', label: '平衡', desc: '1280p · 15fps', fps: 15, maxWidth: 1280, quality: 0.58 },
  { id: 'hd', label: '高清', desc: '1600p · 24fps', fps: 24, maxWidth: 1600, quality: 0.72 },
];
