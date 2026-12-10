import test from 'node:test';
import assert from 'node:assert/strict';

import { installToolHints } from '../../src/tool-hints.js';

class FakeEventTarget {
  constructor() {
    this.listeners = new Map();
  }
  addEventListener(type, listener, options) {
    const capture = typeof options === 'boolean' ? options : Boolean(options?.capture);
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push({ listener, capture });
  }
  removeEventListener(type, listener, options) {
    const capture = typeof options === 'boolean' ? options : Boolean(options?.capture);
    const list = this.listeners.get(type) ?? [];
    this.listeners.set(
      type,
      list.filter((entry) => entry.listener !== listener || entry.capture !== capture),
    );
  }
  _fire(type, event, capture) {
    for (const entry of [...(this.listeners.get(type) ?? [])]) {
      if (entry.capture !== capture) continue;
      event.currentTarget = this;
      entry.listener(event);
      if (event._immediate) return;
    }
  }
  dispatch(type, props = {}) {
    const event = {
      type,
      bubbles: props.bubbles !== false,
      cancelable: true,
      ...props,
      target: this,
      currentTarget: null,
      defaultPrevented: false,
      _stopped: false,
      _immediate: false,
      preventDefault() {
        this.defaultPrevented = true;
      },
      stopPropagation() {
        this._stopped = true;
      },
      stopImmediatePropagation() {
        this._stopped = true;
        this._immediate = true;
      },
    };
    const rootToTarget = [];
    for (let node = this; node; node = node.parentNode) rootToTarget.push(node);
    rootToTarget.reverse();
    for (let index = 0; index < rootToTarget.length; index += 1) {
      const node = rootToTarget[index];
      const atTarget = index === rootToTarget.length - 1;
      node._fire(type, event, true);
      if (event._immediate) return event;
      if (event._stopped && !atTarget) return event;
      if (atTarget) {
        node._fire(type, event, false);
        if (event._immediate) return event;
      }
    }
    if (!event.bubbles || event._stopped) return event;
    for (let index = rootToTarget.length - 2; index >= 0; index -= 1) {
      rootToTarget[index]._fire(type, event, false);
      if (event._immediate || event._stopped) break;
    }
    return event;
  }
}

class FakeNode extends FakeEventTarget {
  constructor(tagName, ownerDocument) {
    super();
    this.tagName = String(tagName).toUpperCase();
    this.nodeType = 1;
    this.ownerDocument = ownerDocument ?? null;
    this.parentNode = null;
    this.children = [];
    this.attributes = new Map();
    this.dataset = {};
    this.style = {};
    this._text = '';
    this.hidden = false;
    this.disabled = false;
    this.rect = null;
    this.offsetWidth = 0;
    this.offsetHeight = 0;
    this.classList = {
      add: (...names) => names.forEach((name) => this.classList._set.add(name)),
      remove: (...names) => names.forEach((name) => this.classList._set.delete(name)),
      _set: new Set(),
    };
  }
  get textContent() {
    if (this.children.length) return this.children.map((child) => child.textContent).join('');
    return this._text;
  }
  set textContent(value) {
    this._text = String(value);
    for (const child of this.children) child.parentNode = null;
    this.children = [];
  }
  get id() {
    return this.getAttribute('id') ?? '';
  }
  set id(value) {
    this.setAttribute('id', value);
  }
  get className() {
    return this.getAttribute('class') ?? '';
  }
  set className(value) {
    this.setAttribute('class', value);
  }
  setAttribute(name, value) {
    this.attributes.set(name, String(value));
  }
  getAttribute(name) {
    return this.attributes.get(name) ?? null;
  }
  hasAttribute(name) {
    return this.attributes.has(name);
  }
  removeAttribute(name) {
    this.attributes.delete(name);
  }
  append(...nodes) {
    for (const node of nodes) {
      node.parentNode = this;
      this.children.push(node);
    }
  }
  appendChild(node) {
    this.append(node);
    return node;
  }
  remove() {
    if (!this.parentNode) return;
    this.parentNode.children = this.parentNode.children.filter((child) => child !== this);
    this.parentNode = null;
  }
  contains(node) {
    for (let current = node; current; current = current.parentNode) {
      if (current === this) return true;
    }
    return false;
  }
  getBoundingClientRect() {
    if (this.rect) return { ...this.rect };
    if (this.ownerDocument?.hintSize && this.id === 'tool-hint') {
      const { width, height } = this.ownerDocument.hintSize;
      return { left: 0, top: 0, right: width, bottom: height, width, height };
    }
    return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };
  }
}

