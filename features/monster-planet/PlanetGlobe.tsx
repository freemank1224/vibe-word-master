import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { cameraFrame, drawPlanet, flyToDot, hitTest, isRecentClaim, projectPlanetDot, recentClaimWindow } from './planetGlobeArt';
import type { Camera, DotRipple } from './planetGlobeArt';
import { getPlanetOwner, initialPlanetOwners, type PlanetOwnerMap, type PlanetDirectory } from './planetOwners';
import { PlanetOwnerProfile, type LoadPlanetProfile } from './PlanetOwnerProfile';
import './planet-inspection.css';
import { routeCameraDirection, claimArc, type ClaimMarker, type ClaimArc } from './planetConquest';
import { radians } from './planetWorld';
import { planetDots } from './planetDots';

export interface PlanetGlobeProps {
  mini?: boolean;
  previewControl?: RefObject<HTMLButtonElement | null>;
  onPreviewPressChange?: (pressed: boolean) => void;
  active?: boolean;
  owners?: PlanetOwnerMap;
  directory?: PlanetDirectory;
  homeMarkers?: readonly string[];
  selected?: string | null;
  stake?: string | null;
  target?: string | null;
  onPick?: (id: string) => void;
  profileStats?: LoadPlanetProfile;
  practiceScores?: Readonly<Record<string, number>>;
  challengeViewer?: string;
  onProfileDismiss?: () => void;
  recentClaims?: ReadonlyMap<string, number>;
  lastLit?: ClaimMarker & { sequence: number };
  view?: { center?: string; source?: string; zoom: number; reset: number };
  onZoomChange?: (zoom: number) => void;
  isZh?: boolean;
}

const initialCamera = { lon: -8, lat: 13, zoom: 1 };
const boundZoom = (zoom: number) => Math.max(0.7, Math.min(2.3, zoom));
const boundLatitude = (lat: number) => Math.max(-82, Math.min(82, lat));

