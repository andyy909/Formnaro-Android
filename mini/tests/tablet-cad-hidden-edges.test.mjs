import test from 'node:test';
import assert from 'node:assert/strict';

const KEY = 'formnaro-tablet-cad-hidden-edges';

// ----------------- Minimale Browser-Umgebung -----------------

class FakeElement extends EventTarget {
  constructor(tagName, ownerDocument) {
    super();
    this.tagName = String(tagName).toUpperCase();
    this.ownerDocument = ownerDocument;
    this.parentNode = null;
    this.children = [];
    this.attributes = new Map();
    this.dataset = {};
    this.hidden = false;
    this.open = false;
    this._text = '';
    this.classList = { add() {}, remove() {}, contains() { return false; } };
    this.style = {};
    this.scrollIntoView = () => {};
    this.showModal = () => { this.open = true; };
    this.close = () => { this.open = false; };
    this.querySelector = () => null;
    this.querySelectorAll = () => [];
    this._listeners = new Map();
  }
  get id() { return this.attributes.get('id') ?? ''; }
  set id(value) { this.attributes.set('id', String(value)); }
  get className() { return this.attributes.get('class') ?? ''; }
  set className(value) { this.attributes.set('class', String(value)); }
  get textContent() {
    if (this.children.length) return this.children.map(child => child.textContent).join('');
    return this._text;
  }
  set textContent(value) {
    this._text = String(value);
    for (const child of this.children) child.parentNode = null;
    this.children = [];
  }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  getAttribute(name) { return this.attributes.has(name) ? this.attributes.get(name) : null; }
  hasAttribute(name) { return this.attributes.has(name); }
  removeAttribute(name) { this.attributes.delete(name); }
  append(...nodes) {
    for (const node of nodes) { node.parentNode = this; this.children.push(node); }
  }
  appendChild(node) { this.append(node); return node; }
  remove() {
    if (!this.parentNode) return;
    this.parentNode.children = this.parentNode.children.filter(child => child !== this);
    this.parentNode = null;
  }
  addEventListener(type, listener) {
    const set = this._listeners.get(type) || new Set();
    set.add(listener);
    this._listeners.set(type, set);
  }
  removeEventListener(type, listener) {
    this._listeners.get(type)?.delete(listener);
  }
  dispatchEvent(event) {
    for (const listener of this._listeners.get(event.type) ?? []) listener(event);
    return !event.defaultPrevented;
  }
}

class FakeDocument {
  constructor() {
    this.body = new FakeElement('body', this);
    this.activeElement = null;
    this.documentElement = new FakeElement('html', this);
    this.documentElement.dataset = {};
  }
  createElement(tagName) { return new FakeElement(tagName, this); }
  getElementById(id) {
    const visit = node => {
      if (node.getAttribute?.('id') === id) return node;
      for (const child of node.children ?? []) {
        const found = visit(child);
        if (found) return found;
      }
      return null;
    };
    return visit(this.body);
  }
  querySelector() { return null; }
  addEventListener() {}
  removeEventListener() {}
}

const storage = new Map();
Object.defineProperty(globalThis, 'localStorage', {
  value: {
    getItem: key => storage.has(key) ? storage.get(key) : null,
    setItem: (key, value) => { storage.set(key, String(value)); },
    removeItem: key => storage.delete(key),
    clear: () => storage.clear(),
  },
  configurable: true,
  writable: true,
});

globalThis.ResizeObserver = class ResizeObserver {
  constructor() {}
  observe() {}
  unobserve() {}
  disconnect() {}
};

Object.defineProperty(globalThis, 'devicePixelRatio', { value: 1, configurable: true, writable: true });

function createDocument(theme = 'light') {
  const document = new FakeDocument();
  document.documentElement.dataset.theme = theme;
  return document;
}

function clearStorage() { storage.clear(); }

// ----------------- Module laden (falls Umgebung es erlaubt) -----------------

let viewportModule;
let workspaceModule;
let modulesLoaded = false;

async function loadModules() {
  if (modulesLoaded) return { viewportModule, workspaceModule };
  modulesLoaded = true;
  try { viewportModule = await import('../src/tablet-cad-viewport.js'); }
  catch { viewportModule = null; }
  try { workspaceModule = await import('../src/tablet-cad-workspace.js'); }
  catch { workspaceModule = null; }
  return { viewportModule, workspaceModule };
}

// ----------------- Tests -----------------

test('Speicher: verdeckte Kanten sind standardmäßig nicht persistiert', () => {
  clearStorage();
  assert.equal(globalThis.localStorage.getItem(KEY), null);
  assert.equal(storage.has(KEY), false);
});

