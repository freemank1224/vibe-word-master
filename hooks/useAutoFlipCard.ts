import { useEffect, useRef, useState, type HTMLAttributes } from 'react';

/** Give each dashboard face a full five seconds after the user leaves the card. */
export function useAutoFlipCard(paused: boolean) {
  const card = useRef<HTMLDivElement>(null);
  const [flipped, setFlipped] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [inView, setInView] = useState(false);
  const [visible, setVisible] = useState(() => !document.hidden);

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
    if (paused || hovered || focused || !inView || !visible) return;
    const timer = window.setTimeout(() => {
      // A tab switch or dialog dismissal can put a stationary pointer over the card.
      if (card.current?.matches(':hover')) { setHovered(true); return; }
      setFlipped(!flipped);
    }, 5000);
    return () => window.clearTimeout(timer);
  }, [paused, hovered, focused, inView, visible, flipped]);

  const handlers: HTMLAttributes<HTMLDivElement> = {
    onPointerEnter: event => { if (event.pointerType !== 'touch') setHovered(true); },
    onPointerLeave: () => setHovered(false),
    onPointerDownCapture: () => setFocused(false),
    onFocusCapture: event => setFocused(event.target.matches(':focus-visible')),
    onKeyDownCapture: () => setFocused(true),
    onBlurCapture: event => setFocused(event.currentTarget.contains(event.relatedTarget) && event.relatedTarget.matches(':focus-visible')),
  };
  return { card, handlers, flipped, setFlipped, focused, inView, visible };
}
