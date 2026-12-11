import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { PlanetActivity, PlanetActivityChannel, PlanetTerritoryEvent } from './planetCloudTypes';
import { formatPlanetArea } from './planetOwners';
import type { SharedPlanet } from './useSharedPlanet';
import './planet-activity-inbox.css';

type Props = {
  shared: SharedPlanet;
  placement: 'card' | 'detail';
  isZh: boolean;
  active: boolean;
  onRanking: () => void;
};
type View = {
  channel: PlanetActivityChannel;
  entries: PlanetTerritoryEvent[];
  unread: boolean;
  readError: boolean;
  sequence: number;
};

const formatters = {
  zh: new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Asia/Shanghai' }),
  en: new Intl.DateTimeFormat('en-GB', { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Asia/Shanghai' }),
};
const shortCount = (n: number) => n > 99 ? '99+' : String(n);

function SignalIcon({ warning = false }: { warning?: boolean }) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {warning ? <>
      <path d="M10.4 4.2a1.85 1.85 0 0 1 3.2 0l7.25 12.6a1.85 1.85 0 0 1-1.6 2.8H4.75a1.85 1.85 0 0 1-1.6-2.8z" />
      <path d="M12 8.4v4.7m0 3.05v.1" />
    </> : <>
      <circle cx="12" cy="9.5" r="1.4" fill="currentColor" stroke="none" />
      <path d="M9 5.8a4.9 4.9 0 0 0 0 7.4m6-7.4a4.9 4.9 0 0 1 0 7.4M6.3 3.2a8.4 8.4 0 0 0 0 12.6m11.4-12.6a8.4 8.4 0 0 1 0 12.6M12 13.4l-2.9 6.8h5.8z" />
    </>}
  </svg>;
}

export function PlanetActivityEntries({ entries, channel, isZh }: { entries: PlanetTerritoryEvent[]; channel: PlanetActivityChannel; isZh: boolean }) {
  const losses = channel === 'losses';
  if (!entries.length) return <p className="mp-activity-empty">{losses
    ? (isZh ? '暂无失地记录' : 'No territory losses.')
    : (isZh ? '还没有领地解锁记录' : 'No territory unlocks yet.')}</p>;
  return <ol className="mp-activity-entries" data-channel={channel}>
    {entries.map(item => <li key={item.id}>
      <p><bdi>{item.ownerName}</bdi>{losses
        ? (isZh ? ' 夺走了你的领地 ' : ' took your territory at ')
        : item.cause === 'duel' ? (isZh ? ' 在对决中夺取了 ' : ' won a duel for ')
        : (isZh ? ' 点亮了领地 ' : ' unlocked ')}<code>{item.dot}</code></p>
      {losses && item.beforeCount != null && item.afterCount != null && <div className="mp-activity-share">
        {isZh ? '我的陆地占比' : 'Your land share'} <span>{formatPlanetArea(item.beforeCount)} → <strong>{formatPlanetArea(item.afterCount)}</strong></span>
      </div>}
      <time dateTime={item.occurredAt}>{formatters[isZh ? 'zh' : 'en'].format(new Date(item.occurredAt))} {isZh ? '北京时间' : 'UTC+8'}</time>
    </li>)}
  </ol>;
}

function ChannelHistory({ view, isZh, loadPage }: {
  view: View;
  isZh: boolean;
  loadPage: SharedPlanet['activityPage'];
}) {
  const [entries, setEntries] = useState(view.entries);
  const [hasMore, setHasMore] = useState(entries.length >= 30);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const loadMore = async () => {
    if (loading || !hasMore) return;
    setLoading(true);
    setFailed(false);
    try {
      const page = await loadPage(view.channel, entries[entries.length - 1].id);
      setEntries(previous => [...previous, ...page]);
      setHasMore(page.length >= 30);
      if (page.length < 30 && list.current?.contains(document.activeElement)) list.current.focus({ preventScroll: true });
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  };
  return <div className="mp-activity-scroll" ref={list} tabIndex={0} role="region" aria-label={view.channel === 'losses'
    ? (isZh ? '我的失地记录' : 'Your territory losses') : (isZh ? '全服领地记录' : 'Planet-wide territory history')}>
    <PlanetActivityEntries entries={entries} channel={view.channel} isZh={isZh} />
    {hasMore && <button type="button" className="mp-activity-more" aria-disabled={loading} onClick={loadMore}>
      {loading ? (isZh ? '正在加载…' : 'Loading…') : failed ? (isZh ? '加载失败，重试' : 'Load failed · retry') : (isZh ? '查看更早记录' : 'Load earlier activity')}
    </button>}
  </div>;
}

function Inbox({ shared, isZh, placement, onRanking, activity }: Props & { activity: PlanetActivity }) {
  const [view, setView] = useState<View | null>(null);
  const seq = useRef(0);
  const attempted = useRef(0);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const answer = useRef<HTMLInputElement | null>(null);
  const panelId = useId();
  const opened = !!view;
  const warning = activity.lossUnread > 0;
  const count = warning ? activity.lossUnread : activity.broadcastUnread;
  const title = isZh ? '星球消息' : 'Planet inbox';
  const description = title + (count ? (isZh
    ? `（${activity.broadcastUnread} 条未读广播，${activity.lossUnread} 条未读警报）`
    : ` (${activity.broadcastUnread} unread broadcasts, ${activity.lossUnread} unread alerts)`) : '');

  useLayoutEffect(() => {
    if (opened) heading.current?.focus({ preventScroll: true });
  }, [opened]);
  useEffect(() => {
    if (!opened) return;
    function outside(event: PointerEvent) {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setView(null);
    }
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [opened]);

  const readPage = useCallback(async (page: View) => {
    const throughId = page.entries[0]?.id;
    if (!throughId) return;
    const synced = await shared.run({ action: 'ackActivity', channel: page.channel, throughId });
    setView(current => current?.sequence === page.sequence ? { ...current, readError: !synced } : current);
  }, [shared.run]);
  useEffect(() => {
    if (!view || shared.busy || attempted.current === view.sequence) return;
    if (!view.unread || !view.entries[0]) return;
    attempted.current = view.sequence;
    void readPage(view);
  }, [view, shared.busy, readPage]);
  function select(channel: PlanetActivityChannel) {
    // Freeze the list while it is being read. A later poll must not move the pagination
    // cursor or acknowledge messages that arrived after the player opened this channel.
    const unread = channel === 'losses' ? activity.lossUnread : activity.broadcastUnread;
    setView({ channel, entries: activity[channel], unread: unread > 0, readError: false, sequence: ++seq.current });
  }
  function close() {
    setView(null);
    (answer.current?.isConnected ? answer.current : trigger.current)?.focus({ preventScroll: true });
    answer.current = null;
  }
  return <div ref={root} className="mp-activity" lang={isZh ? 'zh-CN' : 'en'} data-placement={placement}
    data-signal={warning ? 'warning' : count ? 'unread' : 'idle'} data-open={opened || undefined}
    onKeyDown={event => {
      if (opened && event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); }
    }}
    onBlur={event => { if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setView(null); }}>
    <button type="button" ref={trigger} className="mp-activity-trigger" aria-label={description} title={description}
      aria-haspopup="dialog" aria-expanded={opened} aria-controls={opened ? panelId : undefined}
      onPointerDown={() => {
        if (!opened) {
          const focus = document.activeElement;
          answer.current = focus instanceof HTMLInputElement && focus.closest('.mp-answer-form') ? focus : null;
        }
      }}
      onClick={event => {
        if (opened) { close(); return; }
        if (event.detail === 0) answer.current = null;
        select(warning ? 'losses' : 'broadcasts');
      }}>
      <SignalIcon warning={warning} />{count > 0 && <span className="mp-activity-badge" aria-hidden="true">{shortCount(count)}</span>}
    </button>
    {view && <section id={panelId} role="dialog" aria-labelledby={panelId + '-title'} className="mp-activity-panel">
      <div className="mp-activity-head">
        <h3 id={panelId + '-title'} ref={heading} tabIndex={-1}>{title}</h3>
        <button type="button" className="mp-activity-close" onClick={close} aria-label={isZh ? '关闭星球消息' : 'Close planet inbox'}>×</button>
      </div>
      <div className="mp-activity-channels" role="group" aria-label={isZh ? '消息分类' : 'Message channels'}>
        {(['broadcasts', 'losses'] as const).map(channel => {
          const losses = channel === 'losses';
          const unread = losses ? activity.lossUnread : activity.broadcastUnread;
          return <button key={channel} type="button" data-channel={channel} aria-pressed={channel === view.channel}
            onClick={() => { if (channel !== view.channel) select(channel); }}>
            <SignalIcon warning={losses} />{losses ? (isZh ? '失地警报' : 'My alerts') : (isZh ? '星球广播' : 'Broadcasts')}
            {unread > 0 && <span>{shortCount(unread)}</span>}
          </button>;
        })}
      </div>
      {activity[view.channel][0]?.id > (view.entries[0]?.id ?? 0) &&
        <button type="button" className="mp-activity-update" onClick={() => { heading.current?.focus({ preventScroll: true }); select(view.channel); }}>{isZh ? '显示新消息 ↑' : 'Show new activity ↑'}</button>}
      {view.readError && <button type="button" className="mp-activity-update" disabled={shared.busy}
        onClick={() => { heading.current?.focus({ preventScroll: true }); void readPage(view); }}>{isZh ? '已读状态未同步 · 重试' : 'Read status did not sync · retry'}</button>}
      <ChannelHistory key={view.sequence} view={view} isZh={isZh} loadPage={shared.activityPage} />
      <button type="button" className="mp-activity-ranking" onClick={() => { setView(null); onRanking(); }}>
        <span>{isZh ? '查看领主排行榜' : 'View territory rankings'}</span><span aria-hidden="true">↗</span>
      </button>
    </section>}
  </div>;
}

export function PlanetActivityInbox(props: Props) {
  const world = props.shared.world;
  if (!props.active || !world?.activity || world.viewerId !== props.shared.userId) return null;
  return <Inbox key={world.viewerId} {...props} activity={world.activity} />;
}
