import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { DayStats } from '../types';
import { useSharedPlanet } from '../features/monster-planet/useSharedPlanet';
import { PlanetGlobe } from '../features/monster-planet/PlanetGlobe';
import { createLazyFeature } from './LazyFeature';
import { PlanetOwnerLegend } from '../features/monster-planet/PlanetOwnerLegend';
import { PlanetActivityInbox } from '../features/monster-planet/PlanetActivityInbox';
import { PlanetUnlockNotice } from '../features/monster-planet/PlanetUnlockNotice';
import { acknowledgePlanetGrowth, unreadPlanetGrowth, type PlanetPlaySession } from '../features/monster-planet/planetGame';
import type { ClaimMarker } from '../features/monster-planet/planetConquest';
import { playCompanionSound, playInteractionSound } from '../utils/companionSound';
import { CalendarView } from './CalendarView';
import { useLanguage } from '../contexts/LanguageContext';
import './CalendarPlanetCard.css';

// The rotating preview does not need the full map, rankings and duel UI.
const loadPlanet = () => import('../features/monster-planet/PlanetDetail');
const PlanetDetail = createLazyFeature(() => loadPlanet().then(module => ({ default: module.PlanetDetail })), '星球地图', true, true);
const preparePlanet = () => { void loadPlanet().catch(() => { /* The dialog provides a retry. */ }); };

type Props = { userId: string; onStudy: () => void; stats: Record<string, DayStats>; tourOpen?: boolean; previewPlanet?: boolean; planet: PlanetPlaySession };

