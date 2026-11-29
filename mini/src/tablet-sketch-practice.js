const outline = [[-30,-20], [30,-20], [30,20], [-30,20]];
const cutout = [[-25,-5], [-15,-5], [-15,5], [-25,5], [-25,-5]];

const near = (a, b) => !!a && !!b && Math.hypot(Number(a[0]) - b[0], Number(a[1]) - b[1]) < 0.02;

function differentBox(a, b) {
  return !!a && !!b && a.some((value, i) => Math.abs(value - b[i]) > 0.1);
}

export function tabletSketchExercise() {
  return {version: 2, kind: 'profile', dimensions: {height: '5'}, variables: [], elements: [], loops: []};
}

export function mountTabletSketchPractice(dialog, getSketch, finish) {
  const $ = id => dialog.querySelector('#' + id);
  const board = $('sketch-board');
  const tool = $('sketch-tool');
  const role = $('sketch-profile-role');
  const grid = $('sketch-grid');
  const gridMode = $('tablet-sketch-grid-mode');
  const panel = $('tablet-sketch-panel');
  const panelToggle = $('tablet-sketch-panel-toggle');
  const preview = $('sketch-preview-3d');
  const previewButton = $('sketch-preview');
  const transfer = $('tablet-sketch-to-3d');
  const previewPosition = previewButton.nextElementSibling;
  const sketchMessage = $('sketch-message');
  const toolButton = label => [...dialog.querySelectorAll('.tablet-sketch-top button')]
    .find(button => (button.getAttribute('aria-label') ?? button.textContent)?.startsWith(label));
  const openPanel = visible => { if (panel.hidden === visible) panelToggle.click(); };
  const change = (select, value) => {
    select.value = value;
    select.dispatchEvent(new Event('change', {bubbles: true}));
  };
  const elements = () => getSketch()?.elements ?? [];
  const view = () => board.getAttribute('viewBox')?.split(' ').map(Number);
  const shapeTool = (value) => tool.value === 'draw' && $('sketch-profile-shape').value === value;
  let stage = 0;
  let baselineView = null;
  let fitTapped = false;
  let axisChosen = false;
  let updating = false;
  let finished = false;

  const lessons = [{
    text: 'Wähle das Rechteck oben. Zieh mit dem Stift von Start bis Ende.',
    control: 'Rechteck zeichnen',
    path: [outline[0], outline[2]],
    ready: () => shapeTool('rectangle'),
    expectedElements: 4,
    complete: () => elements().length === 4
      && getSketch()?.loops?.some(loop => loop.role === 'outer' && loop.elements.length === 4)
      && outline.every(point => elements().some(item => near(item.start, point))),
    prepare: () => { change(role, 'outer'); change(grid, 5); },
  }];
  const markedLine = (i) => ({
    text: i === 0
      ? 'Wähle Stift erkennen. Zeichne die gelbe Linie, halte am Ende kurz und heb ab.'
      : i === 3 ? 'Wähle das Liniensymbol und zieh die letzte Kante von Start bis Ende.'
      : 'Zeichne die nächste Kante. Start und Ende rasten an vorhandenen Punkten ein.',
    control: i === 0 ? 'Stift erkennen' : i === 3 ? 'Linie zeichnen' : undefined,
    path: [cutout[i], cutout[i + 1]],
    hold: i !== 3,
    ready: () => i === 3 ? shapeTool('line') : tool.value === 'recognize-pen',
    expectedElements: 5 + i,
    complete: () => {
      const line = elements()[4 + i];
      return elements().length === 5 + i && line?.type === 'line'
        && near(line.start, cutout[i]) && near(line.end, cutout[i + 1]);
    },
    prepare: i === 0 ? () => change(role, 'hole') : undefined,
  });
  lessons.push(markedLine(0), {
    text: 'Tippe auf Waagerecht setzen oder auf Überspringen. Beide Wege führen weiter.',
    control: 'Waagerecht setzen',
    complete: () => axisChosen,
  }, ...[1,2,3].map(markedLine), {
    text: 'Wähle Stift erkennen und fahre den Kreis frei nach. Halte am Startpunkt kurz, wenn du wieder dort bist.',
    control: 'Stift erkennen',
    expectedElements: 9,
    circle: {center: [0,0], radius: 5},
    ready: () => tool.value === 'recognize-pen',
    complete: () => {
      const item = elements()[8];
      return elements().length === 9 && item?.type === 'circle' && near(item.center, [0,0]);
    },
  }, {
    text: 'Öffne Raster, wähle Zellmitten und das Kreissymbol. Zieh von der markierten Mitte zum Rand.',
    control: 'Raster einstellen',
    path: [[17.5,2.5],[22.5,2.5]],
    ready: () => gridMode.value === 'centers' && shapeTool('circle'),
    expectedElements: 10,
    complete: () => {
      const item = elements()[9];
      return elements().length === 10 && item?.type === 'circle' && near(item.center, [17.5,2.5]);
    },
  }, {
    text: 'Entferne den letzten Kreis mit Rückgängig.',
    control: 'Rückgängig',
    complete: () => elements().length === 9,
    prepare: () => openPanel(false),
  }, {
    text: 'Hole ihn mit Wiederholen zurück.',
    control: 'Wiederholen',
    complete: () => elements().length === 10,
  }, {
    text: 'Wähle Punkte wählen und tippe mit dem Stift auf die markierte Kreismitte.',
    control: 'Punkte wählen und ziehen',
    point: [17.5,2.5],
    ready: () => tool.value === 'select',
    complete: () => tool.value === 'select' && !!board.querySelector('.vertex.selected'),
  }, {
    text: 'Wechsle zu Ansicht und verschiebe die Zeichnung mit einem Finger.',
    control: 'Ansicht verschieben und zoomen',
    path: [[-24,-26],[12,-26]],
    ready: () => tool.value === 'pan',
    complete: () => tool.value === 'pan' && differentBox(view(), baselineView),
    prepare: () => { baselineView = view(); },
  }, {
    text: 'Tippe auf Einpassen, um die ganze Skizze wieder zu sehen.',
    control: 'Einpassen',
    complete: () => fitTapped,
    prepare: () => { fitTapped = false; },
  }, {
    text: 'Blende die Seitenleiste Maße und Details ein.',
    control: 'Maße und Details',
    complete: () => !panel.hidden,
  }, {
    text: 'Tippe auf „Vorschau berechnen“, um die Platte in 3D zu sehen.',
    showPreviewAction: true,
    complete: () => !!preview.querySelector('canvas') && !$('sketch-apply').disabled,
  });

  const guide = document.createElementNS(board.namespaceURI, 'svg');
  guide.classList.add('tablet-sketch-practice-guide');
  guide.setAttribute('aria-hidden', 'true');
  board.after(guide);
  const header = document.createElement('div');
  header.className = 'tablet-sketch-practice-header';
  const note = document.createElement('span');
  note.setAttribute('role', 'status');
  const error = document.createElement('span');
  error.className = 'tablet-sketch-practice-error';
  error.hidden = true;
  const messages = document.createElement('div');
  messages.append(note, error);
  const exit = document.createElement('button');
  exit.type = 'button';
  exit.textContent = 'Übung beenden';
  const actions = document.createElement('div');
  actions.className = 'tablet-sketch-practice-actions';
  actions.append(exit);
  const previewLabel = document.createElement('span');
  previewLabel.textContent = previewButton.getAttribute('aria-label');
  header.append(messages, actions);
  dialog.querySelector('.tablet-sketch-top').append(header);
  exit.onclick = finish;
  const listeners = new AbortController();
  const options = {signal: listeners.signal};
  $('sketch-fit').addEventListener('click', () => { fitTapped = true; }, options);
  dialog.addEventListener('click', (event) => {
    const value = event.target.closest('.tablet-pen-hint button')?.textContent;
    if (stage === 2 && (value === 'Waagerecht setzen' || value === 'Überspringen')) axisChosen = true;
  }, {capture: true, ...options});

  function graphic(tag, attributes, label) {
    const node = document.createElementNS(board.namespaceURI, tag);
    for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
    if (label) node.textContent = label;
    guide.append(node);
  }

  function showPreviewAction(show) {
    if (show && previewButton.parentElement !== actions) {
      previewButton.append(previewLabel);
      actions.prepend(previewButton);
    } else if (!show && previewButton.parentElement === actions) {
      previewLabel.remove();
      previewPosition.before(previewButton);
    }
  }

  function draw() {
    guide.replaceChildren();
    dialog.querySelector('.tablet-sketch-practice-target')?.classList.remove('tablet-sketch-practice-target');
    const lesson = lessons[stage];
    const showPreview = Boolean(lesson?.showPreviewAction);
    showPreviewAction(showPreview);
    if (transfer) transfer.hidden = !showPreview && !finished;
    error.hidden = !showPreview || !sketchMessage.classList.contains('ai-error');
    error.textContent = error.hidden ? '' : sketchMessage.textContent;
    if (showPreview) previewButton.classList.add('tablet-sketch-practice-target');
    if (finished) {
      note.textContent = 'Übung fertig. Du kannst die Übungsplatte in die Hauptansicht übernehmen oder als .ocad speichern.';
      exit.textContent = 'Zurück zur Skizze';
      toolButton('Für Formnaro speichern')?.classList.add('tablet-sketch-practice-target');
      return;
    }
    const retry = lesson.expectedElements && elements().length >= lesson.expectedElements
      ? '  Punkt verfehlt? Tippe auf Rückgängig und versuche es erneut.' : '';
    note.textContent = (stage + 1) + ' / ' + lessons.length + ' · ' + lesson.text + retry;
    const ready = lesson.ready?.() ?? true;
    if (lesson.control && (!lesson.ready || !ready)) toolButton(lesson.control)?.classList.add('tablet-sketch-practice-target');
    if (!ready) return;
    const matrix = board.getScreenCTM();
    if (!matrix) return;
    const area = guide.getBoundingClientRect();
    const convert = ([x,y]) => {
      const marker = new DOMPoint(x, -y).matrixTransform(matrix);
      return [marker.x - area.left, marker.y - area.top];
    };
    const label = ([x,y], text) => graphic('text', {x, y: y - 14, 'text-anchor': 'middle'}, text);
    const marker = ([cx, cy], end = false) => graphic('circle', {cx, cy, r: end ? 9 : 6, class: end ? 'practice-end' : 'practice-start'});
    if (lesson.path) {
      const [from, to] = lesson.path.map(convert);
      graphic('line', {x1: from[0], y1: from[1], x2: to[0], y2: to[1]});
      marker(from);
      marker(to, true);
      label(from, 'Start');
      label(to, lesson.hold ? 'Ende halten' : 'Ende');
    } else if (lesson.circle) {
      const center = convert(lesson.circle.center);
      const start = convert([lesson.circle.center[0] + lesson.circle.radius, lesson.circle.center[1]]);
      graphic('circle', {cx: center[0], cy: center[1], r: Math.hypot(start[0] - center[0], start[1] - center[1])});
      marker(start);
      label(start, 'Start und Ende');
    } else if (lesson.point) {
      const point = convert(lesson.point);
      marker(point, true);
      label(point, 'Hier tippen');
    }
  }

  function update() {
    if (updating || listeners.signal.aborted) return;
    updating = true;
    try {
      if (!finished && lessons[stage].complete()) {
        stage++;
        finished = stage === lessons.length;
        if (!finished) lessons[stage].prepare?.();
      }
      draw();
    } finally {
      updating = false;
    }
  }
  const changed = new MutationObserver(update);
  changed.observe(board, {childList: true, attributes: true, attributeFilter: ['viewBox']});
  changed.observe(panel, {attributes: true, attributeFilter: ['hidden']});
  changed.observe(preview, {childList: true, subtree: true});
  changed.observe(sketchMessage, {childList: true, attributes: true, attributeFilter: ['class']});
  changed.observe($('sketch-apply'), {attributes: true, attributeFilter: ['disabled']});
  const resized = new ResizeObserver(draw);
  resized.observe(board);
  dialog.addEventListener('change', update, options);
  dialog.addEventListener('click', () => queueMicrotask(update), options);
  lessons[0].prepare();
  update();
  return () => {
    listeners.abort();
    changed.disconnect();
    resized.disconnect();
    showPreviewAction(false);
    guide.remove();
    header.remove();
  };
}
