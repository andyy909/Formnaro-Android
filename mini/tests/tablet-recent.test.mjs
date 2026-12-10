import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createTabletRecent} from '../src/tablet-recent.js';

class FakeElement {
  constructor(tag) {
    this.tagName = String(tag).toUpperCase();
    this.parent = null;
    this.children = [];
    this.attributes = new Map();
    this.dataset = {};
    this.listeners = new Map();
    this.style = {setProperty() {}};
    this.hidden = false;
    this.width = 0;
    this.height = 0;
    this.draws = [];
    this.dataUrl = 'data:image/png;base64,OUT';
    this._text = '';
    this._classes = new Set();
    this.classList = {
      add: (...names) => names.forEach(name => this._classes.add(String(name))),
      remove: (...names) => names.forEach(name => this._classes.delete(String(name))),
      contains: name => this._classes.has(String(name)),
      toggle: (name, force) => {
        const wanted = force === undefined ? !this._classes.has(String(name)) : !!force;
        if (wanted) this._classes.add(String(name));
        else this._classes.delete(String(name));
        return wanted;
      },
    };
  }

  set className(value) {
    this._classes = new Set(String(value || '').split(/\s+/).filter(Boolean));
  }

  get className() {
    return [...this._classes].join(' ');
  }

  set textContent(value) {
    this._text = value == null ? '' : String(value);
    for (const child of this.children) child.parent = null;
    this.children = [];
  }

  get textContent() {
    return this._text + this.children.map(child => child.textContent).join('');
  }

  setAttribute(name, value) {
    this.attributes.set(String(name), String(value));
  }

  getAttribute(name) {
    return this.attributes.get(String(name)) ?? null;
  }

  append(...nodes) {
    for (const node of nodes) {
      if (!node) continue;
      node.parent = this;
      this.children.push(node);
    }
  }

  replaceChildren(...nodes) {
    for (const child of this.children) child.parent = null;
    this.children = [];
    this.append(...nodes);
  }

  after(node) {
    if (!this.parent) return;
    const index = this.parent.children.indexOf(this);
    node.parent = this.parent;
    this.parent.children.splice(index + 1, 0, node);
  }

  remove() {
    if (!this.parent) return;
    const index = this.parent.children.indexOf(this);
    if (index >= 0) this.parent.children.splice(index, 1);
    this.parent = null;
  }

  addEventListener(type, handler) {
    const handlers = this.listeners.get(type) || [];
    handlers.push(handler);
    this.listeners.set(type, handlers);
  }

  click() {
    const event = {stopped: false, stopPropagation() { this.stopped = true; }};
    for (const handler of this.listeners.get('click') || []) handler(event);
    return event;
  }

  getContext(kind) {
    if (kind !== '2d') return null;
    return {drawImage: (...args) => this.draws.push(args)};
  }

  toDataURL(type) {
    if (this.dataUrlError) throw this.dataUrlError;
    this.lastDataType = type;
    return this.dataUrl;
  }

  matches(selector) {
    if (selector.startsWith('#')) return this.id === selector.slice(1);
    if (selector.startsWith('.')) return this.classList.contains(selector.slice(1));
    return this.tagName === selector.toUpperCase();
  }

  querySelector(selector) {
    for (const child of this.children) {
      if (child.matches?.(selector)) return child;
      const nested = child.querySelector?.(selector);
      if (nested) return nested;
    }
    return null;
  }

  querySelectorAll(selector) {
    const found = [];
    for (const child of this.children) {
      if (child.matches?.(selector)) found.push(child);
      found.push(...(child.querySelectorAll?.(selector) || []));
    }
    return found;
  }
}

function makeDocument() {
  const created = [];
  return {
    created,
    createElement(tag) {
      const element = new FakeElement(tag);
      created.push(element);
      return element;
    },
    getElementById() {
      return null;
    },
  };
}

function makeWelcome() {
  const welcome = new FakeElement('div');
  welcome.id = 'welcome';
  const heading = new FakeElement('h2');
  heading.textContent = 'Was möchtest du bauen?';
  const hint = new FakeElement('p');
  hint.textContent = 'Ziehe links eine Form auf die Arbeitsfläche.';
  const demo = new FakeElement('button');
  demo.id = 'demo';
  demo.textContent = 'Mit einer Lochplatte ausprobieren';
  welcome.append(heading, hint, demo);
  return {welcome, heading, hint, demo};
}

