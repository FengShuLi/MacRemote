import React, { useEffect, useRef, useState } from 'react';
import { StatusBar, Style } from '@capacitor/status-bar';
import { Haptics, ImpactStyle } from '@capacitor/haptics';
import type { ConnectionProfile, HostInfo } from './types';
import { RemoteClient, type ClientStatus } from './services/remoteClient';
import { ConnectScreen } from './components/ConnectScreen';
import { RemoteWorkspace } from './components/RemoteWorkspace';

const STORAGE_KEY = 'mac_remote_profiles_v1';

const DEFAULT_PROFILE: ConnectionProfile = {
  id: 'default',
  name: '',
  mode: 'relay',
  serverUrl: '',
  deviceId: '',
  password: '',
  relaySecret: '',
};

function loadProfiles(): ConnectionProfile[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export const App: React.FC = () => {
  const [profiles, setProfiles] = useState<ConnectionProfile[]>(loadProfiles);
  const [activeProfile, setActiveProfile] = useState<ConnectionProfile>(
    () => loadProfiles()[0] || DEFAULT_PROFILE
  );
  const [status, setStatus] = useState<ClientStatus>('disconnected');
  const [statusMsg, setStatusMsg] = useState('');
  const [hostError, setHostError] = useState('');
  const [hostInfo, setHostInfo] = useState<HostInfo>({ displayWidth: 1440, displayHeight: 900 });
  const [frameUrl, setFrameUrl] = useState<string | null>(null);
  const [metrics, setMetrics] = useState({ rtt: 0, fps: 0 });

  const clientRef = useRef<RemoteClient | null>(null);
  const prevUrlRef = useRef<string | null>(null);

  useEffect(() => {
    StatusBar.setStyle({ style: Style.Dark }).catch(() => {});
    const client = new RemoteClient({
      onStatusChange: (nextStatus, msg) => {
        setStatus(nextStatus);
        setStatusMsg(msg || '');
        if (nextStatus === 'connected') {
          Haptics.impact({ style: ImpactStyle.Light }).catch(() => {});
        }
        if (nextStatus === 'disconnected' || nextStatus === 'error') {
          if (prevUrlRef.current) {
            URL.revokeObjectURL(prevUrlRef.current);
            prevUrlRef.current = null;
          }
          setFrameUrl(null);
          setMetrics({ rtt: 0, fps: 0 });
        }
      },
      onHostInfo: (info) => setHostInfo(info),
      onFrame: (blob) => {
        const nextUrl = URL.createObjectURL(blob);
        if (prevUrlRef.current) {
          URL.revokeObjectURL(prevUrlRef.current);
        }
        prevUrlRef.current = nextUrl;
        setFrameUrl(nextUrl);
      },
      onMetrics: (m) => setMetrics(m),
      onHostError: (msg) => {
        setHostError(msg);
        window.setTimeout(() => setHostError(''), 6000);
      },
    });
    clientRef.current = client;
    return () => {
      client.disconnect();
      if (prevUrlRef.current) URL.revokeObjectURL(prevUrlRef.current);
    };
  }, []);

  const saveProfile = (profile: ConnectionProfile) => {
    setProfiles((prev) => {
      const filtered = prev.filter(
        (p) => !(p.serverUrl === profile.serverUrl && p.deviceId === profile.deviceId && p.mode === profile.mode)
      );
      const next = [profile, ...filtered].slice(0, 8);
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      return next;
    });
  };

  const handleConnect = (profile: ConnectionProfile) => {
    setActiveProfile(profile);
    setHostError('');
    saveProfile(profile);
    clientRef.current?.connect(profile);
  };

  const handleDeleteProfile = (id: string) => {
    setProfiles((prev) => {
      const next = prev.filter((p) => p.id !== id);
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      return next;
    });
  };

  const handleDisconnect = () => {
    clientRef.current?.disconnect();
  };

  if (status === 'connected') {
    return (
      <RemoteWorkspace
        deviceName={activeProfile.name || hostInfo.hostname || 'Mac'}
        hostInfo={hostInfo}
        frameUrl={frameUrl}
        metrics={metrics}
        hostError={hostError}
        onSend={(payload) => clientRef.current?.send(payload)}
        onDisconnect={handleDisconnect}
      />
    );
  }

  return (
    <ConnectScreen
      profiles={profiles}
      initialProfile={activeProfile}
      connecting={status === 'connecting'}
      errorText={status === 'error' ? statusMsg : ''}
      onConnect={handleConnect}
      onDeleteProfile={handleDeleteProfile}
    />
  );
};

export default App;
