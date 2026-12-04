import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import { cameraFrame, drawPlanet, hitTest } from './planetGlobeArt';
import type { Camera, DotRipple } from './planetGlobeArt';
import type { PlanetOwnerMap, PlanetDirectory } from './planetOwners';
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
  lastLit?: { id: string; sequence: number };
  view?: { center?: string; zoom: number; reset: number };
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
    let flash: { id: string; started?: number } | undefined;
    const flashDuration = 1150;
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
      if (coast) {
        camera.lon += velocityX * dt;
        camera.lat = boundLatitude(camera.lat + velocityY * dt);
        const damping = Math.exp(-6.2 * dt);
        velocityX *= damping;
        velocityY *= damping;
      } else if (
        !drag && !motion.matches && now >= idleAfter &&
        !(mini ? surface.matches(':hover, :focus-visible') : canvas.ownerDocument.activeElement === canvas)
      ) {
        camera.lon += elapsed * idleDegreesPerSecond;
      }
      frame = cameraFrame(width, height, camera, mini);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const pulse = motion.matches ? 0.5 : 0.5 + 0.5 * Math.sin((visibleTime * 2 * Math.PI) / 3.3);
      let ripple: DotRipple | undefined;
      if (flash) {
        flash.started ??= now;
        const progress = (now - flash.started) / flashDuration;
        if (progress < 1) ripple = { id: flash.id, progress, still: motion.matches };
        else flash = undefined;
      }
      drawPlanet(ctx, width, height, frame, latest.current, pulse, ripple);
      if (ripple) {
        later(motion.matches ? flashDuration * (1 - ripple.progress) + 1 : 20);
        return;
      }
      if (!motion.matches) later(coast || drag ? 24 : 42);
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
      if (light?.id !== previousLight?.id || light?.sequence !== previousLight?.sequence) {
        previousLight = light;
        flash = light && planetDots.has(light.id) ? { id: light.id } : undefined;
      }
      if (v) {
        const reset = !previousView || v.reset !== previousView.reset;
        if (reset || v.center !== previousView?.center) {
          const p = v.center && planetDots.get(v.center);
          camera.lon = p ? p.lon : initialCamera.lon;
          camera.lat = p ? p.lat : initialCamera.lat;
          velocityX = 0;
          velocityY = 0;
          if (previousView) hold();
        }
        if (reset || v.zoom !== previousView?.zoom) camera.zoom = boundZoom(v.zoom);
      }
      previousView = v ? { ...v } : undefined;
      if (visible()) request();
      else { lastFrame = 0; cancelDrag(); cancel(); }
    }
    function changeZoom(value: number) {
      const next = boundZoom(value);
      if (next === camera.zoom) return;
      camera.zoom = next;
      latest.current.onZoomChange?.(next);
      velocityX = 0;
      velocityY = 0;
      hold();
      request();
    }
    function pick(event: PointerEvent) {
      const rect = canvas.getBoundingClientRect();
      const id = hitTest(event.clientX - rect.left, event.clientY - rect.top, frame);
      if (id) latest.current.onPick?.(id);
    }
    function start(event: PointerEvent) {
      if (event.button !== 0 || drag || latest.current.active === false) return;
      discardPointerClick = false;
      if (mini && event.pointerType === 'touch') return;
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
      if (!drag || drag.id !== event.pointerId) return;
      if (!drag.moved && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < dragThreshold) return;
      const now = performance.now();
      const dt = Math.max(0.012, (now - drag.lastTime) / 1000);
      const dx = (-(event.clientX - drag.lastX) * 83) / frame.radius,
        dy = ((event.clientY - drag.lastY) * 74) / frame.radius;
      camera.lon += dx;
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
      if (clicked && !mini) pick(event);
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
      if (mini && !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home'].includes(event.key)) return;
      if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', '+', '=', '-', 'Enter', ' '].includes(event.key))
        return;
      event.preventDefault();
      hold();
      velocityX = 0;
      velocityY = 0;
      switch (event.key) {
        case 'Enter':
        case ' ': {
          if (event.repeat) return;
          const targetFrame = cameraFrame(width, height, camera, mini);
          const id = hitTest(targetFrame.cx, targetFrame.cy, targetFrame);
          if (id) latest.current.onPick?.(id);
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
      else { cancelDrag(); cancel(); }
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

  return (
    <canvas
      ref={canvasRef}
      className="monster-planet-globe"
      tabIndex={mini ? undefined : 0}
      aria-hidden={mini || undefined}
      aria-label={
        mini
          ? undefined
          : props.isZh === false
            ? 'Planet map. Drag or use arrow keys to rotate, plus and minus to zoom. Press Enter on a rival’s dot at the center to challenge them.'
            : '三维点阵星球。拖动或用方向键旋转，使用加减键缩放。将对手领点移到中心，按 Enter 发起挑战。'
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
  );
}
