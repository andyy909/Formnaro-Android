import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {tabletToolHint} from '../src/tablet-tool-hints.js';
import {SHAPES} from '../src/model.js';

// Die Schlüssellisten aus Abschnitt 4 des Schnittstellenvertrags.
const LAYOUT_KEYS = {
  header: ['new', 'open', 'ai-open', 'library-open', 'save', 'theme-toggle', 'settings-open'],
  toolbar: [
    'copy', 'paste', 'duplicate', 'delete', 'undo', 'redo', 'show-all', 'visibility-tool', 'group', 'ungroup',
    'align-tool', 'align-options', 'mirror-tool', 'place', 'measure', 'drop', 'repair', 'import', 'export',
  ],
  controls: [
    'tablet-shapes', 'tablet-tree', 'tablet-joints', 'tablet-properties', 'tablet-view', 'tablet-multi',
    'tablet-sketch', 'tablet-sketchbook', 'tablet-templates', 'tablet-gestures', 'tablet-face-sketches',
    'tablet-cad-project',
  ],
  view: ['move', 'rotate', 'tablet-send-part', 'fit', 'top', 'iso'],
};

class FakeElement {
  constructor({tag = 'button', id = '', attributes = {}, parent = null} = {}) {
    this.tagName = tag.toUpperCase();
    this.id = id;
    this.attributes = {...attributes};
    this.parentElement = parent;
    this.dataset = {};
    for (const [name, value] of Object.entries(this.attributes)) {
      if (name.startsWith('data-')) this.dataset[name.slice(5)] = value;
    }
  }

  getAttribute(name) {
    return Object.hasOwn(this.attributes, name) ? this.attributes[name] : null;
  }

  closest(selector) {
    const tags = selector.split(',').map(part => part.trim());
    for (let node = this; node; node = node.parentElement) {
      if (tags.includes(node.tagName.toLowerCase())) return node;
      if (tags.includes('[data-shape]') && node.dataset.shape) return node;
    }
    return null;
  }
}

const button = options => new FakeElement(options);
const textLength = value => [...value].length;

function assertHint(value, label) {
  assert.equal(typeof value, 'string', `${label}: kein Text`);
  const length = textLength(value);
  assert.ok(length >= 15 && length <= 110, `${label}: ${length} Zeichen („${value}“)`);
}

test('jeder Schlüssel aus Abschnitt 4 hat einen Text mit 15 bis 110 Zeichen', () => {
  const keys = Object.values(LAYOUT_KEYS).flat();
  // 7 Kopfzeile, 19 Werkzeugleiste, 12 Tablet-Bedienung, 6 Ansicht.
  assert.equal(keys.length, 44);
  for (const key of keys) {
    assertHint(tabletToolHint(button({id: key})), key);
  }
});

