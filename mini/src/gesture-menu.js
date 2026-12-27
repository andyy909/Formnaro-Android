import * as THREE from 'three';
import {createViewport} from './renderer.js';
import {connectTabletSketchInput} from './tablet-sketch-input.js';
import {fingerDrawingModes} from './gesture-settings.js';

const groups = [
  ['Ansicht', [
    ['pan', 'Verschieben', 'Beide Finger parallel über die Arbeitsfläche schieben.', '3D und 2D'],
    ['zoom', 'Zoomen', 'Zwei Finger auseinanderziehen oder zusammenführen.', '3D und 2D'],
    ['twist', 'Mit zwei Daumen drehen', 'Links und rechts vom Teil aufsetzen. Einen Daumen nach oben, den anderen nach unten bewegen.', '3D'],
    ['oneOrbit', 'Mit einem Finger drehen', 'In der Werkzeugleiste „Ansicht drehen“ aktivieren und mit einem Finger ziehen.', '3D'],
    ['tilt', 'Mit drei Fingern kippen', 'Drei Finger gemeinsam nach oben ziehen, um die Ansicht nach vorn zu kippen. Nach unten ziehen führt zurück zur Draufsicht.', '3D'],
    ['focus', 'Fläche frontal ansehen', 'Mit einem Finger zweimal kurz auf dieselbe Fläche tippen.', '3D'],
    ['tapUndoRedo', 'Zwei-/Drei-Finger-Tippen (Rückgängig / Wiederholen)', 'Zwei oder drei Finger kurz gleichzeitig antippen: Zwei Finger machen die letzte Aktion rückgängig, drei Finger holen sie wieder her.', 'Standard aus (Schutz gegen Handauflage)'],
    ['angleGuide45', '45°-Winkelhinweis beim Skizzieren', 'Beim Zeichnen schnappt ein Strich nahe einer 45°-Diagonale kurz ein und zeigt die Richtung an.', '2D'],
  ]],
  ['Auswahl', [
    ['precise', 'Mit Fadenkreuz auswählen', 'Einen Finger auf der Arbeitsfläche halten, bis das Fadenkreuz erscheint. Über ein Teil ziehen und loslassen, wenn das Kreuz seine Farbe wechselt.', '3D'],
    ['rectangle', 'Auswahlrahmen mit zwei Fingern', '„Mehrfachauswahl“ einschalten. Zwei Finger ruhig halten, bis der Rahmen erscheint. Aufziehen und einen Finger anheben, um die berührten Teile auszuwählen.', '3D'],
  ]],
  ['Skizze', [
    ['fingerDrawingMode', 'Mit dem Finger zeichnen', 'Mit einem Finger auf dem Raster tippen oder ziehen. Auto pausiert die Fingereingabe in der Skizze, solange der S Pen in Reichweite ist.', '2D'],
  ]],
];

