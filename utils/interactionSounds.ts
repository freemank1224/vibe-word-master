export type InteractionCue = 'press' | 'select' | 'hover';

const choiceRoles = new Set(['checkbox', 'radio', 'switch', 'tab', 'option', 'menuitemcheckbox', 'menuitemradio']);
const choiceInputs = new Set(['checkbox', 'radio', 'range', 'number', 'date', 'time', 'datetime-local', 'month', 'week', 'color']);
const buttonInputs = new Set(['button', 'submit', 'reset', 'image', 'file']);

function inputType(el: Element) {
  return el.localName === 'input' ? (el as HTMLInputElement).type : '';
}

function isControl(el: Element) {
  const role = el.getAttribute('role') ?? '';
  return el.hasAttribute('data-ui-sound') || el.hasAttribute('contenteditable') && el.getAttribute('contenteditable') !== 'false'
    || ['button', 'input', 'textarea', 'select', 'summary', 'label'].includes(el.localName)
    || (el.localName === 'a' || el.localName === 'area') && el.hasAttribute('href')
    || choiceRoles.has(role) || ['button', 'link', 'menuitem', 'combobox'].includes(role);
}

function ownerOf(event: Event) {
  if (!event.isTrusted) return;
  const path = event.composedPath().filter((part): part is Element => (part as Node).nodeType === 1);
  if (path.some(el => el.hasAttribute('inert') || el.getAttribute('aria-disabled') === 'true'
    || el.getAttribute('data-ui-sound-muted') === 'true')) return;
  const owner = path.find(isControl);
  if (!owner || owner.matches(':disabled') || owner.getAttribute('data-ui-sound') === 'off') return;
  if (owner.getAttribute('data-ui-sound') === 'backdrop' && path[0] !== owner) return;
  return owner;
}

const hoverBlocked = '[hidden],[inert],[aria-disabled="true"],[data-ui-sound-muted="true"],[data-ui-hover="off"]';

/** A label and its field share one hover target. A control with its own click cue can still hover. */
function hoverOwner(target: EventTarget | null): Element | null {
  const start = target as Element | null;
  if (start?.nodeType !== 1 || start.closest(hoverBlocked)) return null;
  for (let el: Element | null = start; el; el = el.parentElement) {
    if (el.localName === 'label' && el.getAttribute('data-ui-hover') !== 'on') {
      const field = (el as HTMLLabelElement).control;
      if (!field) continue;
      return field.matches(':disabled') || field.closest(hoverBlocked) || inputType(field) === 'hidden' ? null : field;
    }
    if (isControl(el) || el.getAttribute('data-ui-hover') === 'on') {
      if (el.matches(':disabled') || inputType(el) === 'hidden') return null;
      if (el.getAttribute('data-ui-sound') === 'backdrop' && el !== start) return null;
      return el;
    }
  }
  return null;
}

function isValueControl(owner: Element) {
  return owner.localName === 'select' || choiceInputs.has(inputType(owner));
}

function isTextField(owner: Element) {
  const type = inputType(owner);
  return owner.localName === 'textarea' || (owner as HTMLElement).isContentEditable
    || !!type && type !== 'hidden' && !choiceInputs.has(type) && !buttonInputs.has(type);
}

function cueFor(owner: Element): InteractionCue {
  const explicit = owner.getAttribute('data-ui-sound');
  if (explicit === 'press' || explicit === 'select') return explicit;
  return isValueControl(owner) || choiceRoles.has(owner.getAttribute('role') ?? '')
    || owner.hasAttribute('aria-expanded') || owner.hasAttribute('aria-pressed') ? 'select' : 'press';
}