export function PlanetGlobe(props: PlanetGlobeProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const latest = useRef(props);
  const syncRef = useRef<() => void>(undefined);
  const mini = props.mini ?? false;
  const previewControl = props.previewControl;
  const [overlay, setOverlay] = useState<HTMLElement | null>(null);
  const [hover, setHover] = useState<{ id: string; x: number; y: number }>();
  const [inspected, setInspected] = useState<{ id: string; owner: string }>();
  const profileHost = useRef<HTMLDivElement>(null);
  const owners = props.owners ?? initialPlanetOwners;
  const profile = props.active !== false && inspected && owners.get(inspected.id) === inspected.owner
    ? getPlanetOwner(inspected.owner, props.directory) : undefined;
  const hoveredOwner = hover && owners.get(hover.id);
  const tooltip = hoveredOwner && getPlanetOwner(hoveredOwner, props.directory);
  function closeProfile() {
    setInspected(undefined);
    if (latest.current.onProfileDismiss) latest.current.onProfileDismiss();
    else (previewControl?.current ?? canvasRef.current)?.focus({ preventScroll: true });
  }
  useEffect(() => {
    if (!inspected) return;
    if (!profile) { setInspected(undefined); return; }
    function outside(e: PointerEvent) {
      if (e.target instanceof Node && !profileHost.current?.contains(e.target)) setInspected(undefined);
    }
    function escape(e: KeyboardEvent) {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      closeProfile();
    }
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', escape, true);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('keydown', escape, true);
    };
  }, [inspected, profile?.id, previewControl]);

  useLayoutEffect(() => {
    latest.current = props;
    syncRef.current?.();
  }, [props]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d', { alpha: mini });
    if (!ctx || !canvas) return;

    // The full-face preview button sits above its canvas and receives its gestures.
    const surface: HTMLElement = previewControl?.current ?? canvas;
    const host = canvas.closest<HTMLElement>('.mp-atlas, .calendar-planet-back') ?? canvas.parentElement;
    setOverlay(host);
    const idleCursor = surface.style.cursor;
    let discardPointerClick = false;
    const dragThreshold = mini ? 6 : 3;
    const idleDegreesPerSecond = mini ? 6 : 4;
    const camera: Camera = { ...initialCamera };
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let width = 0,
      height = 0,
      dpr = 1,
      intersecting = true,
      destroyed = false;
    let frame = cameraFrame(1, 1, camera, mini);
    let raf = 0,
      timer = 0,
      lastFrame = 0,
      visibleTime = 0,
      idleAfter = performance.now() + 700;
    let velocityX = 0,
      velocityY = 0;
    let previousView: PlanetGlobeProps['view'];
    let previousLight: PlanetGlobeProps['lastLit'];
    let flash: (ClaimMarker & { arcs: ClaimArc[]; duration: number; started?: number }) | undefined;
    let flight: { from: Camera; dot: { lon: number; lat: number }; duration: number; started?: number } | undefined;
    let hoverId: string | null = null;
    let drag:
      | { id: number; x: number; y: number; lastX: number; lastY: number; lastTime: number; moved: boolean }
      | undefined;

    function cancel() {
      window.cancelAnimationFrame(raf);
      window.clearTimeout(timer);
      raf = 0;
      timer = 0;
    }
    function visible() {
      return (
        !destroyed &&
        intersecting &&
        !document.hidden &&
        latest.current.active !== false &&
        width > 0 &&
        height > 0
      );
    }
    function request() {
      if (!visible() || raf) return;
      window.clearTimeout(timer);
      timer = 0;
      raf = window.requestAnimationFrame(paint);
    }
    function later(delay: number) {
      window.clearTimeout(timer);
      timer = window.setTimeout(request, delay);
    }
    function hold(ms = 5000) {
      idleAfter = performance.now() + ms;
    }
    function paint(now: number) {
      raf = 0;
      if (!visible()) return;
      const elapsed = lastFrame ? Math.min(0.25, (now - lastFrame) / 1000) : 0;
      const dt = Math.min(0.064, elapsed);
      if (!motion.matches) visibleTime += elapsed;
      lastFrame = now;
      const coast = !drag && !motion.matches && Math.hypot(velocityX, velocityY) > 0.28;
      if (flight) {
        flight.started ??= now;
        const fraction = motion.matches ? 1 : (now - flight.started) / flight.duration;
        Object.assign(camera, flyToDot(flight.from, flight.dot, fraction));
        if (fraction >= 1) { flight = undefined; hold(); }
      } else if (coast) {
        // Integrate the decay over the actual interval, including frames missed during a drag.
        const damping = Math.exp(-6.2 * dt);
        const travel = (1 - damping) / 6.2;
        camera.lon += velocityX * travel;
        camera.lat = boundLatitude(camera.lat + velocityY * travel);
        velocityX *= damping;
        velocityY *= damping;
      } else if (
        !drag && !motion.matches && now >= idleAfter &&
        !surface.matches(':hover, :focus-visible') && document.activeElement !== canvas
      ) {
        camera.lon += elapsed * idleDegreesPerSecond;
      }
      frame = cameraFrame(width, height, camera, mini);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const pulse = motion.matches ? 0.5 : 0.5 + 0.5 * Math.sin((visibleTime * 2 * Math.PI) / 3.3);
      let ripple: DotRipple | undefined;
      if (flash && !flight) {
        flash.started ??= now;
        const progress = (now - flash.started) / flash.duration;
        if (progress < 1) ripple = { ...flash, progress, still: motion.matches };
        else flash = undefined;
      }
      drawPlanet(ctx, width, height, frame, latest.current, pulse, ripple);
      // Wake before the next 60 Hz refresh during short movements. Keep the slower idle cadence.
      if (flight || coast) { later(10); return; }
      if (ripple) {
        later(motion.matches ? flash!.duration * (1 - ripple.progress) + 1 : 20);
        return;
      }
      if (!motion.matches) later(42);
      else if (latest.current.recentClaims?.size) {
        const nowMs = Date.now();
        let next = Infinity;
        for (const at of latest.current.recentClaims.values()) {
          if (at > nowMs) next = Math.min(next, at - nowMs);
          else if (isRecentClaim(at, nowMs)) next = Math.min(next, at + recentClaimWindow - nowMs);
        }
        if (Number.isFinite(next)) later(next + 1);
      }
    }
    function resize() {
      const r = canvas.getBoundingClientRect();
      // A rotating calendar face changes its bounds during a flip, but not its drawing surface.
      width = canvas.clientWidth || r.width;
      height = canvas.clientHeight || r.height;
      dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = Math.max(1, Math.round(width * dpr)),
        h = Math.max(1, Math.round(height * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      request();
    }
    function update() {
      const v = latest.current.view;
      const light = latest.current.lastLit;
      const changedLight = light?.id !== previousLight?.id || light?.sequence !== previousLight?.sequence;
      if (changedLight) {
        previousLight = light;
        if (light && planetDots.has(light.id)) {
          const arcs = (light.routes ?? [light]).map(route => claimArc(route.source, route.id))
            .filter((arc): arc is ClaimArc => !!arc);
          flash = { ...light, arcs, duration: 2300 };
          flight = { from: { ...camera }, dot: planetDots.get(light.id)!, duration: 950 };
          velocityX = velocityY = 0;
          leave();
          hold();
        } else { flash = undefined; }
      }
      if (v) {
        const reset = !previousView || v.reset !== previousView.reset;
        if ((reset || v.center !== previousView?.center || v.source !== previousView?.source) &&
            !(changedLight && light && v.center === light.id)) {
          const p = v.center && planetDots.get(v.center);
          flight = undefined;
          leave();
          const dot = { lon: p ? p.lon : initialCamera.lon, lat: p ? p.lat : initialCamera.lat };
          const arc = p && claimArc(v.source, p.id);
          if (arc) {
            const direction = routeCameraDirection(arc);
            dot.lon = Math.atan2(direction.x, direction.z) / radians;
            dot.lat = Math.asin(Math.max(-1, Math.min(1, direction.y))) / radians;
          }
          velocityX = 0;
          velocityY = 0;
          if (previousView && visible() && !motion.matches) {
            flight = { from: { ...camera }, dot, duration: 520 };
            hold();
          } else Object.assign(camera, dot);
        }
        if (reset || v.zoom !== previousView?.zoom) { camera.zoom = boundZoom(v.zoom); leave(); }
      }
      previousView = v ? { ...v } : undefined;
      if (visible()) request();
      else { lastFrame = 0; leave(); cancelDrag(); cancel(); }
    }
    function changeZoom(value: number) {
      const next = boundZoom(value);
      if (next === camera.zoom) return;
      leave();
      camera.zoom = next;
      latest.current.onZoomChange?.(next);
      velocityX = 0;
      velocityY = 0;
      hold();
      request();
    }
    function dotAt(event: PointerEvent) {
      const rect = canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return null;
      return hitTest((event.clientX - rect.left) * width / rect.width, (event.clientY - rect.top) * height / rect.height,
        frame, latest.current.owners ?? initialPlanetOwners);
    }
    function inspect(id: string | null) {
      if (!id) return false;
      const owner = (latest.current.owners ?? initialPlanetOwners).get(id);
      if (!owner) {
        if (!mini) latest.current.onPick?.(id);
        return false;
      }
      leave();
      setInspected({ id, owner });
      return true;
    }
    function leave() {
      if (hoverId) setHover(undefined);
      hoverId = null;
      if (!drag) surface.style.cursor = idleCursor;
    }
    function preview(id: string | null) {
      if (!id || !host || !(latest.current.owners ?? initialPlanetOwners).has(id)) { leave(); return; }
      const projected = projectPlanetDot(id, frame);
      if (!projected || projected.z <= 0) { leave(); return; }
      const bounds = host.getBoundingClientRect(), rect = canvas.getBoundingClientRect();
      if (!bounds.width || !bounds.height) return;
      const x = (rect.left - bounds.left + projected.x * rect.width / width) * host.clientWidth / bounds.width;
      const y = (rect.top - bounds.top + projected.y * rect.height / height) * host.clientHeight / bounds.height;
      // Reserve half the maximum label width at each edge, and put the label below polar dots.
      const gutter = Math.min(82, host.clientWidth / 2);
      hoverId = id;
      setHover({ id, x: Math.min(host.clientWidth - gutter, Math.max(gutter, x)), y: y < 38 ? y + 38 : y - 8 });
      surface.style.cursor = 'pointer';
    }
    function start(event: PointerEvent) {
      if (event.button !== 0 || drag || latest.current.active === false) return;
      discardPointerClick = false;
      if (mini && event.pointerType === 'touch') return;
      flight = undefined;
      leave();
      drag = {
        id: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        lastX: event.clientX,
        lastY: event.clientY,
        lastTime: performance.now(),
        moved: false,
      };
      velocityX = 0;
      velocityY = 0;
      hold();
      if (!mini) canvas.focus({ preventScroll: true });
      if (mini) latest.current.onPreviewPressChange?.(true);
      surface.setPointerCapture(event.pointerId);
      surface.style.cursor = 'grabbing';
    }
    function move(event: PointerEvent) {
      if (!drag) {
        if (event.pointerType === 'touch' || !visible() || flight) return;
        velocityX = velocityY = 0;
        const id = dotAt(event);
        if (hoverId !== id) preview(id);
        return;
      }
      if (drag.id !== event.pointerId) return;
      if (!drag.moved && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < dragThreshold) return;
      const now = performance.now();
      const dt = Math.max(0.012, (now - drag.lastTime) / 1000);
      const dx = (-(event.clientX - drag.lastX) * 83) / frame.radius,
        dy = ((event.clientY - drag.lastY) * 74) / frame.radius;
      camera.lon += dx;
      flight = undefined;
      camera.lat = boundLatitude(camera.lat + dy);
      velocityX = Math.max(-100, Math.min(100, dx / dt));
      velocityY = Math.max(-80, Math.min(80, dy / dt));
      drag.moved = true;
      drag.lastX = event.clientX;
      drag.lastY = event.clientY;
      drag.lastTime = now;
      request();
    }
    function releaseDrag() {
      if (!drag) return;
      const id = drag.id;
      drag = undefined;
      surface.style.cursor = idleCursor;
      if (surface.hasPointerCapture(id)) surface.releasePointerCapture(id);
      if (mini) latest.current.onPreviewPressChange?.(false);
      hold();
    }
    function cancelDrag() {
      if (!drag) return;
      velocityX = velocityY = 0;
      discardPointerClick = true;
      releaseDrag();
    }
    function end(event: PointerEvent) {
      if (!drag || drag.id !== event.pointerId) return;
      if (event.type !== 'pointerup') { cancelDrag(); request(); return; }
      const clicked = !drag.moved && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < dragThreshold;
      if (performance.now() - drag.lastTime > 80) velocityX = velocityY = 0;
      discardPointerClick = !clicked;
      releaseDrag();
      if (clicked) {
        const inspected = inspect(dotAt(event));
        if (mini && inspected) discardPointerClick = true;
      }
      request();
    }
    function filterPreviewClick(event: MouseEvent) {
      if (!discardPointerClick || event.detail === 0) return;
      // Pointer capture still produces a native click after a drag. Keyboard activation has detail zero.
      discardPointerClick = false;
      event.preventDefault();
      event.stopPropagation();
    }
    function wheel(event: WheelEvent) {
      if (mini || event.ctrlKey || event.metaKey || !event.deltaY) return;
      event.preventDefault();
      const scale = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? height : 1;
      changeZoom(camera.zoom * Math.exp(-Math.max(-350, Math.min(350, event.deltaY * scale)) * 0.0017));
    }
    function key(event: KeyboardEvent) {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (mini && !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'i', 'I'].includes(event.key)) return;
      if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', '+', '=', '-', 'Enter', ' ', 'i', 'I'].includes(event.key))
        return;
      event.preventDefault();
      hold();
      leave();
      if (flight && ['Enter', ' ', 'i', 'I'].includes(event.key)) {
        camera.lon = flight.dot.lon;
        camera.lat = flight.dot.lat;
      }
      flight = undefined;
      velocityX = 0;
      velocityY = 0;
      switch (event.key) {
        case 'Enter':
        case 'i':
        case 'I':
        case ' ': {
          if (event.repeat) return;
          const targetFrame = cameraFrame(width, height, camera, mini);
          const id = hitTest(targetFrame.cx, targetFrame.cy, targetFrame, latest.current.owners ?? initialPlanetOwners);
          inspect(id);
          break;
        }
        case 'ArrowLeft':
          camera.lon -= 8;
          break;
        case 'ArrowRight':
          camera.lon += 8;
          break;
        case 'ArrowUp':
          camera.lat = boundLatitude(camera.lat + 8);
          break;
        case 'ArrowDown':
          camera.lat = boundLatitude(camera.lat - 8);
          break;
        case 'Home':
          Object.assign(camera, initialCamera);
          latest.current.onZoomChange?.(1);
          break;
        case '-':
          changeZoom(camera.zoom / 1.18);
          break;
        default:
          changeZoom(camera.zoom * 1.18);
      }
      request();
    }
    function resume() {
      lastFrame = 0;
      if (visible()) request();
      else { leave(); cancelDrag(); cancel(); }
    }
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    const intersections = new IntersectionObserver(([entry]) => {
      intersecting = entry.isIntersecting;
      resume();
    });
    intersections.observe(canvas);
    motion.addEventListener('change', resume);
    document.addEventListener('visibilitychange', resume);
    surface.addEventListener('pointerdown', start);
    surface.addEventListener('pointermove', move);
    surface.addEventListener('pointerleave', leave);
    surface.addEventListener('pointerup', end);
    surface.addEventListener('pointercancel', end);
    surface.addEventListener('lostpointercapture', end);
    surface.addEventListener('keydown', key);
    window.addEventListener('blur', cancelDrag);
    if (mini) surface.addEventListener('click', filterPreviewClick, true);
    else canvas.addEventListener('wheel', wheel, { passive: false });
    syncRef.current = update;
    update();
    resize();
    return () => {
      destroyed = true;
      cancel();
      syncRef.current = undefined;
      observer.disconnect();
      intersections.disconnect();
      motion.removeEventListener('change', resume);
      document.removeEventListener('visibilitychange', resume);
      surface.removeEventListener('pointerdown', start);
      surface.removeEventListener('pointermove', move);
      surface.removeEventListener('pointerleave', leave);
      surface.removeEventListener('pointerup', end);
      surface.removeEventListener('pointercancel', end);
      canvas.removeEventListener('wheel', wheel);
      surface.removeEventListener('lostpointercapture', end);
      surface.removeEventListener('keydown', key);
      surface.removeEventListener('click', filterPreviewClick, true);
      window.removeEventListener('blur', cancelDrag);
      cancelDrag();
    };
  }, [mini, previewControl]);

  return <>
    <canvas
      ref={canvasRef}
      className="monster-planet-globe"
      tabIndex={mini ? undefined : 0}
      aria-hidden={mini || undefined}
      aria-label={
        mini
          ? undefined
          : props.isZh === false
            ? 'Planet map. Drag or use arrow keys to rotate, plus and minus to zoom. Click an occupied dot or center it and press Enter to inspect the owner.'
            : '三维点阵星球。拖动或用方向键旋转，加减键缩放。点击彩色领点，或将其移到中心并按 Enter 查看领主。'
      }
      style={{
        display: 'block',
        width: '100%',
        height: '100%',
        minHeight: 0,
        minWidth: 0,
        pointerEvents: mini ? 'none' : 'auto',
        touchAction: mini ? 'auto' : 'none',
        cursor: mini ? 'inherit' : 'grab',
      }}
    />
    {overlay && props.active !== false && createPortal(<>
      {!profile && tooltip && hover && <div className="mp-land-tooltip" role="tooltip"
        style={{ left: hover.x, top: hover.y, '--mp-owner-color': tooltip.color } as CSSProperties}>
        <i aria-hidden="true" /><span>{props.isZh === false ? tooltip.nameEn : tooltip.nameZh}</span></div>}
      {profile && inspected && <div ref={profileHost} className="mp-owner-profile-host"><PlanetOwnerProfile key={inspected.id + '/' + profile.id}
        owner={profile} dot={inspected.id} mini={mini} holdings={[...owners.values()].filter(id => id === profile.id).length}
        isZh={props.isZh !== false} acquiredAt={props.recentClaims?.get(inspected.id)} loadStats={props.profileStats}
        learningScore={props.practiceScores?.[profile.id]}
        onClose={closeProfile} onChallenge={props.challengeViewer && profile.id !== props.challengeViewer && props.onPick
          ? () => { setInspected(undefined); props.onPick?.(inspected.id); } : undefined} /></div>}
    </>, overlay)}
  </>;
}