class FakeDocument extends FakeNode {
  constructor(view) {
    super('#document', null);
    this.nodeType = 9;
    this.ownerDocument = null;
    this.defaultView = view;
    this.documentElement = new FakeNode('html', this);
    this.body = new FakeNode('body', this);
    this.documentElement.append(this.body);
    this.append(this.documentElement);
    this.hintSize = null;
    this.pointElements = [];
  }
  createElement(tagName) {
    return new FakeNode(tagName, this);
  }
  elementsFromPoint() {
    return this.pointElements;
  }
  querySelectorAll(selector) {
    if (selector !== 'dialog[open]') throw new Error(`Unknown selector: ${selector}`);
    const found = [];
    const visit = (node) => {
      for (const child of node.children) {
        if (child.tagName === 'DIALOG' && child.hasAttribute('open')) found.push(child);
        visit(child);
      }
    };
    visit(this);
    return found;
  }
  getElementById(id) {
    let found = null;
    const visit = (node) => {
      for (const child of node.children) {
        if (found) return;
        if (child.getAttribute('id') === id) {
          found = child;
          return;
        }
        visit(child);
      }
    };
    visit(this);
    return found;
  }
}

class FakeView extends FakeEventTarget {
  constructor() {
    super();
    this.now = 0;
    this.nextTimer = 0;
    this.timers = new Map();
    this.innerWidth = 1024;
    this.innerHeight = 768;
  }
  setTimeout(callback, delay = 0) {
    const id = ++this.nextTimer;
    this.timers.set(id, { callback, at: this.now + Number(delay) || this.now });
    return id;
  }
  clearTimeout(id) {
    this.timers.delete(id);
  }
  advance(milliseconds) {
    const end = this.now + milliseconds;
    while (true) {
      let next = null;
      for (const [id, timer] of this.timers) {
        if (timer.at > end) continue;
        if (!next || timer.at < next.timer.at) next = { id, timer };
      }
      if (!next) break;
      this.timers.delete(next.id);
      this.now = next.timer.at;
      next.timer.callback();
    }
    this.now = end;
  }
}

function setup() {
  const view = new FakeView();
  const document = new FakeDocument(view);
  return { document, view };
}

function addTool(document, { tag = 'button', hint = '', rect = { left: 100, top: 100, width: 60, height: 60 }, attributes = {} } = {}) {
  const element = document.createElement(tag);
  element.rect = {
    ...rect,
    right: rect.left + rect.width,
    bottom: rect.top + rect.height,
  };
  if (hint) element.dataset.hint = hint;
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  document.body.append(element);
  return element;
}

function install(document, extra = {}) {
  return installToolHints({
    root: document,
    hintFor: (element) => element.dataset.hint ?? null,
    ...extra,
  });
}

function pointer(target, type, options = {}) {
  return target.dispatch(type, {
    pointerId: options.id ?? 1,
    pointerType: options.pointerType ?? 'touch',
    isPrimary: options.isPrimary ?? true,
    button: options.button ?? 0,
    clientX: options.x ?? 100,
    clientY: options.y ?? 100,
  });
}

test('Halten zeigt genau ein Hinweisfeld neben dem Werkzeug und stellt aria-describedby wieder her', () => {
  const { document, view } = setup();
  const button = addTool(document, { hint: 'Kopieren', rect: { left: 100, top: 100, width: 60, height: 60 } });
  document.hintSize = { width: 180, height: 40 };
  const api = install(document);

  pointer(button, 'pointerdown', { x: 120, y: 120 });
  view.advance(519);
  assert.equal(document.getElementById('tool-hint'), null);
  view.advance(1);

  const hint = document.getElementById('tool-hint');
  assert.ok(hint);
  assert.equal(hint.getAttribute('id'), 'tool-hint');
  assert.equal(hint.getAttribute('role'), 'tooltip');
  assert.equal(hint.textContent, 'Kopieren');
  assert.equal(hint.parentNode, document.body);
  assert.equal(button.getAttribute('aria-describedby'), 'tool-hint');
  assert.equal(hint.style.position, 'fixed');
  assert.equal(hint.style.left, '168px');
  assert.equal(hint.style.top, '168px');

  pointer(button, 'pointerup', { x: 120, y: 120 });
  view.advance(2499);
  assert.ok(document.getElementById('tool-hint'));
  view.advance(1);
  assert.equal(document.getElementById('tool-hint'), null);
  assert.equal(button.getAttribute('aria-describedby'), null);

  api.dispose();
});

