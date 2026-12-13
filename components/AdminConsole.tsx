import React, { useCallback, useState, useEffect, useRef } from 'react';
import { adminService, type AdminStats } from '../services/adminService';
import { AISettings, AEServiceProvider, AITask } from '../services/ai/settings';
import { useLanguage } from '../contexts/LanguageContext';
import { AdminRegistrationPanel } from './AdminRegistrationPanel';
import { HoverTranslationText } from './HoverTranslationText';
import { ImageBackfillPanel } from './ImageBackfillPanel';

const PANEL_STYLE: React.CSSProperties = {
  position: 'fixed',
  top: '50px',
  right: '50px',
  width: '650px',
  height: '80vh',
  backgroundColor: '#1a1a1a',
  color: '#e0e0e0',
  borderRadius: '12px',
  boxShadow: '0 8px 32px rgba(0,0,0,0.5)',
  zIndex: 9999,
  display: 'flex',
  flexDirection: 'column',
  fontFamily: 'monospace',
  overflow: 'hidden',
  border: '1px solid #333'
};

const HEADER_STYLE: React.CSSProperties = {
  padding: '16px',
  borderBottom: '1px solid #333',
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'center',
  backgroundColor: '#252525'
};

const CONTENT_STYLE: React.CSSProperties = {
  flex: 1,
  overflowY: 'auto',
  padding: '16px',
};

const LOG_STYLE: React.CSSProperties = {
  marginTop: '16px',
  padding: '10px',
  backgroundColor: '#000',
  borderRadius: '4px',
  height: '200px',
  overflowY: 'scroll',
  fontSize: '11px',
  whiteSpace: 'pre-wrap'
};

const BUTTON_STYLE: React.CSSProperties = {
  padding: '8px 16px',
  borderRadius: '4px',
  border: 'none',
  cursor: 'pointer',
  marginRight: '8px',
  fontWeight: 'bold',
  backgroundColor: '#4a90e2',
  color: 'white'
};

const INPUT_STYLE: React.CSSProperties = {
  width: '100%',
  padding: '8px',
  marginBottom: '10px',
  backgroundColor: '#333',
  border: '1px solid #555',
  color: 'white',
  borderRadius: '4px'
};

const TAB_BUTTON_STYLE = (active: boolean): React.CSSProperties => ({
  ...BUTTON_STYLE,
  background: active ? '#333' : 'transparent',
  margin: 0,
  borderRadius: 0,
  borderBottom: active ? '2px solid #4a90e2' : 'none',
  flex: 1,
});

const ADMIN_TABS = [
  ['dashboard', '概览', 'Overview'],
  ['registrations', '注册用户', 'Registered users'],
  ['text', '普通文本', 'Text settings'],
] as const;
type AdminTab = typeof ADMIN_TABS[number][0];

const formatBytes = (bytes: number): string => {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unitIndex = 0;

  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }

  return `${value >= 100 ? value.toFixed(0) : value.toFixed(1)} ${units[unitIndex]}`;
};

// ----------------------------------------------------------------
// Password gate for the whole Admin Console.
// The panel is already restricted to the super-admin email in App.tsx; this
// adds a second factor verified server-side against the
// SCENE_ADMIN_PANEL_PASSWORD Edge Secret (admin-verify function). Until the
// correct password is supplied, NO settings tabs are rendered. A successful
// unlock is cached in sessionStorage so re-opening the panel in the same
// browser tab doesn't re-prompt (a new tab/window re-locks).
// ----------------------------------------------------------------
const SESSION_UNLOCK_KEY = 'vibe-word-admin-unlocked';

const AdminPanelLock: React.FC<{ onUnlocked: () => void }> = ({ onUnlocked }) => {
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password || busy) return;
    setBusy(true);
    setError(null);
    const { ok, error: verifyError } = await adminService.verifyPanelPassword(password);
    setBusy(false);
    if (ok) {
      try { sessionStorage.setItem(SESSION_UNLOCK_KEY, 'true'); } catch { /* private mode */ }
      setPassword('');
      onUnlocked();
    } else {
      setError(verifyError || '密码错误，请重试。');
    }
  };

  return (
    <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <form onSubmit={submit} style={{ width: '320px', textAlign: 'center' }}>
        <div style={{ fontSize: '34px', marginBottom: '6px' }}>🔒</div>
        <div style={{ fontSize: '14px', color: '#ccc', marginBottom: '16px' }}>
          <HoverTranslationText text="Admin panel password" translation="请输入管理面板密码" />
        </div>
        <input
          type="password"
          autoFocus
          autoComplete="off"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="Password"
          style={INPUT_STYLE}
          disabled={busy}
        />
        {error && <div style={{ color: '#FF8A8A', fontSize: '12px', marginBottom: '10px' }}>{error}</div>}
        <button type="submit" style={{ ...BUTTON_STYLE, width: '100%', opacity: busy ? 0.6 : 1 }} disabled={busy}>
          {busy ? '验证中…' : '解锁'}
        </button>
        <div style={{ fontSize: '11px', color: '#777', marginTop: '14px', lineHeight: 1.5 }}>
          密码由服务端校验（Edge Secret <code>SCENE_ADMIN_PANEL_PASSWORD</code>），不在前端保存。
        </div>
      </form>
    </div>
  );
};

