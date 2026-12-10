import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createTabletSettings} from '../src/tablet-settings.js';

class FakeEventTarget {
  constructor() {
    this.listeners = new Map();
  }
  addEventListener(type, listener) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(listener);
  }
  removeEventListener(type, listener) {
    this.listeners.get(type)?.delete(listener);
  }
  dispatch(type, init = {}) {
    const event = {
      type,
      target: this,
      currentTarget: this,
      defaultPrevented: false,
      preventDefault() {
        this.defaultPrevented = true;
      },
      stopPropagation() {},
      stopImmediatePropagation() {},
      ...init,
    };
    for (const listener of this.listeners.get(type) ?? []) listener(event);
    return event;
  }
}

class FakeElement extends FakeEventTarget {
  constructor(tagName, ownerDocument) {
    super();
    this.tagName = String(tagName).toUpperCase();
    this.ownerDocument = ownerDocument;
    this.parentNode = null;
    this.children = [];
    this.attributes = new Map();
    this.hidden = false;
    this.open = false;
    this._text = '';
  }
  get id() {
    return this.attributes.get('id') ?? '';
  }
  set id(value) {
    this.attributes.set('id', String(value));
  }
  get className() {
    return this.attributes.get('class') ?? '';
  }
  set className(value) {
    this.attributes.set('class', String(value));
  }
  get textContent() {
    if (this.children.length) return this.children.map(child => child.textContent).join('');
    return this._text;
  }
  set textContent(value) {
    this._text = String(value);
    for (const child of this.children) child.parentNode = null;
    this.children = [];
  }
  setAttribute(name, value) {
    this.attributes.set(name, String(value));
  }
  getAttribute(name) {
    return this.attributes.has(name) ? this.attributes.get(name) : null;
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
    this.parentNode.children = this.parentNode.children.filter(child => child !== this);
    this.parentNode = null;
  }
  focus() {
    this.ownerDocument.activeElement = this;
  }
  showModal() {
    this.open = true;
  }
  close() {
    this.open = false;
    this.dispatch('close');
  }
}

class FakeDocument {
  constructor() {
    this.activeElement = null;
    this.body = new FakeElement('body', this);
  }
  createElement(tagName) {
    return new FakeElement(tagName, this);
  }
  getElementById(id) {
    let found = null;
    const visit = node => {
      if (found) return;
      if (node.getAttribute?.('id') === id) {
        found = node;
        return;
      }
      for (const child of node.children ?? []) visit(child);
    };
    visit(this.body);
    return found;
  }
}

function fixture(mountOverrides = {}) {
  const document = new FakeDocument();
  const calls = {mount: [], dispose: [], onOpen: []};
  const content = (root, id) => {
    const paragraph = document.createElement('p');
    paragraph.textContent = `Inhalt ${id}`;
    root.append(paragraph);
  };
  const section = (id, title) => ({
    id,
    title,
    mount(root) {
      calls.mount.push(id);
      if (mountOverrides[id]) return mountOverrides[id](root);
      content(root, id);
      return () => calls.dispose.push(id);
    },
  });
  const sections = [
    section('hints', 'Bedienhinweise'),
    section('ai', 'KI'),
    section('layout', 'Layout'),
    section('general', 'Allgemein'),
  ];
  const settings = createTabletSettings({
    document,
    sections,
    onOpen: id => calls.onOpen.push(id),
  });
  const opener = document.createElement('button');
  opener.id = 'settings-open';
  opener.textContent = 'Einstellungen';
  document.body.append(opener);
  opener.focus();
  return {document, calls, settings, opener};
}

const selectedTabs = tabs => tabs.map(tab => tab.getAttribute('aria-selected'));

test('tabs keep the contract order and open(sectionId) selects that section directly', () => {
  const {document, calls, settings} = fixture();

  settings.open('ai');

  const dialog = document.getElementById('tablet-settings');
  assert.ok(dialog, 'dialog with id tablet-settings was not created');
  assert.equal(dialog.open, true);
  assert.equal(settings.isOpen(), true);

  const tablist = document.getElementById('tablet-settings-tabs');
  assert.equal(tablist.getAttribute('role'), 'tablist');
  assert.deepEqual(
    tablist.children.map(tab => tab.textContent),
    ['Allgemein', 'Layout', 'KI', 'Bedienhinweise'],
  );
  assert.deepEqual(tablist.children.map(tab => tab.getAttribute('role')), ['tab', 'tab', 'tab', 'tab']);
  assert.deepEqual(selectedTabs(tablist.children), ['false', 'false', 'true', 'false']);
  assert.equal(tablist.children[2].getAttribute('aria-controls'), 'tablet-settings-panel-ai');
  assert.equal(document.getElementById('tablet-settings-panel-ai').getAttribute('role'), 'tabpanel');
  assert.equal(document.getElementById('tablet-settings-panel-ai').hidden, false);
  assert.equal(document.getElementById('tablet-settings-panel-general').hidden, true);
  assert.deepEqual(calls.mount, ['ai']);
  assert.deepEqual(calls.onOpen, ['ai']);
});

