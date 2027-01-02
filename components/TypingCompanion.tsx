import { useLanguage } from '../contexts/LanguageContext';
import type { useTypingMusic } from '../hooks/useTypingMusic';
import { DailyCompanion, type CompanionPose } from './DailyCompanion';
import './TypingCompanion.css';

type Music = ReturnType<typeof useTypingMusic>;

// The existing mark layer tracks the centred text, including when long words shrink.
// Keep the native input, selection, and caret entirely untouched.
export function LetterSpark({ beat, value }: { beat: Music['beat']; value: string }) {
  if (!beat?.showSpark) return null;
  return (
    <span key={beat.id} className="lwi-mark typing-spark font-serif tracking-[0.04em]" data-note={beat.note} aria-hidden="true">
      <span>{value.slice(0, beat.index)}<i>{value[beat.index]}</i>{value.slice(beat.index + 1)}</span>
    </span>
  );
}

interface Props {
  music: Music;
  pose: CompanionPose;
  cue?: string | number;
  keepToggle?: boolean;
  onRefocus: () => void;
}

export function TypingCompanion({ music, pose, cue, keepToggle, onRefocus }: Props) {
  const { isZh } = useLanguage();
  const { beat, strikeId, enabled, canPlay } = music;
  const done = pose === 'celebrate';
  const label = isZh ? '打字琴音' : 'Typing sounds';
  return (
    <div className="typing-companion" data-done={done}>
      <DailyCompanion size={136} pose={pose} gesture={done || strikeId ? 'nod' : undefined}
        cue={strikeId ? `beat-${strikeId}` : cue} />
      <div className="typing-keys" aria-hidden="true">
        {[0, 1, 2, 3, 4].map(note => (
          <span key={note} data-note={note} data-lit={beat?.note === note}>
            {beat?.note === note && <i key={beat.id}>♪</i>}
          </span>
        ))}
      </div>
      {(!done || keepToggle) && (
        <button type="button" className="typing-sound" data-ui-sound="off" data-ui-hover="off"
          disabled={!canPlay} aria-label={label} aria-pressed={enabled}
          title={canPlay ? (isZh ? '开关打字琴音，单词照常朗读' : 'Toggle typing sounds. Word audio stays on.')
            : (isZh ? '界面和怪兽音效已关闭' : 'Interface and monster sounds are off')}
          onMouseDown={event => event.preventDefault()} onClick={() => { music.toggle(); onRefocus(); }}>
          <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none">
            <path d="M10 6 5 10H2v4h3l5 4z" />
            {enabled ? <path d="M14 9q3 3 0 6m4-9q6 6 0 12" /> : <path d="m15 9 6 6m0-6-6 6" />}
          </svg>
          {isZh ? (enabled ? '琴音开' : '琴音关') : enabled ? 'Notes on' : 'Notes off'}
        </button>
      )}
    </div>
  );
}
