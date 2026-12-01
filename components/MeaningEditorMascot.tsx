import { DailyCompanion } from './DailyCompanion';
import './MeaningEditorMascot.css';

export function MeaningEditorMascot({ page, day }: { page: number; day: number }) {
  return (
    <div className="meaning-editor-mascot" aria-hidden="true">
      <DailyCompanion pose="think" day={day} size={144} cue={page} />
      <span className="meaning-editor-mascot__thought" />
    </div>
  );
}