test('Hinweis bleibt im Fenster eingepasst', () => {
  const { document, view } = setup();
  const button = addTool(document, { hint: 'Weit rechts unten', rect: { left: 980, top: 700, width: 40, height: 40 } });
  document.hintSize = { width: 180, height: 40 };
  install(document);

  pointer(button, 'pointerdown', { x: 1000, y: 720 });
  view.advance(520);
  const hint = document.getElementById('tool-hint');
  assert.ok(hint);
  const left = Number.parseFloat(hint.style.left);
  const top = Number.parseFloat(hint.style.top);
  assert.ok(left >= 8, `left ${left}`);
  assert.ok(left + 180 <= 1024 - 8, `left ${left}`);
  assert.ok(top >= 8, `top ${top}`);
  assert.ok(top + 40 <= 768 - 8, `top ${top}`);
});

test('Finger, Stift und linke Maustaste halten; rechte Maustaste nicht', () => {
  for (const pointerType of ['touch', 'pen', 'mouse']) {
    const { document, view } = setup();
    const button = addTool(document, { hint: `Hinweis ${pointerType}` });
    install(document);
    pointer(button, 'pointerdown', { pointerType, button: 0 });
    view.advance(520);
    assert.ok(document.getElementById('tool-hint'), pointerType);
  }

  const { document, view } = setup();
  const button = addTool(document, { hint: 'Nicht bei rechts' });
  install(document);
  pointer(button, 'pointerdown', { pointerType: 'mouse', button: 2 });
  view.advance(520);
  assert.equal(document.getElementById('tool-hint'), null);
});

test('Bewegung über 8 px, pointercancel, Scrollen und zweiter Zeiger vor Ablauf verhindern den Hinweis', () => {
  const moves = [
    { name: '8 px', dx: 8, dy: 0, shows: true },
    { name: '8 px vertikal', dx: 0, dy: 8, shows: true },
    { name: '9 px', dx: 9, dy: 0, shows: false },
    { name: 'diagonal über 8 px', dx: 6, dy: 6, shows: false },
  ];
  for (const move of moves) {
    const { document, view } = setup();
    const button = addTool(document, { hint: 'Bewegung' });
    install(document);
    pointer(button, 'pointerdown', { x: 120, y: 120 });
    view.advance(100);
    pointer(button, 'pointermove', { x: 120 + move.dx, y: 120 + move.dy });
    view.advance(420);
    assert.equal(Boolean(document.getElementById('tool-hint')), move.shows, move.name);
  }

  {
    const { document, view } = setup();
    const button = addTool(document, { hint: 'Abgebrochen' });
    install(document);
    pointer(button, 'pointerdown', { x: 120, y: 120 });
    view.advance(200);
    pointer(button, 'pointercancel', { x: 120, y: 120 });
    view.advance(1000);
    assert.equal(document.getElementById('tool-hint'), null);
  }

  {
    const { document, view } = setup();
    const button = addTool(document, { hint: 'Scrollen' });
    install(document);
    pointer(button, 'pointerdown', { x: 120, y: 120 });
    view.advance(200);
    document.body.dispatch('scroll', { bubbles: false });
    view.advance(1000);
    assert.equal(document.getElementById('tool-hint'), null);
  }

  {
    const { document, view } = setup();
    const button = addTool(document, { hint: 'Erster Zeiger' });
    install(document);
    pointer(button, 'pointerdown', { id: 1, x: 120, y: 120 });
    view.advance(200);
    pointer(button, 'pointerdown', { id: 2, isPrimary: false, x: 180, y: 180 });
    view.advance(1000);
    assert.equal(document.getElementById('tool-hint'), null);
  }
});

