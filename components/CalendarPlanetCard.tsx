import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { DayStats } from '../types';
import { useSharedPlanet } from '../features/monster-planet/useSharedPlanet';
import { PlanetGlobe } from '../features/monster-planet/PlanetGlobe';
import { PlanetDetail } from '../features/monster-planet/PlanetDetail';
import { PlanetOwnerLegend } from '../features/monster-planet/PlanetOwnerLegend';
import type { PlanetPlaySession } from '../features/monster-planet/planetGame';
import { playInteractionSound } from '../utils/companionSound';
import { CalendarView } from './CalendarView';
import { useLanguage } from '../contexts/LanguageContext';
import './CalendarPlanetCard.css';

type Props = { userId: string; onStudy: () => void; stats: Record<string, DayStats>; tourOpen?: boolean; planet: PlanetPlaySession };

export function CalendarPlanetCard({ stats, tourOpen = false, planet, userId, onStudy }: Props) {
  const { isZh, setLanguage } = useLanguage();
  const [face, setFace] = useState<'calendar' | 'planet'>('calendar');
  const [expanded, setExpanded] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [visited, setVisited] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [previewPressed, setPreviewPressed] = useState(false);
  const [focused, setFocused] = useState(false);
  const [inView, setInView] = useState(true);
  const [visible, setVisible] = useState(() => !document.hidden);
  const shared = useSharedPlanet(userId);
  const [practice, setPractice] = useState(false);
  const owners = practice ? planet[0].owners : shared.owners;
  const directory = practice ? undefined : shared.directory;
  const card = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const backdropStart = useRef(false);
  const planetVisible = !tourOpen && face === 'planet';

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

  useEffect(() => {
    if (tourOpen || expanded || hovered || previewPressed || focused || !inView || !visible) return;
    const timer = window.setTimeout(() => {
      // The pointer may already be here after a tab switch or a dialog dismissal.
      if (card.current?.matches(':hover')) { setHovered(true); return; }
      setFace(face === 'planet' ? 'calendar' : 'planet');
    }, 5000);
    return () => window.clearTimeout(timer);
  }, [face, tourOpen, expanded, hovered, previewPressed, focused, inView, visible]);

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
      opener.current?.focus({ preventScroll: true });
    }
  }, [expanded]);

  function openPlanet() {
    playInteractionSound('press');
    if (!practice) void shared.run();
    setVisited(true);
    setExpanded(true);
  }

  const planetTitle = isZh ? '怪兽星球' : 'Monster Planet';
  const openLabel = isZh ? `展开${planetTitle}地图` : `Open ${planetTitle} map`;
  const previewHint = isZh ? '拖动或用方向键旋转，单击或按 Enter 展开星图' : 'Drag or use the arrow keys to rotate. Click or press Enter to open the map.';
  const switchLabel = planetVisible
    ? (isZh ? '切换到学习日历' : 'Show study calendar')
    : (isZh ? '切换到星球' : 'Show planet');

  return (
    <>
      <div
        className="calendar-planet-card"
        data-face={planetVisible ? 'planet' : 'calendar'}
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
            <div className="calendar-planet-mini" aria-hidden="true">
              <PlanetGlobe mini previewControl={opener} onPreviewPressChange={setPreviewPressed} active={planetVisible && inView && visible && !expanded} owners={owners} directory={directory} isZh={isZh} />
            </div>
            <div className="calendar-planet-ranking">
                {!practice && !shared.world && <small>{shared.error ? (isZh ? '共享星图暂时无法连接' : 'Shared world unavailable') : (isZh ? '正在同步星图…' : 'Syncing world…')}</small>}
              <PlanetOwnerLegend owners={owners} directory={directory} isZh={isZh} compact />
            </div>
            <button ref={opener} type="button" className="calendar-planet-open"
              aria-label={openLabel} aria-description={previewHint} title={previewHint} data-ui-sound="off" aria-haspopup="dialog" onClick={openPlanet}>
              <span className="calendar-planet-open-label">
                {isZh ? '展开' : 'Expand'}
                <span aria-hidden="true">↗</span>
              </span>
            </button>
          </div>
        </div>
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
          <PlanetDetail key={practice ? 'practice' : 'shared'} shared={practice ? undefined : shared} onSwitchMode={() => setPractice(value => !value)}
            onStudy={() => { setExpanded(false); onStudy(); }} isZh={isZh} onLanguageChange={setLanguage} active={dialogOpen && visible} onClose={() => setExpanded(false)} planet={planet} />
        </div>}
      </dialog>
    </>
  );
}
