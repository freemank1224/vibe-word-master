import assert from 'node:assert/strict';
import { test } from 'node:test';
import { installInteractionSounds, type InteractionCue } from '../../utils/interactionSounds.ts';

interface TestElement {
  localName: string;
  nodeType: number;
  type?: string;
  parentElement: TestElement | null;
  control?: TestElement;
  isConnected: boolean;
  hasAttribute(name: string): boolean;
  getAttribute(name: string): string | null;
  matches(selector: string): boolean;
  closest(selector: string): TestElement | null;
}

function element(localName: string, attrs: Record<string, string> = {}): TestElement {
  return {
    localName, nodeType: 1, type: localName === 'input' ? attrs.type || 'text' : undefined,
    isConnected: true, parentElement: null,
    hasAttribute: (name: string) => Object.hasOwn(attrs, name),
    getAttribute: (name: string) => attrs[name] ?? null,
    matches: (selector: string) => selector === ':disabled' && Object.hasOwn(attrs, 'disabled'),
    closest(selector) {
      for (let node: TestElement | null = this; node; node = node.parentElement) {
        for (const rule of selector.split(',')) {
          const match = /^\[([\w-]+)(?:="([^"]*)")?\]$/.exec(rule);
          if (match && node.hasAttribute(match[1]) && (match[2] === undefined || node.getAttribute(match[1]) === match[2])) return node;
        }
      }
      return null;
    },
  };
}

function fixture(unlock?: () => void) {
  type Handler = (event: unknown) => void;
  const handlers = new Map<string, Handler>();
  const played: InteractionCue[] = [];
  const doc = {
    defaultView: new EventTarget(),
    hidden: false,
    activeElement: null as ReturnType<typeof element> | null,
    addEventListener: (name: string, handler: Handler) => handlers.set(name, handler),
    removeEventListener: (name: string) => handlers.delete(name),
  };
  const stop = installInteractionSounds(doc as unknown as Document, cue => played.push(cue), unlock);
  function send(type: string, path: ReturnType<typeof element>[], overrides: Record<string, unknown> = {}) {
    path.forEach((node, i) => { node.parentElement = path[i + 1] ?? null; });
    handlers.get(type)?.({ isTrusted: true, button: 0, buttons: 0, detail: 1, pointerType: 'mouse', target: path[0], composedPath: () => path, ...overrides });
  }
  return { doc, played, send, stop };
}

test('nested click targets activate the nearest live control, including inside a keyboard-enabled panel', () => {
  const { played, send, stop } = fixture();
  const panel = element('div', { 'data-ui-sound': 'off', role: 'button' });
  const button = element('button'), icon = element('svg');
  send('click', [icon, button, panel]);
  send('click', [panel]);
  send('click', [icon, element('button', {disabled: ''})]);
  send('click', [button, element('fieldset', {'aria-disabled': 'true'})]);
  send('click', [button, element('section', {'data-ui-sound-muted': 'true'})]);
  send('click', [button], {button: 2});
  send('click', [button], {isTrusted: false});
  send('click', [element('div')]);
  stop();
  send('click', [button]);
  assert.deepEqual(played, ['press']);
});

test('hover dwells once per logical control and spaces the next settled hover while sweeping past others', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const { played, send } = fixture();
  const button = element('button', {'data-ui-sound': 'off'}), icon = element('svg');
  const label = element('label'), input = element('input', {type: 'checkbox'});
  label.control = input;
  send('pointerover', [button]);
  t.mock.timers.tick(60);
  icon.parentElement = button;
  send('pointerout', [button], {relatedTarget: icon});
  send('pointerover', [icon, button]);
  t.mock.timers.tick(20);
  assert.deepEqual(played, ['hover']);
  send('pointerout', [icon, button], {relatedTarget: label});
  send('pointerover', [label]);
  t.mock.timers.tick(50);
  send('pointerout', [label], {relatedTarget: input});
  send('pointerover', [input, label]);
  t.mock.timers.tick(119);
  assert.deepEqual(played, ['hover']);
  t.mock.timers.tick(1);
  assert.deepEqual(played, ['hover', 'hover']);
  send('pointerover', [element('button')]);
  t.mock.timers.tick(20);
  send('pointerover', [element('div', {'data-ui-hover': 'on'})]);
  t.mock.timers.tick(170);
  assert.deepEqual(played, ['hover', 'hover', 'hover']);
});