export function createGestureMenu({settings, changed, report}) {
  const dialog = document.createElement('dialog');
  dialog.className = 'gesture-dialog';
  dialog.setAttribute('aria-labelledby', 'gesture-title');
  dialog.innerHTML = `
    <div class="gesture-heading">
      <h2 id="gesture-title">Gesten</h2>
      <button type="button" data-gesture-close autofocus>Schließen</button>
    </div>
    <div class="gesture-content">
      <div class="gesture-settings"></div>
      <section class="gesture-practice" aria-labelledby="gesture-practice-title">
        <div class="gesture-practice-heading">
          <h3 id="gesture-practice-title">Übungsfläche</h3>
          <button type="button" data-gesture-restart>Übung zurücksetzen</button>
        </div>
        <p class="gesture-instructions"></p>
        <div class="gesture-board">
          <div class="gesture-model"></div>
          <div class="gesture-sketch" hidden></div>
        </div>
        <p class="gesture-feedback" role="status"></p>
      </section>
    </div>
  `;
  document.body.append(dialog);
  const find = selector => dialog.querySelector(selector);
  const list = find('.gesture-settings');
  const practice = find('.gesture-practice');
  const modelHost = find('.gesture-model');
  const sketchHost = find('.gesture-sketch');
  const instructions = find('.gesture-instructions');
  const feedback = find('.gesture-feedback');
  const lessons = new Map();
  let current = 'twist', model, sketch;
  let practiced = false;
  const sPenSetup = document.createElement('button');
  sPenSetup.type = 'button';
  sPenSetup.textContent = 'S-Pen-Taste einrichten';
  sPenSetup.hidden = true;

  for (const [group, gestures] of groups) {
    const section = document.createElement('section');
    const title = document.createElement('h3');
    title.textContent = group;
    section.append(title);
    for (const [key, label, how, scope] of gestures) {
      const row = document.createElement('div');
      row.className = 'gesture-row';
      const toggle = document.createElement('label');
      toggle.className = 'gesture-toggle';
      const isFingerMode = key === 'fingerDrawingMode';
      const input = document.createElement(isFingerMode ? 'select' : 'input');
      if (isFingerMode) {
        for (const [value, label] of Object.entries(fingerDrawingModes)) input.add(new Option(label, value));
      } else {
        input.type = 'checkbox';
      }
      input.dataset.gestureSetting = key;
      const name = document.createElement('span');
      name.textContent = label;
      const area = document.createElement('small');
      area.textContent = scope;
      name.append(area);
      toggle.append(input, name);
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = 'Üben';
      button.setAttribute('aria-label', label + ' üben');
      button.dataset.gestureLesson = key;
      button.onclick = () => choose(key);
      input.onchange = () => change(() => settings.set(key, isFingerMode ? input.value : input.checked));
      row.append(toggle, button);
      section.append(row);
      lessons.set(key, {input, button, label, how});
    }
    if (group === 'Skizze') section.append(sPenSetup);
    list.append(section);
  }
  const defaults = document.createElement('button');
  defaults.type = 'button';
  defaults.className = 'gesture-defaults';
  defaults.textContent = 'Standard wiederherstellen';
  defaults.onclick = () => change(settings.reset);
  list.append(defaults);

  function refresh() {
    const enabled = current === 'fingerDrawingMode' ? settings.values.fingerDrawingMode !== 'off' : settings.values[current];
    for (const [key, {input, button}] of lessons) {
      if (key === 'fingerDrawingMode') input.value = settings.values[key];
      else input.checked = settings.values[key];
      button.setAttribute('aria-pressed', String(key === current));
    }
    model?.update();
    feedback.textContent = enabled
      ? practiced ? 'Geste erkannt.' : 'Probiere die Geste hier aus.'
      : 'Diese Geste ist ausgeschaltet. Schalte sie zum Üben ein.';
    feedback.classList.toggle('gesture-success', practiced && enabled);
  }
  function change(update) {
    try {
      update();
    } catch {
      report('Gesteneinstellungen konnten nicht dauerhaft gespeichert werden.');
    }
    practiced = false;
    changed();
    refresh();
  }
  function recognized(key) {
    if (key !== current || practiced) return;
    practiced = true;
    refresh();
  }
  function choose(key) {
    current = key;
    practiced = false;
    const lesson = lessons.get(key);
    find('#gesture-practice-title').textContent = lesson.label + ' üben';
    instructions.textContent = lesson.how;
    if (key === 'oneOrbit' || key === 'rectangle') {
      instructions.textContent += ' Der Modus ist hier schon aktiv.';
    }
    const isSketch = key === 'fingerDrawingMode';
    modelHost.hidden = isSketch;
    sketchHost.hidden = !isSketch;
    if (isSketch) {
      sketch ??= sketchPractice(sketchHost, settings.values, recognized);
      sketch.reset();
    } else {
      model ??= modelPractice(modelHost, () => current, settings.values, recognized);
      model.reset();
    }
    refresh();
    if (matchMedia('(max-width: 760px)').matches) practice.scrollIntoView({block: 'start'});
  }

  find('[data-gesture-close]').onclick = () => dialog.close();
  find('[data-gesture-restart]').onclick = () => choose(current);

  return {
    enableSPenSetup(open) {
      sPenSetup.onclick = open;
      sPenSetup.hidden = false;
    },
    open(fromSketch = false) {
      if (dialog.open) return;
      // Enter the top layer before measuring the exercise viewport.
      document.body.append(dialog);
      dialog.showModal();
      choose(fromSketch ? 'fingerDrawingMode' : current);
    },
  };
}