export const AdminConsole: React.FC<{ onClose: () => void, onDataChange?: () => void }> = ({ onClose, onDataChange }) => {
  const { isZh } = useLanguage();
  const [activeTab, setActiveTab] = useState<AdminTab>('dashboard');
  const [unlocked, setUnlocked] = useState<boolean>(() => {
    try { return sessionStorage.getItem(SESSION_UNLOCK_KEY) === 'true'; } catch { return false; }
  });
  const [logs, setLogs] = useState<string[]>([]);
  const [stats, setStats] = useState<AdminStats | null>(null);
  
  const statsRequest = useRef(0);
  const [statsLoading, setStatsLoading] = useState(false);
  const [statsFailed, setStatsFailed] = useState(false);
  const logEndRef = useRef<HTMLDivElement>(null);

  const addLog = (msg: string) => {
    setLogs(prev => [...prev.slice(-100), `[${new Date().toLocaleTimeString()}] ${msg}`]);
  };

  useEffect(() => {
    if (logs.length > 0) logEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [logs]);

  const loadStats = useCallback(async () => {
    const request = ++statsRequest.current;
    setStatsLoading(true);
    setStatsFailed(false);
    try {
      const next = await adminService.getStats();
      if (request === statsRequest.current) setStats(next);
    } catch {
      if (request === statsRequest.current) setStatsFailed(true);
    } finally {
      if (request === statsRequest.current) setStatsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (unlocked && activeTab === 'dashboard') void loadStats();
  }, [activeTab, loadStats, unlocked]);

  const handleClear = async () => {
    if (!confirm("DANGER: This will delete ALL images for the current user. Are you sure?")) return;
    try {
      addLog("Starting Cleanup...");
      await adminService.clearAllImages((msg) => addLog(msg));
      loadStats();
      onDataChange?.();
    } catch (e: any) {
      addLog(`Error: ${e.message}`);
    }
  };

  const moveTab = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const current = ADMIN_TABS.findIndex(([tab]) => tab === activeTab);
    const last = ADMIN_TABS.length - 1;
    let next: number;
    switch (event.key) {
      case 'ArrowLeft': next = current === 0 ? last : current - 1; break;
      case 'ArrowRight': next = current === last ? 0 : current + 1; break;
      case 'Home': next = 0; break;
      case 'End': next = last; break;
      default: return;
    }
    event.preventDefault();
    setActiveTab(ADMIN_TABS[next][0]);
    event.currentTarget.querySelectorAll<HTMLButtonElement>('button[role="tab"]')[next]?.focus();
  };

  return (
    <div style={PANEL_STYLE}>
      <div style={HEADER_STYLE}>
        <h3>🛠️ <HoverTranslationText text="Vibe Admin Console" translation="Vibe 管理控制台" /></h3>
        <button onClick={onClose} style={{ background: 'transparent', border: 'none', color: '#888', cursor: 'pointer', fontSize: '20px' }}>×</button>
      </div>

      {!unlocked ? (
        <AdminPanelLock onUnlocked={() => setUnlocked(true)} />
      ) : (
        <>
      <div role="tablist" aria-label={isZh ? '管理员控制台' : 'Admin console'} onKeyDown={moveTab} style={{ display: 'flex', borderBottom: '1px solid #333' }}>
        {ADMIN_TABS.map(([tab, zh, en]) => (
          <button
            key={tab}
            id={`admin-tab-${tab}`}
            type="button"
            role="tab"
            aria-selected={activeTab === tab}
            aria-controls="admin-console-content"
            tabIndex={activeTab === tab ? 0 : -1}
            style={TAB_BUTTON_STYLE(activeTab === tab)}
            onClick={() => setActiveTab(tab)}
          >
            {isZh ? zh : en}
          </button>
        ))}
      </div>

      <div id="admin-console-content" role="tabpanel" aria-labelledby={`admin-tab-${activeTab}`} style={CONTENT_STYLE}>
        {activeTab === 'dashboard' && (
          <>
            <ImageBackfillPanel onSettled={loadStats} />
            {(statsLoading || statsFailed || (stats && Object.values(stats).includes(null))) && (
              <div role="status" style={{ marginBottom: 12, fontSize: 13 }}>
                {statsLoading ? (isZh ? '正在更新统计…' : 'Updating statistics…')
                  : statsFailed ? (isZh ? '统计更新失败。' : 'Statistics refresh failed.')
                    : (isZh ? '部分统计暂不可用，已标为 —。' : 'Unavailable metrics are shown as —.')}
                {statsFailed && stats && (isZh ? '当前显示上次结果。' : ' Showing previous results.')}
                {!statsLoading && <button style={{ ...BUTTON_STYLE, marginLeft: 10 }} onClick={loadStats}>
                  {isZh ? '重试' : 'Retry'}
                </button>}
              </div>
            )}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px', marginBottom: '20px' }}>
              <div style={{ background: '#252525', padding: '10px', borderRadius: '8px' }}>
                <div style={{ fontSize: '12px', color: '#888' }}><HoverTranslationText text="Active Unique Words" translation="活跃去重总词库" /></div>
                <div style={{ fontSize: '24px' }}>{stats?.totalWords ?? '—'}</div>
              </div>
              <div style={{ background: '#252525', padding: '10px', borderRadius: '8px' }}>
                <div style={{ fontSize: '12px', color: '#888' }}><HoverTranslationText text="Image Coverage" translation="图像覆盖率（基于活跃去重词库）" /></div>
                <div style={{ fontSize: '24px' }}>{stats?.imageCoverageRate == null ? '—' : <>{stats.imageCoverageRate.toFixed(1)}% <span style={{fontSize: '12px'}}>({stats.wordsWithImages ?? '—'} imgs)</span></>}</div>
              </div>
              <div style={{ background: '#252525', padding: '10px', borderRadius: '8px' }}>
                <div style={{ fontSize: '12px', color: '#888' }}><HoverTranslationText text="Audio Coverage" translation="语音覆盖率（基于活跃去重词库）" /></div>
                <div style={{ fontSize: '24px' }}>{stats?.pronunciationCoverageRate == null ? '—' : <>{stats.pronunciationCoverageRate.toFixed(1)}% <span style={{fontSize: '12px'}}>({stats.wordsWithPronunciations ?? '—'} audios)</span></>}</div>
              </div>
              <div style={{ background: '#252525', padding: '10px', borderRadius: '8px' }}>
                <div style={{ fontSize: '12px', color: '#888' }}><HoverTranslationText text="Registered Users" translation="注册总人数" /></div>
                <div style={{ fontSize: '24px' }}>{stats?.totalUsers?.toLocaleString(isZh ? 'zh-CN' : 'en-US') ?? '—'}</div>
              </div>
              <div style={{ background: '#252525', padding: '10px', borderRadius: '8px' }}>
                <div style={{ fontSize: '12px', color: '#888' }}><HoverTranslationText text="Image Storage" translation="图片存储占用（vocab-images 存储桶实际占用）" /></div>
                <div style={{ fontSize: '24px' }}>{stats?.imageStorageBytes == null ? '—' : formatBytes(stats.imageStorageBytes)}</div>
                <div style={{ fontSize: '12px', color: '#9a9a9a', marginTop: '4px' }}>
                  {stats?.imageObjectCount != null && stats.averageImageBytes != null &&
                    <>{stats.imageObjectCount} files · avg {formatBytes(stats.averageImageBytes)}</>}
                </div>
              </div>
            </div>

            <div style={{ background: '#202020', border: '1px solid #333', borderRadius: '8px', padding: '10px 12px', marginBottom: '16px', fontSize: '12px', color: '#bdbdbd', lineHeight: 1.6 }}>
              <HoverTranslationText
                text="Word coverage is calculated from the active deduplicated global word set. Words no longer referenced by any user are removed from the shared pronunciation and meaning libraries."
                translation="词库覆盖率以活跃去重总词库为基准。只要某个单词不再被任何用户引用，它就会从共享语音库和中文释义库中自动移除。"
              />
            </div>

            <div style={{ background: '#202020', border: '1px solid #333', borderRadius: '8px', padding: '10px 12px', marginBottom: '16px', fontSize: '12px', color: '#bdbdbd', lineHeight: 1.6 }}>
              <HoverTranslationText
                text="Image Storage reflects the actual usage of the vocab-images bucket. This metric is not deduplicated by active words, so it can reveal leftover or orphaned files."
                translation="图片存储占用统计的是 vocab-images 存储桶的实际文件体积，不按活跃词库去重，因此能反映残留文件或孤儿文件带来的真实占用。"
              />
            </div>

            <div style={{ marginBottom: '20px' }}>
              <button style={{...BUTTON_STYLE, backgroundColor: '#f44336'}} onClick={handleClear}>清空图片</button>
            </div>
            
            <div style={LOG_STYLE}>
              {logs.map((l, i) => <div key={i}>{l}</div>)}
              <div ref={logEndRef} />
            </div>
          </>
        )}

        {activeTab === 'registrations' && <AdminRegistrationPanel />}
        {activeTab === 'text' && <TaskSettingsPanel task="TEXT" title="普通文本思考配置" onLog={addLog} />}
      </div>
        </>
      )}
    </div>
  );
};

const TaskSettingsPanel: React.FC<{ task: AITask, title: string, onLog: (m: string) => void }> = ({ task, title, onLog }) => {
  const [provider, setProvider] = useState<AEServiceProvider>(AISettings.getTaskProvider(task));
  const [config, setConfig] = useState(AISettings.getConfig(provider, task));

  useEffect(() => {
    setConfig(AISettings.getConfig(provider, task));
  }, [provider, task]);

  const handleSave = () => {
    AISettings.setTaskProvider(task, provider);
    AISettings.setConfig(provider, config, task);
    onLog(`Saved ${task} settings.`);
    alert(`已保存 ${title}！`);
  };

  const handleReset = () => {
    if (confirm("清空当前任务的所有配置？")) {
      AISettings.setConfig(provider, { apiKey: '', endpoint: '', modelName: '' }, task);
      setConfig({ apiKey: '', endpoint: '', modelName: '' });
      onLog(`Reset ${task} settings.`);
    }
  };

  return (
    <div style={{ maxWidth: '400px', margin: '0 auto' }}>
      <h4 style={{ marginBottom: '16px' }}>{title}</h4>
      <p style={{ fontSize: '11px', color: '#aaa', marginBottom: '20px' }}>
        配置此任务专用的 AI 密钥。若为空则回退到系统默认或全局配置。
      </p>

      <label style={{ display: 'block', marginBottom: '8px', fontSize: '12px' }}>AI 服务商</label>
      <select 
        style={{ ...INPUT_STYLE }} 
        value={provider} 
        onChange={(e) => setProvider(e.target.value as AEServiceProvider)}
      >
        <option value="gemini">Gemini (Google)</option>
        <option value="openai">OpenAI (或 兼容 API)</option>
        <option value="custom">大模型 (如 智谱AI, 深度求索)</option>
      </select>

      <label style={{ display: 'block', marginBottom: '8px', fontSize: '12px' }}>API Key</label>
      <input 
        type="password" 
        style={INPUT_STYLE} 
        placeholder="sk-..." 
        value={config.apiKey}
        onChange={e => setConfig({ ...config, apiKey: e.target.value })}
      />

      <label style={{ display: 'block', marginBottom: '8px', fontSize: '12px' }}>Endpoint URL (可选)</label>
      <input 
        type="text" 
        style={INPUT_STYLE} 
        placeholder={provider === 'openai' ? "https://api.openai.com/v1" : "API 接口地址"} 
        value={config.endpoint}
        onChange={e => setConfig({ ...config, endpoint: e.target.value })}
      />
      
      <label style={{ display: 'block', marginBottom: '8px', fontSize: '12px' }}>模型名称 (可选)</label>
      <input 
        type="text" 
        style={INPUT_STYLE} 
        placeholder={task === 'IMAGE_GEN' ? "dall-e-3" : "gpt-4o"} 
        value={config.modelName}
        onChange={e => setConfig({ ...config, modelName: e.target.value })}
      />

      <div style={{ marginTop: '20px', display: 'flex', gap: '10px' }}>
        <button style={{ ...BUTTON_STYLE, flex: 1 }} onClick={handleSave}>保存配置</button>
        <button style={{ ...BUTTON_STYLE, backgroundColor: '#666' }} onClick={handleReset}>清空</button>
      </div>
    </div>
  );
};