test('arrow keys move the tab selection and mount the newly shown section', () => {
  const {document, calls, settings} = fixture();
  settings.open('ai');
  const tablist = document.getElementById('tablet-settings-tabs');

  const right = tablist.dispatch('keydown', {key: 'ArrowRight'});
  assert.equal(right.defaultPrevented, true);
  assert.equal(document.getElementById('tablet-settings-tab-hints').getAttribute('aria-selected'), 'true');
  assert.equal(document.getElementById('tablet-settings-tab-hints').getAttribute('tabindex'), '0');
  assert.equal(document.getElementById('tablet-settings-tab-ai').getAttribute('tabindex'), '-1');
  assert.equal(document.activeElement, document.getElementById('tablet-settings-tab-hints'));
  assert.deepEqual(calls.mount, ['ai', 'hints']);

  tablist.dispatch('keydown', {key: 'ArrowLeft'});
  assert.equal(document.getElementById('tablet-settings-tab-ai').getAttribute('aria-selected'), 'true');
  assert.equal(document.getElementById('tablet-settings-panel-ai').hidden, false);

  tablist.dispatch('keydown', {key: 'Home'});
  assert.equal(document.getElementById('tablet-settings-tab-general').getAttribute('aria-selected'), 'true');
  tablist.dispatch('keydown', {key: 'End'});
  assert.equal(document.getElementById('tablet-settings-tab-hints').getAttribute('aria-selected'), 'true');
});

test('sections mount only when first shown and stay mounted while switching', () => {
  const {document, calls, settings} = fixture();

  assert.deepEqual(calls.mount, []);
  settings.open();
  assert.deepEqual(calls.mount, ['general']);
  assert.equal(document.getElementById('tablet-settings-panel-general').hidden, false);
  assert.equal(document.getElementById('tablet-settings-panel-layout').hidden, true);

  document.getElementById('tablet-settings-tab-layout').dispatch('click');
  assert.deepEqual(calls.mount, ['general', 'layout']);
  assert.deepEqual(calls.dispose, []);
  assert.equal(document.getElementById('tablet-settings-panel-layout').hidden, false);
  assert.equal(document.getElementById('tablet-settings-panel-general').hidden, true);

  document.getElementById('tablet-settings-tab-general').dispatch('click');
  assert.deepEqual(calls.mount, ['general', 'layout']);
  assert.equal(document.getElementById('tablet-settings-panel-general').hidden, false);
});

test('after close the next open mounts that section again', () => {
  const {document, calls, settings} = fixture();

  settings.open('ai');
  settings.close();
  assert.deepEqual(calls.mount, ['ai']);
  assert.deepEqual(calls.dispose, ['ai']);

  settings.open('ai');
  assert.deepEqual(calls.mount, ['ai', 'ai']);
  assert.deepEqual(calls.dispose, ['ai']);
  assert.equal(document.getElementById('tablet-settings-panel-ai').textContent, 'Inhalt ai');

  settings.close();
  assert.deepEqual(calls.dispose, ['ai', 'ai']);
});

test('a late close event from the previous dialog session does not tear down a reopened dialog', () => {
  const {document, calls, settings} = fixture();

  settings.open('ai');
  settings.close();
  settings.open('ai');
  const dialog = document.getElementById('tablet-settings');

  // Browsers dispatch the close event asynchronously, so it can arrive after
  // the user has already reopened the dialog.
  dialog.dispatch('close');

  assert.equal(settings.isOpen(), true);
  assert.equal(document.getElementById('tablet-settings-panel-ai').hidden, false);
  assert.deepEqual(calls.mount, ['ai', 'ai']);
  assert.deepEqual(calls.dispose, ['ai']);
});

test('close disposes every mounted section exactly once and restores focus', () => {
  const {document, calls, settings, opener} = fixture();
  settings.open('layout');
  document.getElementById('tablet-settings-tab-hints').dispatch('click');

  settings.close();
  const dialog = document.getElementById('tablet-settings');
  assert.equal(settings.isOpen(), false);
  assert.equal(dialog.open, false);
  assert.deepEqual([...calls.dispose].sort(), ['hints', 'layout']);
  assert.equal(document.activeElement, opener);

  settings.close();
  assert.deepEqual([...calls.dispose].sort(), ['hints', 'layout']);
  assert.equal(document.activeElement, opener);
});

test('cancel closes the dialog, disposes once and returns focus', () => {
  const {document, calls, settings, opener} = fixture();
  settings.open('general');
  const dialog = document.getElementById('tablet-settings');

  const event = dialog.dispatch('cancel');

  assert.equal(event.defaultPrevented, true);
  assert.equal(settings.isOpen(), false);
  assert.equal(dialog.open, false);
  assert.deepEqual(calls.dispose, ['general']);
  assert.equal(document.activeElement, opener);
});

test('a failing section shows its message and the other sections remain usable', () => {
  const {document, calls, settings} = fixture({
    layout() {
      throw Error('Layoutdaten nicht lesbar');
    },
  });

  settings.open('layout');
  const layoutPanel = document.getElementById('tablet-settings-panel-layout');
  const alert = layoutPanel.children.find(child => child.getAttribute('role') === 'alert');
  assert.ok(alert, 'failing section did not show an alert');
  assert.match(alert.textContent, /Layoutdaten nicht lesbar/);

  settings.open('ai');
  assert.equal(document.getElementById('tablet-settings-panel-ai').hidden, false);
  assert.equal(layoutPanel.hidden, true);
  assert.equal(document.getElementById('tablet-settings-panel-ai').textContent, 'Inhalt ai');
  assert.deepEqual(calls.mount, ['layout', 'ai']);
  assert.deepEqual(calls.dispose, []);
});

test('an unknown section id opens the first section', () => {
  const {document, calls, settings} = fixture();

  settings.open('gibt-es-nicht');

  assert.equal(document.getElementById('tablet-settings-tab-general').getAttribute('aria-selected'), 'true');
  assert.equal(document.getElementById('tablet-settings-panel-general').hidden, false);
  assert.deepEqual(calls.mount, ['general']);
  assert.deepEqual(calls.onOpen, ['general']);
});