function modelPractice(host, lesson, settings, recognized) {
  const parts = [
    {id: 'practice-block', size: [35, 23, 15], pos: [-13, -7, 0], color: '#f29170'},
    {id: 'practice-tab', size: [12, 12, 7], pos: [20, 12, 0], color: '#6ba9ba'},
  ].map(part => ({...part, rot: [0, 0, 0], solid: true, locked: true, hidden: false}));
  let selected = new Set();
  const view = createViewport(host, {
    select(id) {
      selected = new Set(id ? [id] : []);
      update();
    },
    selectMany(ids, additive) {
      if (!additive) selected.clear();
      for (const id of ids) selected.add(id);
      update();
    },
    transformCancel() {},
    onGesture: recognized,
    options: () => ({
      touchUI: true,
      gestureSettings: settings,
      touchMode: lesson() === 'oneOrbit' && settings.oneOrbit ? 'view' : 'edit',
      multiSelect: lesson() === 'rectangle',
    }),
  });
  const box = new THREE.BoxGeometry(1, 1, 1).translate(0, 0, .5);
  const data = {verts: box.getAttribute('position').array, triangles: Array.from(box.index.array)};
  box.dispose();
  view.sync(parts, new Map(parts.map(part => [part.id, data])));
  function update() {view.selection(selected);}
  function reset() {
    selected = new Set();
    update();
    view.fit(lesson() === 'tilt' ? 'top' : undefined);
  }
  return {update, reset};
}

function sketchPractice(host, settings, recognized) {
  host.innerHTML = `<svg viewBox="0 0 400 240" aria-label="Raster zum Zeichnen üben">
    <defs><pattern id="gesture-practice-grid" width="20" height="20" patternUnits="userSpaceOnUse">
      <path d="M0 20V0H20" fill="none" stroke="#b9ced5" stroke-width="1"/>
    </pattern></defs>
    <rect x="-50000" y="-50000" width="100000" height="100000" fill="url(#gesture-practice-grid)"/>
    <g></g>
  </svg>`;
  const board = host.firstElementChild;
  const strokes = board.querySelector('g');
  let box, stroke, start;
  function draw() {board.setAttribute('viewBox', box.join(' '));}
  function reset() {
    box = [0, 0, 400, 240];
    strokes.replaceChildren();
    stroke = null;
    draw();
  }
  function point(event) {
    const p = new DOMPoint(event.clientX, event.clientY).matrixTransform(board.getScreenCTM().inverse());
    return [p.x, -p.y];
  }
  board.onpointerdown = event => {
    start = point(event);
    stroke = document.createElementNS(board.namespaceURI, 'polyline');
    stroke.setAttribute('class', 'gesture-ink');
    stroke.setAttribute('points', `${start[0]},${-start[1]} ${start[0] + .1},${-start[1]}`);
    board.setPointerCapture(event.pointerId);
    strokes.append(stroke);
  };
  board.onpointermove = event => {
    if (!stroke || !event.buttons) return;
    const [x, y] = point(event);
    stroke.setAttribute('points', stroke.getAttribute('points') + ` ${x},${-y}`);
  };
  board.onpointerup = event => {
    stroke = null;
    if (event.pointerType === 'touch') recognized('fingerDrawingMode');
  };
  board.onpointercancel = () => {
    stroke?.remove();
    stroke = null;
  };
  connectTabletSketchInput({
    board, point, draw, snap: coords => coords, gestureSettings: () => settings,
    fingerDrawing: () => settings.fingerDrawingMode !== 'off',
    camera: {
      pan(dx, dy) {box[0] += dx; box[1] += dy;},
      zoom(scale, [x, y]) {
        scale = THREE.MathUtils.clamp(scale, 80 / box[2], 3200 / box[2]);
        box = [x + (box[0] - x) * scale, y + (box[1] - y) * scale, box[2] * scale, box[3] * scale];
      },
    },
  });
  reset();
  return {reset};
}
