import React, { useState } from 'react';
import {
  Send,
  ArrowUp,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  Delete,
  CornerDownLeft,
  X,
} from 'lucide-react';

interface Props {
  onKeyPress: (key: string, modifiers?: string[]) => void;
  onTypeText: (text: string) => void;
  onClose: () => void;
}

const MODIFIERS = [
  { id: 'cmd', label: '⌘ Cmd' },
  { id: 'ctrl', label: '⌃ Ctrl' },
  { id: 'alt', label: '⌥ Opt' },
  { id: 'shift', label: '⇧ Shift' },
];

const QUICK_SHORTCUTS: Array<{ label: string; key: string; modifiers: string[] }> = [
  { label: '⌘C 复制', key: 'c', modifiers: ['cmd'] },
  { label: '⌘V 粘贴', key: 'v', modifiers: ['cmd'] },
  { label: '⌘X 剪切', key: 'x', modifiers: ['cmd'] },
  { label: '⌘Z 撤销', key: 'z', modifiers: ['cmd'] },
  { label: '⌘A 全选', key: 'a', modifiers: ['cmd'] },
  { label: '⌘S 保存', key: 's', modifiers: ['cmd'] },
  { label: '⌘Tab 切应用', key: 'tab', modifiers: ['cmd'] },
  { label: '⌘Space 搜索', key: 'space', modifiers: ['cmd'] },
  { label: '⌘W 关窗口', key: 'w', modifiers: ['cmd'] },
  { label: '⌘Q 退出', key: 'q', modifiers: ['cmd'] },
];

const KEY_ROWS = [
  ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'],
  ['q', 'w', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p'],
  ['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l'],
  ['z', 'x', 'c', 'v', 'b', 'n', 'm', ',', '.', '/'],
];

export const KeyboardPanel: React.FC<Props> = ({ onKeyPress, onTypeText, onClose }) => {
  const [text, setText] = useState('');
  const [activeMods, setActiveMods] = useState<string[]>([]);
  const [tab, setTab] = useState<'shortcuts' | 'keys'>('shortcuts');

  const toggleMod = (id: string) => {
    setActiveMods((prev) => (prev.includes(id) ? prev.filter((m) => m !== id) : [...prev, id]));
  };

  const sendKey = (key: string, explicitMods?: string[]) => {
    const mods = explicitMods ?? activeMods;
    onKeyPress(key, mods);
    if (!explicitMods && activeMods.length > 0) {
      setActiveMods([]);
    }
  };

  const handleSendText = (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!text) return;
    onTypeText(text);
    setText('');
  };

  return (
    <div className="kb-panel">
      <div className="kb-header">
        <div className="kb-tabs">
          <button
            type="button"
            className={tab === 'shortcuts' ? 'active' : ''}
            onClick={() => setTab('shortcuts')}
          >
            常用快捷键
          </button>
          <button
            type="button"
            className={tab === 'keys' ? 'active' : ''}
            onClick={() => setTab('keys')}
          >
            完整按键
          </button>
        </div>
        <button type="button" className="icon-ghost-btn" onClick={onClose} aria-label="收起键盘">
          <X size={18} />
        </button>
      </div>

      {/* 中文/英文直发输入框：调用手机系统输入法 */}
      <form className="kb-text-bar" onSubmit={handleSendText}>
        <input
          type="text"
          placeholder="输入中文或英文，点右侧发送到 Mac..."
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <button type="submit" className="kb-send-btn" disabled={!text}>
          <Send size={16} />
          <span>发送</span>
        </button>
      </form>

      {/* 修饰键栏 */}
      <div className="kb-mod-row">
        {MODIFIERS.map((m) => (
          <button
            key={m.id}
            type="button"
            className={`kb-key mod ${activeMods.includes(m.id) ? 'active' : ''}`}
            onClick={() => toggleMod(m.id)}
          >
            {m.label}
          </button>
        ))}
        <button type="button" className="kb-key" onClick={() => sendKey('esc')}>
          Esc
        </button>
        <button type="button" className="kb-key" onClick={() => sendKey('tab')}>
          Tab
        </button>
      </div>

      {tab === 'shortcuts' ? (
        <div className="kb-shortcuts-grid">
          {QUICK_SHORTCUTS.map((sc) => (
            <button
              key={sc.label}
              type="button"
              className="kb-shortcut-btn"
              onClick={() => sendKey(sc.key, sc.modifiers)}
            >
              {sc.label}
            </button>
          ))}
        </div>
      ) : (
        <div className="kb-full-keys">
          {KEY_ROWS.map((row, idx) => (
            <div key={idx} className="kb-key-row">
              {row.map((k) => (
                <button key={k} type="button" className="kb-key char" onClick={() => sendKey(k)}>
                  {activeMods.includes('shift') ? k.toUpperCase() : k}
                </button>
              ))}
            </div>
          ))}
        </div>
      )}

      {/* 底部功能键 + 方向键 */}
      <div className="kb-bottom-row">
        <button type="button" className="kb-key wide" onClick={() => sendKey('space')}>
          Space
        </button>
        <button type="button" className="kb-key" onClick={() => sendKey('backspace')} aria-label="退格">
          <Delete size={16} />
        </button>
        <button type="button" className="kb-key primary" onClick={() => sendKey('enter')} aria-label="回车">
          <CornerDownLeft size={16} />
        </button>
        <div className="kb-arrows">
          <button type="button" className="kb-key arrow" onClick={() => sendKey('left')}>
            <ArrowLeft size={15} />
          </button>
          <button type="button" className="kb-key arrow" onClick={() => sendKey('up')}>
            <ArrowUp size={15} />
          </button>
          <button type="button" className="kb-key arrow" onClick={() => sendKey('down')}>
            <ArrowDown size={15} />
          </button>
          <button type="button" className="kb-key arrow" onClick={() => sendKey('right')}>
            <ArrowRight size={15} />
          </button>
        </div>
      </div>
    </div>
  );
};