/** Delegate to actual activations, including portals and controls mounted after setup. */
export function installInteractionSounds(doc: Document, play: (cue: InteractionCue) => void, unlock?: () => void) {
  let alreadyFocusedField: Element | null = null;
  let enterForm: HTMLFormElement | null = null;
  let repeatedKey = false;
  let hovered: Element | null = null;
  let hoverTarget: EventTarget | null = null;
  let hoverTimer: ReturnType<typeof setTimeout> | undefined;
  let nextHoverAt = 0;

  function cancelHoverTimer() {
    if (hoverTimer === undefined) return;
    clearTimeout(hoverTimer);
    hoverTimer = undefined;
  }

  function leaveHover() {
    cancelHoverTimer();
    hovered = null;
    hoverTarget = null;
  }

  function pointerOver(event: PointerEvent) {
    if (!event.isTrusted || event.pointerType !== 'mouse') return;
    if (event.buttons || doc.hidden) { leaveHover(); return; }
    const owner = hoverOwner(event.target);
    hoverTarget = event.target;
    if (owner === hovered) return;
    cancelHoverTimer();
    hovered = owner;
    if (!owner) return;
    // Short flyovers stay silent. If the user settles on the next control, honor
    // the dwell and the minimum spacing between sounds, even in a dense toolbar.
    const delay = Math.max(80, Math.min(170, nextHoverAt - Date.now()));
    hoverTimer = setTimeout(() => {
      hoverTimer = undefined;
      if (doc.hidden || !owner.isConnected || hoverOwner(hoverTarget) !== owner) return;
      nextHoverAt = Date.now() + 170;
      play('hover');
    }, delay);
  }

  function pointerOut(event: PointerEvent) {
    if (event.isTrusted && event.pointerType === 'mouse' && hoverOwner(event.relatedTarget) !== hovered) leaveHover();
  }

  function pointerDown(event: PointerEvent) {
    if (!event.isTrusted) return;
    cancelHoverTimer();
    alreadyFocusedField = null;
    repeatedKey = false;
    enterForm = null;
    if (event.button !== 0) return;
    unlock?.();
    const owner = ownerOf(event);
    if (!owner) return;
    const field = owner.localName === 'label' ? (owner as HTMLLabelElement).control : owner;
    if (field && isTextField(field) && doc.activeElement === field) alreadyFocusedField = field;
    if (owner.getAttribute('data-ui-sound') === 'pointer') play('press');
  }

  function click(event: MouseEvent) {
    if (event.isTrusted) cancelHoverTimer();
    if (event.button !== 0 || (event.detail === 0 && repeatedKey)) return;
    const owner = ownerOf(event);
    if (!owner || owner.localName === 'label' || inputType(owner) === 'hidden') return;
    // The browser forwards label activation, and checkboxes, radios and selects emit change.
    // A second click in an editor is usually caret placement, rather than a new activation.
    if (isValueControl(owner) || owner === alreadyFocusedField) return;
    if (owner.getAttribute('data-ui-sound') === 'pointer' && event.detail > 0) return;
    play(cueFor(owner));
  }

  function change(event: Event) {
    const owner = ownerOf(event);
    if (!repeatedKey && owner && isValueControl(owner)) play(cueFor(owner));
  }

  function keyDown(event: KeyboardEvent) {
    if (!event.isTrusted) return;
    cancelHoverTimer();
    if (!event.repeat) unlock?.();
    enterForm = null;
    alreadyFocusedField = null;
    repeatedKey = event.repeat;
    if (event.repeat || event.isComposing || event.keyCode === 229 || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const owner = ownerOf(event);
    if (!owner) return;
    if (event.key === 'Enter' && owner.localName === 'input' && isTextField(owner)) {
      enterForm = (owner as HTMLInputElement).form;
      return;
    }
    // Native controls synthesize a click or change for keyboard activation. Custom
    // controls handle the key themselves; their .click() calls are untrusted.
    if (['button', 'input', 'textarea', 'select', 'summary', 'a', 'area', 'label'].includes(owner.localName)
      || isTextField(owner) || owner.getAttribute('data-ui-sound') === 'backdrop') return;
    if (owner === event.target) play(cueFor(owner));
  }

  function keyUp() {
    repeatedKey = false;
    enterForm = null;
  }

  function submit(event: SubmitEvent) {
    // Forms without a submit button can submit directly on Enter, with no click.
    if (event.isTrusted && !event.submitter && enterForm && enterForm === event.target
      && !enterForm.closest('[data-ui-sound="off"],[data-ui-sound-muted="true"],[inert]')) play('press');
    enterForm = null;
  }

  doc.addEventListener('pointerdown', pointerDown, true);
  doc.addEventListener('pointerover', pointerOver, true);
  doc.addEventListener('pointerout', pointerOut, true);
  doc.addEventListener('pointerleave', leaveHover);
  doc.addEventListener('pointercancel', leaveHover, true);
  doc.addEventListener('visibilitychange', leaveHover);
  doc.defaultView?.addEventListener('blur', leaveHover);
  doc.addEventListener('click', click, true);
  doc.addEventListener('change', change, true);
  doc.addEventListener('keydown', keyDown, true);
  doc.addEventListener('keyup', keyUp, true);
  doc.addEventListener('submit', submit, true);
  return () => {
    leaveHover();
    doc.defaultView?.removeEventListener('blur', leaveHover);
    doc.removeEventListener('visibilitychange', leaveHover);
    doc.removeEventListener('pointercancel', leaveHover, true);
    doc.removeEventListener('pointerleave', leaveHover);
    doc.removeEventListener('pointerout', pointerOut, true);
    doc.removeEventListener('pointerover', pointerOver, true);
    doc.removeEventListener('pointerdown', pointerDown, true);
    doc.removeEventListener('click', click, true);
    doc.removeEventListener('change', change, true);
    doc.removeEventListener('keydown', keyDown, true);
    doc.removeEventListener('keyup', keyUp, true);
    doc.removeEventListener('submit', submit, true);
  };
}