function item(id, name, openedAt = Date.now() - 10 * 60 * 1000, image = null) {
  return {id, name, kind: 'mini', openedAt, image};
}

function setup({items = [], openItem = async () => ({ok: true}), rememberImage} = {}) {
  const document = makeDocument();
  let current = items;
  const calls = {opened: [], removed: [], images: []};
  const bridge = {
    async recentList() {
      return {ok: true, items: current};
    },
    async recentRemove(id) {
      calls.removed.push(id);
      current = current.filter(entry => entry.id !== id);
      return {ok: true};
    },
    async recentImage(id, dataUrl) {
      calls.images.push([id, dataUrl]);
      if (rememberImage) return rememberImage(id, dataUrl);
      return {ok: true};
    },
  };
  const recent = createTabletRecent({
    document,
    bridge,
    openItem: async entry => {
      calls.opened.push(entry.id);
      return openItem(entry);
    },
    toast: message => calls.toast = message,
  });
  const {welcome, heading, hint} = makeWelcome();
  return {recent, welcome, heading, hint, document, calls, bridge};
}

const cards = field => field.querySelectorAll('.tablet-recent-card');
const flush = () => new Promise(resolve => setTimeout(resolve, 0));

test('mount removes the demo button and shows no empty area without entries', async () => {
  const {recent, welcome} = setup({items: []});

  await recent.mount(welcome);

  assert.equal(welcome.querySelector('#demo'), null);
  const field = welcome.querySelector('#tablet-recent');
  assert.ok(field);
  assert.equal(field.hidden, true);
  assert.equal(cards(field).length, 0);
  assert.equal(field.querySelector('.tablet-recent-notice'), null);
  assert.equal(field.textContent, '');
});

test('mounting twice keeps a single field with one set of cards', async () => {
  const {recent, welcome, calls} = setup({items: [item('a', 'Erstes')]});

  await recent.mount(welcome);
  await recent.mount(welcome);

  assert.equal(welcome.querySelectorAll('#tablet-recent').length, 1);
  const field = welcome.querySelector('#tablet-recent');
  assert.equal(cards(field).length, 1);
  cards(field)[0].querySelector('.tablet-recent-open').click();
  await flush();
  assert.deepEqual(calls.opened, ['a']);
});

test('cards sit directly under the welcome heading, before the hint', async () => {
  const {recent, welcome, heading, hint} = setup({items: [item('a', 'Erstes')]});

  await recent.mount(welcome);

  const field = welcome.querySelector('#tablet-recent');
  const order = welcome.children;
  assert.equal(order.indexOf(field), order.indexOf(heading) + 1);
  assert.ok(order.indexOf(field) < order.indexOf(hint));
});

test('one entry becomes a card with placeholder image, name, age and remove button', async () => {
  const openedAt = Date.now() - (2 * 60 + 5) * 60 * 1000;
  const {recent, welcome} = setup({items: [item('mini-1', 'Lochplatte', openedAt)]});

  await recent.mount(welcome);

  const field = welcome.querySelector('#tablet-recent');
  assert.equal(field.hidden, false);
  const [card] = cards(field);
  assert.ok(card);
  assert.equal(card.dataset.recentId, 'mini-1');
  assert.equal(card.querySelector('.tablet-recent-image'), null);
  assert.ok(card.querySelector('.tablet-recent-placeholder'));
  assert.equal(card.querySelector('.tablet-recent-name').textContent, 'Lochplatte');
  assert.equal(card.querySelector('.tablet-recent-time').textContent, 'vor 2 Std.');
  assert.equal(card.querySelector('.tablet-recent-remove').textContent, 'Entfernen');
  assert.match(card.querySelector('.tablet-recent-open').getAttribute('aria-label'), /Lochplatte/);
});

test('at most three entries are shown in list order, images included when present', async () => {
  const {recent, welcome} = setup({items: [
    item('a', 'Erstes', Date.now() - 60_000, 'data:image/png;base64,ONE'),
    item('b', 'Zweites'),
    item('c', 'Drittes'),
    item('d', 'Viertes'),
  ]});

  await recent.mount(welcome);

  const field = welcome.querySelector('#tablet-recent');
  const shown = cards(field);
  assert.equal(shown.length, 3);
  assert.deepEqual(shown.map(card => card.dataset.recentId), ['a', 'b', 'c']);
  assert.equal(shown[0].querySelector('.tablet-recent-image').src, 'data:image/png;base64,ONE');
  assert.equal(shown[1].querySelector('.tablet-recent-image'), null);
});

