import React, { useEffect, useRef, useState } from 'react';
import { Haptics, ImpactStyle } from '@capacitor/haptics';
import {
  Hand,
  MousePointer2,
  Touchpad,
  Keyboard,
  SlidersHorizontal,
  LogOut,
  ZoomIn,
  RotateCcw,
  GripHorizontal,
  X,
} from 'lucide-react';
import type { ControlMode, HostInfo, QualityPreset } from '../types';
import { QUALITY_PRESETS } from '../types';
import { KeyboardPanel } from './KeyboardPanel';

interface Props {
  deviceName: string;
  hostInfo: HostInfo;
  frameUrl: string | null;
  metrics: { rtt: number; fps: number };
  hostError: string;
  onSend: (payload: Record<string, unknown>) => void;
  onDisconnect: () => void;
}

interface TouchTracker {
  startTime: number;
  startX: number;
  startY: number;
  lastX: number;
  lastY: number;
  moved: boolean;
  fingerCount: number;
  maxFingers: number;
  isDragging: boolean;
  pinchStartDist: number;
  pinchStartScale: number;
  pinchCenterX: number;
  pinchCenterY: number;
  longPressTimer: number | null;
  lastTapTime: number;
}

export const RemoteWorkspace: React.FC<Props> = ({
  deviceName,
  hostInfo,
  frameUrl,
  metrics,
  hostError,
  onSend,
  onDisconnect,
}) => {
  const [controlMode, setControlMode] = useState<ControlMode>('touch');
  const [showKeyboard, setShowKeyboard] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [toolbarCollapsed, setToolbarCollapsed] = useState(false);
  const [dragLock, setDragLock] = useState(false);
  const [sensitivity, setSensitivity] = useState(1.6);
  const [qualityId, setQualityId] = useState<QualityPreset['id']>('balanced');

  // 画面缩放和平移状态（用于直触模式放大细节）
  const [scale, setScale] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [ripple, setRipple] = useState<{ x: number; y: number; key: number; right?: boolean } | null>(null);

  const imgRef = useRef<HTMLImageElement | null>(null);
  const trackerRef = useRef<TouchTracker>({
    startTime: 0,
    startX: 0,
    startY: 0,
    lastX: 0,
    lastY: 0,
    moved: false,
    fingerCount: 0,
    maxFingers: 0,
    isDragging: false,
    pinchStartDist: 0,
    pinchStartScale: 1,
    pinchCenterX: 0,
    pinchCenterY: 0,
    longPressTimer: null,
    lastTapTime: 0,
  });

  useEffect(() => {
    return () => {
      if (trackerRef.current.longPressTimer) {
        clearTimeout(trackerRef.current.longPressTimer);
      }
    };
  }, []);

  const triggerRipple = (x: number, y: number, right = false) => {
    Haptics.impact({ style: right ? ImpactStyle.Medium : ImpactStyle.Light }).catch(() => {});
    setRipple({ x, y, key: Date.now(), right });
    window.setTimeout(() => {
      setRipple((cur) => (cur && Date.now() - cur.key >= 320 ? null : cur));
    }, 360);
  };

  // 将屏幕触摸坐标换算为 Mac 屏幕归一化坐标 (0~1)
  const clientToNormalized = (clientX: number, clientY: number): { x: number; y: number } | null => {
    const img = imgRef.current;
    if (!img) return null;
    const rect = img.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;

    // 计算 object-fit: contain 实际内容绘制区域
    const natW = img.naturalWidth || hostInfo.displayWidth || 16;
    const natH = img.naturalHeight || hostInfo.displayHeight || 9;
    const elemRatio = rect.width / rect.height;
    const imgRatio = natW / natH;

    let renderW = rect.width;
    let renderH = rect.height;
    let offsetX = 0;
    let offsetY = 0;

    if (imgRatio > elemRatio) {
      renderH = rect.width / imgRatio;
      offsetY = (rect.height - renderH) / 2;
    } else {
      renderW = rect.height * imgRatio;
      offsetX = (rect.width - renderW) / 2;
    }

    const nx = (clientX - rect.left - offsetX) / renderW;
    const ny = (clientY - rect.top - offsetY) / renderH;
    return {
      x: Math.max(0, Math.min(1, nx)),
      y: Math.max(0, Math.min(1, ny)),
    };
  };

  const distance = (t1: React.Touch, t2: React.Touch) =>
    Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);

  // ============================================================================
  // 1. 直触桌面手势（点击/双击/长按右键/拖拽/双指缩放与滚动）
  // ============================================================================
  const handleDesktopTouchStart = (e: React.TouchEvent) => {
    if (controlMode === 'pointer') {
      handlePointerTouchStart(e);
      return;
    }
    const t = trackerRef.current;
    if (t.longPressTimer) {
      clearTimeout(t.longPressTimer);
      t.longPressTimer = null;
    }

    t.fingerCount = e.touches.length;
    t.maxFingers = Math.max(t.maxFingers, e.touches.length);

    if (e.touches.length === 1) {
      const touch = e.touches[0];
      t.startTime = Date.now();
      t.startX = touch.clientX;
      t.startY = touch.clientY;
      t.lastX = touch.clientX;
      t.lastY = touch.clientY;
      t.moved = false;
      t.isDragging = false;

      if (dragLock) {
        const pt = clientToNormalized(touch.clientX, touch.clientY);
        if (pt) {
          onSend({ type: 'mouse_down', button: 'left', x: pt.x, y: pt.y });
          t.isDragging = true;
        }
      } else {
        // 长按 450ms 触发右键菜单
        t.longPressTimer = window.setTimeout(() => {
          if (!t.moved && t.fingerCount === 1) {
            const pt = clientToNormalized(t.startX, t.startY);
            if (pt) {
              onSend({ type: 'mouse_click', button: 'right', clicks: 1, x: pt.x, y: pt.y });
              triggerRipple(t.startX, t.startY, true);
              t.moved = true; // 防止松手再发左键
            }
          }
        }, 450);
      }
    } else if (e.touches.length === 2) {
      const [a, b] = [e.touches[0], e.touches[1]];
      t.pinchStartDist = distance(a, b);
      t.pinchStartScale = scale;
      t.pinchCenterX = (a.clientX + b.clientX) / 2;
      t.pinchCenterY = (a.clientY + b.clientY) / 2;
      t.lastX = t.pinchCenterX;
      t.lastY = t.pinchCenterY;
    }
  };

  const handleDesktopTouchMove = (e: React.TouchEvent) => {
    if (controlMode === 'pointer') {
      handlePointerTouchMove(e);
      return;
    }
    const t = trackerRef.current;

    if (e.touches.length === 1) {
      const touch = e.touches[0];
      const dx = touch.clientX - t.lastX;
      const dy = touch.clientY - t.lastY;
      const totalMove = Math.hypot(touch.clientX - t.startX, touch.clientY - t.startY);

      if (totalMove > 8) {
        t.moved = true;
        if (t.longPressTimer) {
          clearTimeout(t.longPressTimer);
          t.longPressTimer = null;
        }
      }

      if (t.isDragging) {
        const pt = clientToNormalized(touch.clientX, touch.clientY);
        if (pt) {
          onSend({ type: 'mouse_drag_abs', button: 'left', x: pt.x, y: pt.y });
        }
      } else if (scale > 1.02 && t.moved) {
        // 放大状态下，单指拖拽平移画面
        setPan((prev) => ({ x: prev.x + dx, y: prev.y + dy }));
      } else if (t.moved) {
        // 未放大状态下，单指滑动实时移动光标
        const pt = clientToNormalized(touch.clientX, touch.clientY);
        if (pt) {
          onSend({ type: 'mouse_move_abs', x: pt.x, y: pt.y });
        }
      }

      t.lastX = touch.clientX;
      t.lastY = touch.clientY;
    } else if (e.touches.length === 2) {
      const [a, b] = [e.touches[0], e.touches[1]];
      const dist = distance(a, b);
      const centerX = (a.clientX + b.clientX) / 2;
      const centerY = (a.clientY + b.clientY) / 2;
      const distDelta = Math.abs(dist - t.pinchStartDist);

      if (distDelta > 18) {
        // 双指缩放画面
        const nextScale = Math.max(1, Math.min(3.5, t.pinchStartScale * (dist / Math.max(1, t.pinchStartDist))));
        setScale(nextScale);
        if (nextScale <= 1.02) {
          setPan({ x: 0, y: 0 });
        }
      } else {
        // 双指同向滑动 -> 发送 Mac 滚轮事件
        const scrollDx = Math.round((centerX - t.lastX) * 1.6);
        const scrollDy = Math.round((centerY - t.lastY) * 1.6);
        if (Math.abs(scrollDx) > 0 || Math.abs(scrollDy) > 0) {
          onSend({ type: 'scroll', dx: scrollDx, dy: scrollDy });
        }
      }

      t.lastX = centerX;
      t.lastY = centerY;
      t.moved = true;
    }
  };

  const handleDesktopTouchEnd = (e: React.TouchEvent) => {
    if (controlMode === 'pointer') {
      handlePointerTouchEnd(e);
      return;
    }
    const t = trackerRef.current;
    if (t.longPressTimer) {
      clearTimeout(t.longPressTimer);
      t.longPressTimer = null;
    }

    if (t.isDragging && e.touches.length === 0) {
      const pt = clientToNormalized(t.lastX, t.lastY);
      onSend({ type: 'mouse_up', button: 'left', x: pt?.x, y: pt?.y });
      t.isDragging = false;
    } else if (e.touches.length === 0 && !t.moved && t.maxFingers === 1) {
      const pt = clientToNormalized(t.startX, t.startY);
      if (pt) {
        const now = Date.now();
        const isDouble = now - t.lastTapTime < 280;
        t.lastTapTime = isDouble ? 0 : now;
        onSend({ type: 'mouse_click', button: 'left', clicks: isDouble ? 2 : 1, x: pt.x, y: pt.y });
        triggerRipple(t.startX, t.startY, false);
      }
    } else if (e.touches.length === 0 && !t.moved && t.maxFingers === 2) {
      // 双指轻点右键
      const pt = clientToNormalized(t.pinchCenterX, t.pinchCenterY);
      if (pt) {
        onSend({ type: 'mouse_click', button: 'right', clicks: 1, x: pt.x, y: pt.y });
        triggerRipple(t.pinchCenterX, t.pinchCenterY, true);
      }
    }

    t.fingerCount = e.touches.length;
    if (e.touches.length === 0) {
      t.maxFingers = 0;
    }
  };

  // ============================================================================
  // 2. 触控板相对光标手势（单指滑光标、轻点左键、双指轻点右键、双指滑动滚轮）
  // ============================================================================
  const handlePointerTouchStart = (e: React.TouchEvent) => {
    const t = trackerRef.current;
    t.fingerCount = e.touches.length;
    t.maxFingers = Math.max(t.maxFingers, e.touches.length);

    if (e.touches.length === 1) {
      const touch = e.touches[0];
      t.startTime = Date.now();
      t.startX = touch.clientX;
      t.startY = touch.clientY;
      t.lastX = touch.clientX;
      t.lastY = touch.clientY;
      t.moved = false;

      if (dragLock) {
        onSend({ type: 'mouse_down', button: 'left' });
        t.isDragging = true;
      }
    } else if (e.touches.length === 2) {
      const cx = (e.touches[0].clientX + e.touches[1].clientX) / 2;
      const cy = (e.touches[0].clientY + e.touches[1].clientY) / 2;
      t.lastX = cx;
      t.lastY = cy;
    }
  };

  const handlePointerTouchMove = (e: React.TouchEvent) => {
    const t = trackerRef.current;
    if (e.touches.length === 1) {
      const touch = e.touches[0];
      const dx = (touch.clientX - t.lastX) * sensitivity;
      const dy = (touch.clientY - t.lastY) * sensitivity;
      if (Math.hypot(touch.clientX - t.startX, touch.clientY - t.startY) > 5) {
        t.moved = true;
      }
      if (t.isDragging) {
        onSend({ type: 'mouse_drag_rel', button: 'left', dx, dy });
      } else {
        onSend({ type: 'mouse_move_rel', dx, dy });
      }
      t.lastX = touch.clientX;
      t.lastY = touch.clientY;
    } else if (e.touches.length === 2) {
      const cx = (e.touches[0].clientX + e.touches[1].clientX) / 2;
      const cy = (e.touches[0].clientY + e.touches[1].clientY) / 2;
      const dx = Math.round((cx - t.lastX) * 1.8);
      const dy = Math.round((cy - t.lastY) * 1.8);
      if (Math.abs(dx) > 0 || Math.abs(dy) > 0) {
        t.moved = true;
        onSend({ type: 'scroll', dx, dy });
      }
      t.lastX = cx;
      t.lastY = cy;
    }
  };

  const handlePointerTouchEnd = (e: React.TouchEvent) => {
    const t = trackerRef.current;
    if (t.isDragging && e.touches.length === 0) {
      onSend({ type: 'mouse_up', button: 'left' });
      t.isDragging = false;
    } else if (e.touches.length === 0 && !t.moved) {
      if (t.maxFingers === 1) {
        const now = Date.now();
        const isDouble = now - t.lastTapTime < 260;
        t.lastTapTime = isDouble ? 0 : now;
        onSend({ type: 'mouse_click', button: 'left', clicks: isDouble ? 2 : 1 });
      } else if (t.maxFingers === 2) {
        onSend({ type: 'mouse_click', button: 'right', clicks: 1 });
      }
    }
    t.fingerCount = e.touches.length;
    if (e.touches.length === 0) {
      t.maxFingers = 0;
    }
  };

  const applyQuality = (preset: QualityPreset) => {
    setQualityId(preset.id);
    onSend({
      type: 'set_stream_quality',
      fps: preset.fps,
      maxWidth: preset.maxWidth,
      quality: preset.quality,
    });
  };

  const resetZoom = () => {
    setScale(1);
    setPan({ x: 0, y: 0 });
  };

  return (
    <div className="workspace">
      {/* 顶部悬浮工具栏 */}
      <div className={`top-bar ${toolbarCollapsed ? 'collapsed' : ''}`}>
        {toolbarCollapsed ? (
          <button
            type="button"
            className="pill-btn"
            onClick={() => setToolbarCollapsed(false)}
            aria-label="展开工具栏"
          >
            <GripHorizontal size={18} />
          </button>
        ) : (
          <>
            <div className="top-left">
              <span className="status-dot" />
              <div className="top-meta">
                <div className="top-title">{deviceName}</div>
                <div className="top-sub">
                  {metrics.fps} fps · {metrics.rtt || '--'} ms
                </div>
              </div>
            </div>

            <div className="top-actions">
              <button
                type="button"
                className={`tool-btn ${controlMode === 'touch' ? 'active' : ''}`}
                onClick={() => setControlMode('touch')}
                title="直触画面"
              >
                <Hand size={17} />
              </button>
              <button
                type="button"
                className={`tool-btn ${controlMode === 'pointer' ? 'active' : ''}`}
                onClick={() => setControlMode('pointer')}
                title="画面+触控板光标"
              >
                <MousePointer2 size={17} />
              </button>
              <button
                type="button"
                className={`tool-btn ${controlMode === 'trackpad' ? 'active' : ''}`}
                onClick={() => setControlMode('trackpad')}
                title="纯触控板模式"
              >
                <Touchpad size={17} />
              </button>
              <button
                type="button"
                className={`tool-btn ${showKeyboard ? 'active' : ''}`}
                onClick={() => setShowKeyboard((v) => !v)}
                title="键盘与快捷键"
              >
                <Keyboard size={17} />
              </button>
              <button
                type="button"
                className="tool-btn"
                onClick={() => setShowSettings(true)}
                title="画质与设置"
              >
                <SlidersHorizontal size={17} />
              </button>
              <button
                type="button"
                className="tool-btn"
                onClick={() => setToolbarCollapsed(true)}
                title="收起顶栏"
              >
                <GripHorizontal size={17} />
              </button>
              <button type="button" className="tool-btn danger" onClick={onDisconnect} title="断开连接">
                <LogOut size={17} />
              </button>
            </div>
          </>
        )}
      </div>

      {/* 主交互区 */}
      <div className="stage">
        {hostError && <div className="host-toast">{hostError}</div>}

        {controlMode === 'trackpad' ? (
          <div className="pure-trackpad-wrap">
            <div
              className="trackpad-surface"
              onTouchStart={handlePointerTouchStart}
              onTouchMove={handlePointerTouchMove}
              onTouchEnd={handlePointerTouchEnd}
            >
              <div className="trackpad-hint">
                <Touchpad size={34} opacity={0.35} />
                <p>单指滑动移动光标 · 轻点左键 · 双指轻点右键 · 双指滑动滚轮</p>
              </div>
            </div>
            <div className="trackpad-buttons">
              <button
                type="button"
                className="tp-btn"
                onClick={() => onSend({ type: 'mouse_click', button: 'left', clicks: 1 })}
              >
                左键
              </button>
              <button
                type="button"
                className={`tp-btn ${dragLock ? 'active' : ''}`}
                onClick={() => setDragLock((v) => !v)}
              >
                {dragLock ? '拖动中' : '按住拖动'}
              </button>
              <button
                type="button"
                className="tp-btn"
                onClick={() => onSend({ type: 'mouse_click', button: 'right', clicks: 1 })}
              >
                右键
              </button>
            </div>
          </div>
        ) : (
          <div
            className="desktop-viewport"
            onTouchStart={handleDesktopTouchStart}
            onTouchMove={handleDesktopTouchMove}
            onTouchEnd={handleDesktopTouchEnd}
          >
            {frameUrl ? (
              <img
                ref={imgRef}
                src={frameUrl}
                alt="Mac Desktop"
                className="desktop-image"
                draggable={false}
                style={{
                  transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${scale})`,
                }}
              />
            ) : (
              <div className="waiting-frame">
                <div className="spinner" />
                <p>正在接收 Mac 屏幕画面...</p>
                <span>如果长时间黑屏，请在 Mac 上开启「屏幕录制」权限</span>
              </div>
            )}

            {ripple && (
              <div
                key={ripple.key}
                className={`touch-ripple ${ripple.right ? 'right' : ''}`}
                style={{ left: ripple.x, top: ripple.y }}
              />
            )}

            {/* 右下角快捷辅助胶囊（拖动锁定 & 缩放复位） */}
            <div className="floating-helpers">
              <button
                type="button"
                className={`mini-pill ${dragLock ? 'active' : ''}`}
                onClick={() => setDragLock((v) => !v)}
              >
                {dragLock ? '拖动: 开' : '拖动'}
              </button>
              {scale > 1.05 && (
                <button type="button" className="mini-pill" onClick={resetZoom}>
                  <RotateCcw size={13} />
                  <span>{Math.round(scale * 100)}%</span>
                </button>
              )}
              {controlMode === 'touch' && scale <= 1.05 && (
                <button type="button" className="mini-pill" onClick={() => setScale(1.8)}>
                  <ZoomIn size={13} />
                  <span>放大</span>
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* 底部键盘与 Mac 快捷键面板 */}
      {showKeyboard && (
        <KeyboardPanel
          onKeyPress={(key, modifiers) => onSend({ type: 'key_press', key, modifiers })}
          onTypeText={(text) => onSend({ type: 'type_text', text })}
          onClose={() => setShowKeyboard(false)}
        />
      )}

      {/* 画质与灵敏度设置弹窗 */}
      {showSettings && (
        <div className="sheet-backdrop" onClick={() => setShowSettings(false)}>
          <div className="sheet" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-header">
              <h3>操控与画质设置</h3>
              <button type="button" className="icon-ghost-btn" onClick={() => setShowSettings(false)}>
                <X size={18} />
              </button>
            </div>

            <div className="sheet-section">
              <div className="sheet-label">画面清晰度与帧率</div>
              <div className="preset-grid">
                {QUALITY_PRESETS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className={`preset-card ${qualityId === p.id ? 'active' : ''}`}
                    onClick={() => applyQuality(p)}
                  >
                    <strong>{p.label}</strong>
                    <span>{p.desc}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="sheet-section">
              <div className="sheet-label">
                触控板光标灵敏度: <strong>{sensitivity.toFixed(1)}x</strong>
              </div>
              <input
                type="range"
                min="0.8"
                max="3.0"
                step="0.1"
                value={sensitivity}
                onChange={(e) => setSensitivity(Number(e.target.value))}
                className="range-slider"
              />
            </div>

            <div className="sheet-section info-box">
              <div>Mac 分辨率: {hostInfo.displayWidth} × {hostInfo.displayHeight}</div>
              <div>推流分辨率: {hostInfo.streamWidth || '--'} × {hostInfo.streamHeight || '--'}</div>
              <div>当前延迟: {metrics.rtt || '--'} ms · 帧率: {metrics.fps} fps</div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