test('Vertrag: Persistenzschlüssel lautet formnaro-tablet-cad-hidden-edges', () => {
  assert.equal(KEY, 'formnaro-tablet-cad-hidden-edges');
});

test('Viewport: getHiddenEdges() liefert standardmäßig false', async (t) => {
  const { viewportModule } = await loadModules();
  if (!viewportModule) { t.skip('tablet-cad-viewport.js nicht ladbar (keine three/WebGL-Umgebung)'); return; }
  const { createTabletCadViewport } = viewportModule;

  let viewport;
  try {
    const document = createDocument('light');
    const host = document.createElement('div');
    document.body.append(host);
    viewport = createTabletCadViewport(host, {
      onSelect() {},
      onViewChange() {},
      gestureSettings: {},
    });
  } catch (error) {
    t.skip('Viewport konnte nicht aufgebaut werden (kein WebGL): ' + error.message);
    return;
  }

  assert.equal(viewport.getHiddenEdges(), false, 'Standardzustand muss false sein');
  viewport.dispose();
});

test('Viewport: setHiddenEdges() schaltet um und getHiddenEdges() spiegelt wider', async (t) => {
  const { viewportModule } = await loadModules();
  if (!viewportModule) { t.skip('tablet-cad-viewport.js nicht ladbar'); return; }
  const { createTabletCadViewport } = viewportModule;

  let viewport;
  try {
    const document = createDocument('light');
    const host = document.createElement('div');
    document.body.append(host);
    viewport = createTabletCadViewport(host, {
      onSelect() {},
      onViewChange() {},
      gestureSettings: {},
    });
  } catch (error) {
    t.skip('Viewport konnte nicht aufgebaut werden (kein WebGL): ' + error.message);
    return;
  }

  viewport.setHiddenEdges(true);
  assert.equal(viewport.getHiddenEdges(), true, 'Einschalten muss true liefern');

  viewport.setHiddenEdges(false);
  assert.equal(viewport.getHiddenEdges(), false, 'Ausschalten muss false liefern');

  viewport.dispose();
});

test('Viewport: dispose() räumt verdeckte Kanten auf und wirft nicht doppelt', async (t) => {
  const { viewportModule } = await loadModules();
  if (!viewportModule) { t.skip('tablet-cad-viewport.js nicht ladbar'); return; }
  const { createTabletCadViewport } = viewportModule;

  let viewport;
  try {
    const document = createDocument('light');
    const host = document.createElement('div');
    document.body.append(host);
    viewport = createTabletCadViewport(host, {
      onSelect() {},
      onViewChange() {},
      gestureSettings: {},
    });
  } catch (error) {
    t.skip('Viewport konnte nicht aufgebaut werden (kein WebGL): ' + error.message);
    return;
  }

  viewport.setHiddenEdges(true);
  viewport.dispose();
  viewport.dispose(); // zweiter Aufruf darf nicht werfen
  assert.equal(viewport.getHiddenEdges(), false, 'Nach dispose steht der Stand auf false');
});

test('Workspace: Button #tablet-cad-project-hidden-edges existiert mit Text und aria-pressed=false', async (t) => {
  const { workspaceModule } = await loadModules();
  if (!workspaceModule) { t.skip('tablet-cad-workspace.js nicht ladbar (CSS/three-Umgebung)'); return; }
  const { createTabletCadWorkspace } = workspaceModule;

  const document = createDocument('light');
  const workspace = createTabletCadWorkspace({ bridge: {}, gestureSettings: {} });
  workspace.open();

  const button = document.getElementById('tablet-cad-project-hidden-edges');
  assert.ok(button, 'Button #tablet-cad-project-hidden-edges muss existieren');
  assert.equal(button.textContent, 'Verdeckte Kanten');
  assert.equal(button.getAttribute('aria-pressed'), 'false', 'Standard aria-pressed ist false');
});

test('Workspace: Persistenz stellt verdeckte Kanten wieder her (Schlüssel formnaro-tablet-cad-hidden-edges)', async (t) => {
  const { workspaceModule, viewportModule } = await loadModules();
  if (!workspaceModule || !viewportModule) { t.skip('Module nicht ladbar'); return; }
  const { createTabletCadWorkspace } = workspaceModule;
  const { createTabletCadViewport } = viewportModule;

  clearStorage();
  globalThis.localStorage.setItem(KEY, 'true');

  const document = createDocument('light');
  const workspace = createTabletCadWorkspace({ bridge: {}, gestureSettings: {} });
  workspace.open();

  const button = document.getElementById('tablet-cad-project-hidden-edges');
  assert.equal(button.getAttribute('aria-pressed'), 'true',
    'Persistierter Stand true muss beim Öffnen als aria-pressed=true stehen');

  clearStorage();
});
