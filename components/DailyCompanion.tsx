import { useEffect, useRef, type CSSProperties } from 'react';
import { useLocalMonsterDay } from '../hooks/useLocalMonsterDay';
import './DailyCompanion.css';

export type CompanionPose = 'welcome' | 'think' | 'read' | 'calendar' | 'celebrate' | 'reward' | 'wait';

interface DailyCompanionProps {
  pose: CompanionPose;
  size?: number;
  cue?: string | number;
  day?: number;
  imageSrc?: string;
  className?: string;
  still?: boolean;
  gesture?: 'nod';
}

const gestures: Record<Exclude<CompanionPose, 'wait'>, string[]> = {
  welcome: ['rotate(-7deg)', 'rotate(4deg)', 'none'],
  think: ['rotate(0)', 'rotate(-5deg)', 'none'],
  read: ['rotate(0)', 'rotate(4deg)', 'none'],
  calendar: ['translateY(2px)', 'rotate(-5deg)', 'none'],
  celebrate: ['translateY(0)', 'translateY(-6px) rotate(-4deg)', 'none'],
  reward: ['scale(.97)', 'translateY(-3px) scale(1.04)', 'none'],
};

// A foreground cue takes over from any companion already moving on the page.
let activeGesture: Animation | undefined;

function isBehindDialog(image: HTMLImageElement) {
  const nativeModal = document.activeElement?.closest('dialog:modal') ?? document.querySelector('dialog:modal');
  if (nativeModal) return !nativeModal.contains(image);
  if (image.closest('[role="dialog"][aria-modal="true"]')) return false;
  return Array.from(document.querySelectorAll('[role="dialog"][aria-modal="true"]'))
    .some(dialog => dialog.getClientRects().length > 0);
}

export function DailyCompanion({ pose, size = 72, day, imageSrc, cue, className = '', still = false, gesture }: DailyCompanionProps) {
  const weekday = useLocalMonsterDay();
  const character = day ?? weekday;
  const imageRef = useRef<HTMLImageElement>(null);
  const src = imageSrc ?? (pose === 'think'
    ? `/monsterImages/meaning/M${character}-think.webp`
    : `/monsterImages/companion/M${character}-${pose}.webp`);

  useEffect(() => {
    const image = imageRef.current;
    if (!image || still || pose === 'wait' || !image.animate) return;
    const preference = window.matchMedia('(prefers-reduced-motion: reduce)');
    const frames = gesture === 'nod' ? ['none', 'translateY(3px) scaleY(.96)', 'none'] : gestures[pose];
    let animation: Animation | undefined;

    function play() {
      if (!image || !image.isConnected || !image.naturalWidth || image.dataset.fallback || document.hidden || preference.matches) return;
      if (isBehindDialog(image)) return;
      const rect = image.getBoundingClientRect();
      if (!rect.width || !rect.height || rect.bottom <= 0 || rect.top >= window.innerHeight) return;
      activeGesture?.cancel();
      animation = image.animate(frames.map(transform => ({ transform })), { duration: 480, easing: 'ease-out' });
      activeGesture = animation;
    }
    function stop() {
      animation?.cancel();
      if (activeGesture === animation) activeGesture = undefined;
    }
    const visibilityChanged = () => { if (document.hidden) stop(); };
    const frame = image.complete ? requestAnimationFrame(play) : undefined;
    if (frame === undefined) image.addEventListener('load', play, { once: true });
    preference.addEventListener('change', stop);
    document.addEventListener('visibilitychange', visibilityChanged);
    return () => {
      if (frame !== undefined) cancelAnimationFrame(frame);
      image.removeEventListener('load', play);
      document.removeEventListener('visibilitychange', visibilityChanged);
      preference.removeEventListener('change', stop);
      stop();
    };
  }, [pose, src, cue, still, gesture]);

  return (
    <span aria-hidden="true" data-companion={pose} className={`daily-companion ${className}`}
      style={{ '--companion-size': `${size}px` } as CSSProperties}>
      <img key={src} ref={imageRef} src={src} alt="" width={size} height={size} decoding="async" draggable={false}
        onError={({ currentTarget }) => {
          if (currentTarget.dataset.fallback) return;
          currentTarget.dataset.fallback = 'true';
          currentTarget.src = `/monsterImages/M${character}.webp`;
        }}
      />
    </span>
  );
}