export function CalendarPlanetCard({ stats, tourOpen = false, previewPlanet = false, planet, userId, onStudy }: Props) {
  const { isZh, setLanguage } = useLanguage();
  const [face, setFace] = useState<'calendar' | 'planet'>('calendar');
  const [expanded, setExpanded] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [visited, setVisited] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [previewPressed, setPreviewPressed] = useState(false);
  const [focused, setFocused] = useState(false);
  const [inView, setInView] = useState(false);
  const [visible, setVisible] = useState(() => !document.hidden);
  const shared = useSharedPlanet(userId);
  const returnFocus = useRef<HTMLElement | null>(null);
  const [practice, setPractice] = useState(false);
  const [rankingRequest, setRankingRequest] = useState(0);
  const [claim, setClaim] = useState<(ClaimMarker & { sequence: number; count: number })>();
  const [game, setGame] = planet;
  const shownPractice = useRef(0);
  const localClaims = useMemo(() => new Map(Object.entries(game.recentClaims ?? {})), [game.recentClaims]);
  const owners = practice ? planet[0].owners : shared.owners;
  const directory = practice ? undefined : shared.directory;
  const card = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const backdropStart = useRef(false);
  const planetVisible = tourOpen ? previewPlanet : face === 'planet';

  useEffect(() => {
    const syncVisibility = () => setVisible(!document.hidden);
    document.addEventListener('visibilitychange', syncVisibility);
    const observer = new IntersectionObserver(([entry]) => setInView(entry.isIntersecting));
    if (card.current) observer.observe(card.current);
    return () => {
      observer.disconnect();
      document.removeEventListener('visibilitychange', syncVisibility);
    };
  }, []);

  // Consume a reward only on a visible surface. Returning from study often
  // remounts this card with the calendar facing forward and the map off screen.
  useEffect(() => {
    if (tourOpen || expanded || !visible || !inView || previewPressed ||
        (face === 'calendar' && focused && document.activeElement?.closest('.calendar-planet-front'))) return;
    const reward = shared.acknowledgeMap();
    const local = !reward && practice ? unreadPlanetGrowth(game) : undefined;
    if (!reward && (!local || local.sequence <= shownPractice.current)) return;
    if (reward) {
      setPractice(false);
      setClaim(reward);
    } else if (local) {
      shownPractice.current = local.sequence;
      setClaim({ ...local, owner: 'mine' });
      setGame(old => acknowledgePlanetGrowth(old, local.sequence));
    }
    setFace('planet');
    playCompanionSound('territory');
  }, [shared, game, setGame, practice, tourOpen, expanded, visible, inView, previewPressed, face, focused]);

  useEffect(() => {
    if (!claim) return;
    const timer = window.setTimeout(() => setClaim(undefined), 4800);
    return () => window.clearTimeout(timer);
  }, [claim]);

  useEffect(() => {
    if (claim || tourOpen || expanded || hovered || previewPressed || focused || !inView || !visible) return;
    const timer = window.setTimeout(() => {
      // The pointer may already be here after a tab switch or a dialog dismissal.
      if (card.current?.matches(':hover')) { setHovered(true); return; }
      setFace(face === 'planet' ? 'calendar' : 'planet');
    }, 5000);
    return () => window.clearTimeout(timer);
  }, [claim, face, tourOpen, expanded, hovered, previewPressed, focused, inView, visible]);

  useLayoutEffect(() => {
    const modal = dialog.current;
    if (!modal) return;
    if (expanded && !modal.open) {
      modal.showModal();
      modal.querySelector<HTMLButtonElement>('.mp-close')?.focus({ preventScroll: true });
      setDialogOpen(true);
    }
    if (!expanded && modal.open) {
      modal.close();
      setDialogOpen(false);
      const origin = returnFocus.current;
      const replacement = origin?.matches('.mp-activity-trigger')
        ? card.current?.querySelector<HTMLButtonElement>('.mp-activity-trigger') : opener.current;
      (origin?.isConnected ? origin : replacement ?? opener.current)?.focus({ preventScroll: true });
    }
  }, [expanded]);

  function openPlanet() {
    returnFocus.current = opener.current;
    playInteractionSound('press');
    if (!practice) void shared.run();
    setVisited(true);
    setExpanded(true);
  }

  function openRankings() {
    returnFocus.current = card.current?.querySelector<HTMLButtonElement>('.mp-activity-trigger') ?? opener.current;
    setPractice(false);
    setFace('planet');
    setVisited(true);
    setExpanded(true);
    setRankingRequest(previous => previous + 1);
    void shared.run();
  }

  const planetTitle = isZh ? '怪兽星球' : 'Monster Planet';
  const openLabel = isZh ? `展开${planetTitle}地图` : `Open ${planetTitle} map`;
  const previewHint = isZh ? '悬停查看领主，点选领地查看资料。方向键旋转，I 查看中心领地，Enter 展开星图。' : 'Hover to see the lord or click a dot for their profile. Arrow keys rotate, I inspects the center and Enter opens the map.';
  const switchLabel = planetVisible
    ? (isZh ? '切换到学习日历' : 'Show study calendar')
    : (isZh ? '切换到星球' : 'Show planet');

  return (
    <>
      <div
        className="calendar-planet-card"
        data-tour="planet"
        data-face={planetVisible ? 'planet' : 'calendar'}
        data-celebrating={!!claim && planetVisible && !expanded || undefined}
        data-tour-active={tourOpen || undefined}
        ref={card}
        onPointerEnter={event => { if (event.pointerType !== 'touch') setHovered(true); }}
        onPointerLeave={() => setHovered(false)}
        onPointerDownCapture={() => setFocused(false)}
        onFocusCapture={event => setFocused(event.target.matches(':focus-visible'))}
        onKeyDownCapture={() => setFocused(true)}
        onBlurCapture={event => setFocused(event.currentTarget.contains(event.relatedTarget) && event.relatedTarget.matches(':focus-visible'))}
      >
        <div className="calendar-planet-rotor">
          <div className="calendar-planet-front" aria-hidden={planetVisible} inert={planetVisible}>
            <CalendarView stats={stats} />
          </div>
          <div className="calendar-planet-back" aria-hidden={!planetVisible} inert={!planetVisible}>
            <div className="calendar-planet-heading">
              <span className="calendar-planet-kicker">{isZh ? '点亮地球' : 'Light up the planet'}</span>
              <h3>{planetTitle}</h3>
            </div>
            <div className="calendar-planet-mini">
              <PlanetGlobe mini lastLit={claim} recentClaims={practice ? localClaims : shared.recentClaims}
                profileStats={practice ? undefined : shared.profileStats} practiceScores={practice ? game.scores : undefined}
                previewControl={opener} onPreviewPressChange={setPreviewPressed} active={planetVisible && inView && visible && !expanded} owners={owners} directory={directory} isZh={isZh} />
              {claim && <PlanetUnlockNotice key={claim.sequence} dot={claim.id} count={claim.count} isZh={isZh} />}
            </div>
            <div className="calendar-planet-ranking">
                {!practice && !shared.world && <small>{shared.error ? (isZh ? '共享星图暂时无法连接' : 'Shared world unavailable') : (isZh ? '正在同步星图…' : 'Syncing world…')}</small>}
              <PlanetOwnerLegend owners={owners} directory={directory} isZh={isZh} compact />
            </div>
            <button ref={opener} type="button" className="calendar-planet-open"
              onPointerEnter={preparePlanet} onFocus={preparePlanet}
              aria-label={openLabel} aria-description={previewHint} data-ui-sound="off" aria-haspopup="dialog" onClick={openPlanet}>
              <span className="calendar-planet-open-label">
                {isZh ? '展开' : 'Expand'}
                <span aria-hidden="true">↗</span>
              </span>
            </button>
          </div>
        </div>
        <PlanetActivityInbox shared={shared} isZh={isZh} active={!tourOpen && !expanded} placement="card" onRanking={openRankings} />
        <button type="button" className="calendar-planet-switch" title={switchLabel} aria-label={switchLabel}
          onClick={() => setFace(planetVisible ? 'calendar' : 'planet')}>
          <span aria-hidden="true" className="calendar-planet-pips"><i /><i /></span>
          {planetVisible ? (isZh ? '日历' : 'Calendar') : (isZh ? '星球' : 'Planet')}
        </button>
      </div>
      <dialog ref={dialog} className="calendar-planet-dialog" aria-label={planetTitle} data-ui-sound="backdrop"
        onKeyDown={event => {
          if (event.key !== 'Tab') return;
          const controls = [...event.currentTarget.querySelectorAll<HTMLElement>(
            'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], summary, [tabindex]',
          )].filter(el => {
            const closed = el.closest('details:not([open])');
            return el.tabIndex >= 0 && el.getClientRects().length > 0 &&
              (!closed || closed.querySelector(':scope > summary')?.contains(el));
          });
          const first = controls[0];
          const last = controls[controls.length - 1];
          if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
          if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
        }}
        onPointerDown={event => { backdropStart.current = event.target === event.currentTarget; }}
        onClick={event => { if (backdropStart.current && event.target === event.currentTarget) setExpanded(false); }}
        onCancel={event => { event.preventDefault(); playInteractionSound('press'); setExpanded(false); }}>
        {visited && <div className="calendar-planet-dialog-frame">
          <PlanetDetail rankingRequest={rankingRequest} key={practice ? 'practice' : 'shared'} shared={practice ? undefined : shared} onSwitchMode={() => setPractice(value => !value)}
            onStudy={() => { setExpanded(false); onStudy(); }} isZh={isZh} onLanguageChange={setLanguage} active={dialogOpen && visible} onClose={() => setExpanded(false)} planet={planet} />
        </div>}
      </dialog>
    </>
  );
}
