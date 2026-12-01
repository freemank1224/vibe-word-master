import { playInteractionSound } from '../../utils/companionSound';
import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';
import confetti from 'canvas-confetti';

interface RewardDialogProps {
  label: string;
  onClose: () => void;
  children: ReactNode;
  cue?: string;
  compact?: boolean;
}

export function RewardDialog({ label, onClose, children, cue, compact }: RewardDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  useEffect(() => {
    if (!canvasRef.current) return;
    const burst = confetti.create(canvasRef.current, { resize: true });
    void burst({
      particleCount: compact ? 40 : 60,
      spread: 70,
      origin: { y: 0.55 },
      colors: ['#fbbf24', '#fde68a', '#00f0ff', '#ffffff'],
      disableForReducedMotion: true,
    });
    return () => burst.reset();
  }, [compact, cue]);

  return (
    <dialog data-ui-sound="backdrop" ref={dialogRef} aria-label={label}
      onCancel={event => { event.preventDefault(); playInteractionSound('press'); onClose(); }}
      onClick={event => { if (event.target === event.currentTarget) onClose(); }}
      className={`fixed inset-0 m-0 h-full w-full max-h-none max-w-none items-center justify-center overflow-auto border-0 bg-transparent p-4 text-white open:flex ${compact ? 'backdrop:bg-black/40' : 'backdrop:bg-black/80 backdrop:backdrop-blur-sm'}`}>
      {children}
      <canvas ref={canvasRef} aria-hidden="true" className="pointer-events-none fixed inset-0 z-10 h-full w-full" />
    </dialog>
  );
}
