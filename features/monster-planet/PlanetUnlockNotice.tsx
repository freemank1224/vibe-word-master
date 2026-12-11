import './planet-unlock.css';

export function PlanetUnlockNotice({ dot, count, isZh }: { dot: string; count: number; isZh: boolean }) {
  return <div className="mp-unlock-notice" role="status">
    <span className="mp-unlock-star" aria-hidden="true">✦</span>
    <div><strong>{isZh ? '新领地已点亮' : 'Territory unlocked'}</strong>
      <small>{dot}{count > 1 && (isZh ? ` · 共 ${count} 处` : ` · ${count} new dots`)}</small></div>
  </div>;
}