test('alle Schaltflächen der Skizzenleiste werden über ihr aria-label gefunden', async () => {
  const source = await readFile(new URL('../src/tablet-sketch-layout.js', import.meta.url), 'utf8');
  const modes = [...source.matchAll(/addMode\('([\w-]+)', '([^']+)'/g)].map(match => match[2]);
  assert.deepEqual(modes, [
    'Stift erkennen',
    'Linie zeichnen',
    'Kreis zeichnen',
    'Kreis durch 3 Punkte',
    'Rechteck zeichnen',
    'Dreipunktbogen zeichnen',
    'Hilfslinie zeichnen',
    'Punkte wählen und ziehen',
    'Kontur verschieben',
    'Größe ändern',
    'Ausrichten',
    'Ansicht verschieben und zoomen',
  ]);

  const buttons = [...source.matchAll(/\bbutton\('([\w-]+)', '([^']+)'/g)].map(match => match[2]);
  assert.deepEqual(buttons, ['Kopieren', 'Einfügen', 'Raster einstellen', 'Maße und Details', 'Zeichnen üben']);

  const decorated = [...source.matchAll(/\[\s*'(sketch-[\w-]+)', '\w+', '([^']+)'\s*\]/g)].map(match => match[2]);
  assert.deepEqual(decorated, ['Einpassen', 'Rückgängig', 'Wiederholen']);

  for (const label of [...modes, ...buttons, ...decorated, 'Gruppieren', 'Gruppe lösen', 'Skizzenleiste anpassen']) {
    assertHint(tabletToolHint(button({attributes: {'aria-label': label}})), label);
  }
});

test('jede Formenkachel aus SHAPES liefert einen Text über data-shape', () => {
  assert.equal(SHAPES.length, 12);
  for (const [type, name] of SHAPES) {
    assertHint(tabletToolHint(button({attributes: {'data-shape': type}})), `${type} (${name})`);
  }
});

test('die Vorfahr-Schaltfläche zählt, nicht das Symbol darin', () => {
  const tile = button({attributes: {'data-shape': 'box'}});
  const icon = new FakeElement({tag: 'svg', parent: tile});
  const span = new FakeElement({tag: 'span', parent: icon});
  assert.equal(tabletToolHint(span), tabletToolHint(tile));
});

test('id und data-shape haben Vorrang vor dem aria-label', () => {
  const byId = button({id: 'group', attributes: {'data-shape': 'box', 'aria-label': 'Unbekannt'}});
  assert.match(tabletToolHint(byId), /Verbindet markierte Körper/);
  const byShape = button({attributes: {'data-shape': 'box', 'aria-label': 'Unbekannt'}});
  assert.equal(tabletToolHint(byShape), tabletToolHint(button({attributes: {'data-shape': 'box'}})));
  assert.doesNotMatch(tabletToolHint(byShape), /Unbekannt/);
});

test('der Rasterhinweis funktioniert auch mit angehängtem Abstand', () => {
  const base = tabletToolHint(button({attributes: {'aria-label': 'Raster einstellen'}}));
  assert.equal(tabletToolHint(button({attributes: {'aria-label': 'Raster einstellen · 5 mm'}})), base);
});

test('der Panel-Schalter wird auch mit einblenden oder ausblenden gefunden', () => {
  const base = tabletToolHint(button({attributes: {'aria-label': 'Maße und Details'}}));
  assert.equal(tabletToolHint(button({attributes: {'aria-label': 'Maße und Details einblenden'}})), base);
  assert.equal(tabletToolHint(button({attributes: {'aria-label': 'Maße und Details ausblenden'}})), base);
});

test('neue Tablet-Skizzen-Werkzeuge liefern Hinweise über id oder aria-label', () => {
  const neu = new Map([
    ['tablet-sketch-hidden-edges', 'verdeckten Kanten des Bezugskörpers'],
    ['Maße', 'Zeichnungsmaße'],
    ['Ecken verrunden', 'Verrundungsradius'],
    ['Kante stutzen', 'Schnittkante'],
    ['Kontur versetzen', 'Abstand ziehen'],
  ]);
  for (const [key, must] of neu) {
    const element = key.startsWith('tablet-')
      ? button({id: key})
      : button({attributes: {'aria-label': key}});
    const hint = tabletToolHint(element);
    assert.ok(typeof hint === 'string' && hint.includes(must), key + ': ' + hint);
  }
});

test('unbekannte Elemente liefern title, dann aria-label, sonst null', () => {
  assert.equal(tabletToolHint(button({
    id: 'unbekannt',
    attributes: {title: 'Titeltext', 'aria-label': 'Aria-Text'},
  })), 'Titeltext');
  assert.equal(tabletToolHint(button({
    id: 'unbekannt',
    attributes: {'aria-label': 'Aria-Text'},
  })), 'Aria-Text');
  assert.equal(tabletToolHint(button({id: 'unbekannt'})), null);
  assert.equal(tabletToolHint(button({id: 'unbekannt', attributes: {title: '   '}})), null);
  assert.equal(tabletToolHint(null), null);
});
