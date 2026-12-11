import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { formatPlanetArea, type PlanetOwner } from './planetOwners';
import { recentClaimWindow } from './planetClaimHistory';
import type { PlanetOwnerStats } from './planetCloudTypes';

export type LoadPlanetProfile = (ownerId: string) => Promise<PlanetOwnerStats>;

interface Props {
  dot: string;
  owner: PlanetOwner;
  holdings: number;
  isZh: boolean;
  acquiredAt?: number;
  mini: boolean;
  loadStats?: LoadPlanetProfile;
  learningScore?: number;
  onClose: () => void;
  onChallenge?: () => void;
}

export function PlanetOwnerProfile({ dot, owner, holdings, isZh, acquiredAt, mini, loadStats, learningScore, onClose, onChallenge }: Props) {
  const heading = useId();
  const name = isZh ? owner.nameZh : owner.nameEn;
  const closeRef = useRef<HTMLButtonElement>(null);
  const [attempt, setAttempt] = useState(0);
  const [stats, setStats] = useState<PlanetOwnerStats>();
  const [failed, setFailed] = useState(false);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!acquiredAt) return;
    const current = Date.now();
    setNow(current);
    const remaining = acquiredAt + recentClaimWindow - current;
    if (remaining <= 0) return;
    const timer = window.setTimeout(() => setNow(Date.now()), remaining + 1);
    return () => window.clearTimeout(timer);
  }, [acquiredAt]);
  const recent = acquiredAt !== undefined && acquiredAt <= now && now < acquiredAt + recentClaimWindow;
  useLayoutEffect(() => { closeRef.current?.focus({ preventScroll: true }); }, []);
  useEffect(() => {
    if (!loadStats) return;
    let current = true;
    setStats(undefined);
    setFailed(false);
    loadStats(owner.id).then(result => { if (current) setStats(result); })
      .catch(() => { if (current) setFailed(true); });
    return () => { current = false; };
  }, [owner.id, loadStats, attempt]);
  const numbers = Intl.NumberFormat(isZh ? 'zh-CN' : 'en');
  const metrics = [
    [isZh ? '金币' : 'Coins', stats?.coins],
    [isZh ? '词库单词' : 'Words saved', stats?.wordCount],
    [isZh ? '总积分' : 'Total points', stats?.totalScore],
  ] as const;
  return <section className={'mp-owner-profile' + (mini ? ' mp-owner-profile--mini' : '')} role="dialog" aria-labelledby={heading}
    style={{ '--mp-owner-color': owner.color } as CSSProperties}>
    <div className="mp-profile-top"><span>{isZh ? '领主档案' : 'LORD PROFILE'}</span>
      <button type="button" ref={closeRef} aria-label={isZh ? '关闭领主档案' : 'Close lord profile'} onClick={onClose}>×</button></div>
    <h4 id={heading}><i aria-hidden="true"/>{name}</h4>
    <div className="mp-profile-land"><span>{dot}</span>{recent && <b>{isZh ? '24 小时内解锁' : 'New in 24h'}</b>}</div>
    {loadStats && <div aria-live="polite" aria-busy={!stats && !failed}>
      {failed ? <p className="mp-profile-error">{isZh ? '暂时无法读取资料' : 'Couldn’t load stats'}
        <button type="button" onClick={() => setAttempt(n => n + 1)}>{isZh ? '重试' : 'Retry'}</button></p>
      : <dl className="mp-profile-metrics">{metrics.map(([label, value]) =>
        <div key={label}><dt>{label}</dt><dd>{value === undefined ? '…' : numbers.format(value)}</dd></div>
      )}</dl>}
    </div>}
    {!loadStats && learningScore !== undefined && <p className="mp-profile-share">{isZh ? '学习积分 ' : 'Learning points '}
      <strong>{numbers.format(learningScore)}</strong></p>}
    <p className="mp-profile-share">{isZh ? '占领 ' : 'Owns '}<strong>{numbers.format(holdings)}</strong>
      {isZh ? ' 块领地' : (holdings === 1 ? ' plot' : ' plots')}<span> · {formatPlanetArea(holdings)}</span></p>
    {onChallenge && <button type="button" className="mp-profile-challenge" onClick={onChallenge}>
      {isZh ? '挑战这块领地' : 'Challenge for this plot'} <span aria-hidden="true">↗</span></button>}
  </section>;
}