test('Erschienener Hinweis unterdrückt genau einen Klick, spätestens 400 ms wieder frei', () => {
  {
    const { document, view } = setup();
    const button = addTool(document, { hint: 'Klick unterdrücken' });
    const clicks = [];
    button.addEventListener('click', () => clicks.push(1));
    install(document);
    pointer(button, 'pointerdown');
    view.advance(520);
    assert.ok(document.getElementById('tool-hint'));
    pointer(button, 'pointerup');
    const suppressed = button.dispatch('click');
    assert.equal(suppressed.defaultPrevented, true);
    assert.deepEqual(clicks, []);

    const free = button.dispatch('click');
    assert.equal(free.defaultPrevented, false);
    assert.deepEqual(clicks, [1]);
  }

  {
    const { document, view } = setup();
    const button = addTool(document, { hint: 'Nach 400 ms frei' });
    const clicks = [];
    button.addEventListener('click', () => clicks.push(1));
    install(document);
    pointer(button, 'pointerdown');
    view.advance(520);
    pointer(button, 'pointerup');
    view.advance(400);
    const free = button.dispatch('click');
    assert.equal(free.defaultPrevented, false);
    assert.deepEqual(clicks, [1]);
  }

  {
    const { document, view } = setup();
    const button = addTool(document, { hint: 'Kurzer Klick' });
    const clicks = [];
    button.addEventListener('click', () => clicks.push(1));
    install(document);
    pointer(button, 'pointerdown');
    view.advance(100);
    pointer(button, 'pointerup');
    const free = button.dispatch('click');
    assert.equal(free.defaultPrevented, false);
    assert.deepEqual(clicks, [1]);
    view.advance(1000);
    assert.equal(document.getElementById('tool-hint'), null);
  }

  {
    const { document, view } = setup();
    const button = addTool(document, { hint: 'Nach Escape' });
    const clicks = [];
    button.addEventListener('click', () => clicks.push(1));
    install(document);
    pointer(button, 'pointerdown');
    view.advance(520);
    assert.ok(document.getElementById('tool-hint'));
    button.dispatch('keydown', { key: 'Escape' });
    pointer(button, 'pointerup');
    const suppressed = button.dispatch('click');
    assert.equal(suppressed.defaultPrevented, true);
    assert.deepEqual(clicks, []);
  }
});

test('Schließt 2,5 s nach dem Loslassen, bei neuem Zeiger, Escape, Fenstergröße und visibilitychange', () => {
  {
    const { document, view } = setup();
    const button = addTool(document, { hint: 'Timer' });
    install(document);
    pointer(button, 'pointerdown');
    view.advance(520);
    pointer(button, 'pointerup');
    view.advance(2499);
    assert.ok(document.getElementById('tool-hint'));
    view.advance(1);
    assert.equal(document.getElementById('tool-hint'), null);
  }

  {
    const { document, view } = setup();
    const button = addTool(document, { hint: 'Neuer Zeiger' });
    install(document);
    pointer(button, 'pointerdown', { id: 1 });
    view.advance(520);
    pointer(button, 'pointerdown', { id: 2, isPrimary: false });
    assert.equal(document.getElementById('tool-hint'), null);
  }

  {
    const { document, view } = setup();
    const button = addTool(document, { hint: 'Escape' });
    install(document);
    pointer(button, 'pointerdown');
    view.advance(520);
    button.dispatch('keydown', { key: 'Escape' });
    assert.equal(document.getElementById('tool-hint'), null);
  }

  {
    const { document, view } = setup();
    const button = addTool(document, { hint: 'Resize' });
    install(document);
    pointer(button, 'pointerdown');
    view.advance(520);
    view.dispatch('resize');
    assert.equal(document.getElementById('tool-hint'), null);
  }

  {
    const { document, view } = setup();
    const button = addTool(document, { hint: 'Sichtbarkeit' });
    install(document);
    pointer(button, 'pointerdown');
    view.advance(520);
    document.dispatch('visibilitychange');
    assert.equal(document.getElementById('tool-hint'), null);
  }
});

test('Ignoriert select, input, textarea und [contenteditable]', () => {
  const cases = [
    { tag: 'select' },
    { tag: 'input' },
    { tag: 'textarea' },
    { tag: 'div', attributes: { contenteditable: '' } },
  ];
  for (const item of cases) {
    const { document, view } = setup();
    const element = addTool(document, { ...item, hint: 'Ignorieren' });
    install(document);
    pointer(element, 'pointerdown');
    view.advance(520);
    assert.equal(document.getElementById('tool-hint'), null, item.tag);
    assert.equal(element.getAttribute('aria-describedby'), null, item.tag);
  }

  const { document, view } = setup();
  const editor = addTool(document, { tag: 'div', attributes: { contenteditable: 'true' } });
  const child = document.createElement('span');
  child.dataset.hint = 'Im Editor';
  editor.append(child);
  install(document);
  pointer(child, 'pointerdown');
  view.advance(520);
  assert.equal(document.getElementById('tool-hint'), null);
});

