import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.example.macremote',
  appName: 'MacRemote',
  webDir: 'dist',
  server: {
    // 允许通过 ws:// 连接自建 VPS（如果未配 HTTPS/WSS 证书也能正常连接）
    cleartext: true,
    androidScheme: 'http',
  },
  ios: {
    contentInset: 'never',
    allowsLinkPreview: false,
    scrollEnabled: false,
  },
};

export default config;