test('hover cancels when the control disappears or becomes blocked, and on clicks, navigation and cleanup', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const { doc, played, send, stop } = fixture();
  const button = element('button');
  const attrs: Record<string, string> = {};
  const game = element('section', attrs);
  send('pointerover', [button, game]);
  attrs['data-ui-sound-muted'] = 'true';
  t.mock.timers.tick(200);
  delete attrs['data-ui-sound-muted'];
  send('pointerout', [button, game]);
  send('pointerover', [button]);
  button.isConnected = false;
  t.mock.timers.tick(200);
  for (const cancel of ['pointerdown', 'keydown', 'pointerleave', 'pointercancel', 'visibilitychange', 'blur']) {
    const other = element('button');
    send('pointerover', [other]);
    if (cancel === 'blur') doc.defaultView.dispatchEvent(new Event('blur'));
    else send(cancel, [other], {key: 'Tab'});
    t.mock.timers.tick(200);
  }
  send('pointerover', [element('div')]);
  send('pointerover', [element('label')]);
  send('pointerover', [element('button', {disabled:''})]);
  send('pointerover', [element('button', {'data-ui-hover':'off'})]);
  send('pointerover', [element('button')], {pointerType:'touch'});
  send('pointerover', [element('button')], {buttons:1});
  t.mock.timers.tick(200);
  assert.deepEqual(played, []);
  const active = element('button');
  send('pointerover', [active]);
  send('click', [active]);
  t.mock.timers.tick(200);
  send('pointerover', [element('a', {href:'/learn'})]);
  stop();
  t.mock.timers.tick(200);
  assert.deepEqual(played, ['press']);
});

test('a trusted gesture anywhere can unlock audio without turning blank surfaces or Tab into clicks', () => {
  let attempts = 0;
  const { send, played } = fixture(() => { attempts++; });
  const blank = element('main');
  send('pointerover', [blank]);
  send('pointerdown', [blank], {isTrusted: false});
  send('keydown', [blank], {key:'Tab', repeat: true});
  send('pointerdown', [blank]);
  send('keydown', [blank], {key: 'Tab'});
  assert.equal(attempts, 2);
  assert.deepEqual(played, []);
});

test('checkbox labels and selection commits make a single cue; tuning a range does not tick on every input', () => {
  const { played, send } = fixture();
  const label = element('label'), checkbox = element('input', {type:'checkbox'});
  const select = element('select'), range = element('input', {type:'range'});
  send('click', [label]);
  send('click', [checkbox, label]);
  send('change', [checkbox, label]);
  send('click', [select]);
  send('change', [select]);
  for (let i = 0; i < 5; i++) send('input', [range]);
  send('change', [range]);
  send('click', [range]);
  assert.deepEqual(played, ['select', 'select', 'select']);
});

test('native and custom keyboard controls activate once; held keys and composing text are quiet', () => {
  const { played, send } = fixture();
  const button = element('button'), tab = element('div', {role:'tab'});
  send('keydown', [button], {key:'Enter'});
  send('click', [button], {detail:0});
  send('keydown', [button], {key:'Enter', repeat:true});
  send('click', [button], {detail:0});
  send('keyup', [button], {key:'Enter'});
  send('keydown', [tab], {key:' '});
  send('click', [tab], {detail:0,isTrusted:false});
  send('keydown', [tab], {key:'Enter', isComposing:true});
  send('keydown', [tab], {key:'ArrowLeft'});
  assert.deepEqual(played, ['press','select']);
});

test('mousedown-activated panels and dismissible backdrops respect nested controls and static content', () => {
  const { played, send } = fixture();
  const card = element('section', {'data-ui-sound':'pointer'});
  const backdrop = element('div', {'data-ui-sound':'backdrop'});
  const text = element('span'), button = element('button');
  send('pointerdown', [text,card,backdrop]);
  send('click', [text,card,backdrop]);
  send('pointerdown', [button,card,backdrop]);
  send('click', [button,card,backdrop]);
  send('click', [text,backdrop]);
  send('click', [backdrop]);
  assert.deepEqual(played, ['press','press','press']);
});

test('text edits and caret placement are silent; clicking into a field and implicit keyboard submit each sound once', () => {
  const { doc, played, send } = fixture();
  const form = element('form'), field = Object.assign(element('input'), {form});
  send('pointerdown', [field,form]);
  doc.activeElement = field;
  send('click', [field,form]);
  send('pointerdown', [field,form]);
  send('click', [field,form]);
  send('keydown', [field,form], {key:'a'});
  send('input', [field,form]);
  send('change', [field,form]);
  send('keydown', [field,form], {key:'Enter'});
  send('submit', [form], {submitter:null});
  send('keyup', [field,form], {key:'Enter'});
  send('submit', [form], {submitter:null});
  assert.deepEqual(played, ['press','press']);
});