test('Verhindert contextmenu nur während eines sichtbaren Hinweises', () => {
  const { document, view } = setup();
  const button = addTool(document, { hint: 'Kontextmenü' });
  const api = install(document);

  assert.equal(button.dispatch('contextmenu').defaultPrevented, false);
  pointer(button, 'pointerdown');
  view.advance(520);
  assert.equal(button.dispatch('contextmenu').defaultPrevented, true);
  api.close();
  assert.equal(button.dispatch('contextmenu').defaultPrevented, false);
});

test('Findet gesperrte Schaltflächen über elementsFromPoint', () => {
  const { document, view } = setup();
  const toolbar = addTool(document, { tag: 'div' });
  const disabled = addTool(document, { hint: 'Löschen ist gesperrt' });
  disabled.disabled = true;
  document.pointElements = [disabled];
  install(document);

  pointer(toolbar, 'pointerdown');
  view.advance(520);
  assert.ok(document.getElementById('tool-hint'));
  assert.equal(document.getElementById('tool-hint').textContent, 'Löschen ist gesperrt');
  assert.equal(disabled.getAttribute('aria-describedby'), 'tool-hint');
});

test('Hängt das Hinweisfeld in den obersten offenen Dialog, sonst in body, und erhält alte aria-describedby', () => {
  const { document, view } = setup();
  const first = document.createElement('dialog');
  first.setAttribute('open', '');
  document.body.append(first);
  const second = document.createElement('dialog');
  second.setAttribute('open', '');
  document.body.append(second);
  const button = addTool(document, { hint: 'Im Dialog', attributes: { 'aria-describedby': 'status note' } });
  second.append(button);
  const api = install(document);

  pointer(button, 'pointerdown');
  view.advance(520);
  const dialogHint = document.getElementById('tool-hint');
  assert.equal(dialogHint.parentNode, second);
  assert.equal(button.getAttribute('aria-describedby'), 'status note tool-hint');

  api.close();
  assert.equal(button.getAttribute('aria-describedby'), 'status note');
  assert.equal(document.getElementById('tool-hint'), null);

  first.removeAttribute('open');
  second.removeAttribute('open');
  const outside = addTool(document, { hint: 'Ohne Dialog' });
  pointer(outside, 'pointerdown');
  view.advance(520);
  assert.equal(document.getElementById('tool-hint').parentNode, document.body);
});

test('Escape schließt den Hinweis auch, wenn das Werkzeug die Taste nicht weiterreicht', () => {
  const { document, view } = setup();
  const button = addTool(document, { hint: 'Escape abfangen' });
  button.addEventListener('keydown', (event) => event.stopPropagation());
  install(document);
  pointer(button, 'pointerdown');
  view.advance(520);
  assert.ok(document.getElementById('tool-hint'));

  button.dispatch('keydown', { key: 'Escape' });
  assert.equal(document.getElementById('tool-hint'), null);
});

test('Gesperrte Schaltfläche unter einem Werkzeug mit eigenem Hinweis gewinnt', () => {
  const { document, view } = setup();
  const toolbar = addTool(document, { tag: 'div', hint: 'Werkzeugleiste' });
  const disabled = addTool(document, { hint: 'Löschen ist gesperrt' });
  disabled.disabled = true;
  document.pointElements = [disabled];
  install(document);

  pointer(toolbar, 'pointerdown');
  view.advance(520);
  assert.equal(document.getElementById('tool-hint').textContent, 'Löschen ist gesperrt');
  assert.equal(disabled.getAttribute('aria-describedby'), 'tool-hint');
});

test('enabled, close und dispose räumen Zustand und Ereignisse auf', () => {
  const { document, view } = setup();
  const button = addTool(document, { hint: 'Gesteuert' });
  let enabled = false;
  const api = install(document, { enabled: () => enabled });

  pointer(button, 'pointerdown');
  view.advance(520);
  assert.equal(document.getElementById('tool-hint'), null);

  enabled = true;
  pointer(button, 'pointerdown');
  view.advance(100);
  api.close();
  view.advance(1000);
  assert.equal(document.getElementById('tool-hint'), null);

  pointer(button, 'pointerdown');
  view.advance(520);
  assert.ok(document.getElementById('tool-hint'));
  api.dispose();
  assert.equal(document.getElementById('tool-hint'), null);
  assert.equal(button.getAttribute('aria-describedby'), null);

  pointer(button, 'pointerdown');
  view.advance(1000);
  assert.equal(document.getElementById('tool-hint'), null);
});
