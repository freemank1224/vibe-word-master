import { useState } from 'react';
import './MeaningEditorMascot.css';

export function MeaningEditorMascot() {
  // Keep the same companion until the editor closes, even across midnight.
  const [day] = useState(() => new Date().getDay());
  const [usePortrait, setUsePortrait] = useState(false);
  const image = usePortrait
    ? `/monsterImages/M${day}.webp`
    : `/monsterImages/meaning/M${day}-think.webp`;

  return (
    <div className="meaning-editor-mascot" aria-hidden="true">
      <img
        className="meaning-editor-mascot__character"
        src={image}
        alt=""
        width={112}
        height={112}
        decoding="async"
        draggable={false}
        onError={usePortrait ? undefined : () => setUsePortrait(true)}
      />
      <span className="meaning-editor-mascot__thought" />
    </div>
  );
}