test('names are written as text and never interpreted as markup', async () => {
  const name = '<b>Böse</b> & <img src=x>';
  const {recent, welcome} = setup({items: [item('evil', name)]});

  await recent.mount(welcome);

  const card = cards(welcome.querySelector('#tablet-recent'))[0];
  const label = card.querySelector('.tablet-recent-name');
  assert.equal(label.textContent, name);
  assert.equal(label.children.length, 0);
  assert.equal(card.querySelector('b'), null);
  assert.equal(card.querySelector('img'), null);
  assert.match(card.querySelector('.tablet-recent-open').getAttribute('aria-label'), /<b>Böse<\/b>/);
});

test('a double tap opens an entry only once', async () => {
  let release;
  const {recent, welcome, calls} = setup({
    items: [item('a', 'Erstes')],
    openItem: () => new Promise(resolve => { release = resolve; }),
  });
  await recent.mount(welcome);
  const open = cards(welcome.querySelector('#tablet-recent'))[0].querySelector('.tablet-recent-open');

  open.click();
  open.click();
  open.click();

  assert.deepEqual(calls.opened, ['a']);
  release({ok: true});
  await flush();
  assert.deepEqual(calls.opened, ['a']);
});

test('a missing file shows a message and offers removal from the list', async () => {
  const {recent, welcome, calls} = setup({
    items: [item('gone', 'Altes Teil')],
    openItem: async () => ({ok: false, missing: true, error: 'Datei fehlt'}),
  });
  await recent.mount(welcome);
  const field = welcome.querySelector('#tablet-recent');

  cards(field)[0].querySelector('.tablet-recent-open').click();
  await flush();

  const notice = field.querySelector('.tablet-recent-notice');
  assert.ok(notice);
  assert.match(notice.textContent, /Altes Teil/);
  assert.match(notice.textContent, /nicht mehr vorhanden/);
  const action = field.querySelector('.tablet-recent-notice-action');
  assert.equal(action.textContent, 'Aus Liste entfernen');

  action.click();
  await flush();

  assert.deepEqual(calls.removed, ['gone']);
  assert.equal(cards(field).length, 0);
  assert.equal(field.hidden, true);
  assert.equal(field.querySelector('.tablet-recent-notice'), null);
});

test('remember shrinks large canvases to at most 320x240 and sends PNG data', async () => {
  const {recent, document, calls} = setup();
  const source = new FakeElement('canvas');
  source.width = 640;
  source.height = 480;
  source.dataUrl = 'data:image/png;base64,SOURCE';
  const before = document.created.length;

  const saved = await recent.remember('mini-1', source);

  assert.equal(saved, true);
  assert.deepEqual(calls.images, [['mini-1', 'data:image/png;base64,OUT']]);
  const copy = document.created.slice(before).filter(element => element.tagName === 'CANVAS').at(-1);
  assert.ok(copy);
  assert.equal(copy.width, 320);
  assert.equal(copy.height, 240);
  assert.deepEqual(copy.draws, [[source, 0, 0, 320, 240]]);
  assert.equal(copy.lastDataType, 'image/png');

  const small = new FakeElement('canvas');
  small.width = 200;
  small.height = 100;
  small.dataUrl = 'data:image/png;base64,SMALL';
  assert.equal(await recent.remember('mini-2', small), true);
  assert.deepEqual(calls.images[1], ['mini-2', 'data:image/png;base64,SMALL']);
});

test('remember never throws when creating or storing the image fails', async () => {
  const warnings = [];
  const originalWarn = console.warn;
  console.warn = (...args) => warnings.push(args);
  try {
    const {recent} = setup({
      rememberImage: async () => { throw new Error('Brücke kaputt'); },
    });
    const source = new FakeElement('canvas');
    source.width = 640;
    source.height = 480;

    assert.equal(await recent.remember('mini-1', source), false);
    assert.equal(warnings.length, 1);

    const broken = new FakeElement('canvas');
    broken.width = 100;
    broken.height = 100;
    broken.dataUrlError = new Error('Canvas kaputt');
    assert.equal(await recent.remember('mini-2', broken), false);
    assert.equal(warnings.length, 2);
  } finally {
    console.warn = originalWarn;
  }
});
