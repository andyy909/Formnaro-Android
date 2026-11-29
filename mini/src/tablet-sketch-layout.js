import {openTabletDimensionPad, closeTabletDimensionPad} from './tablet-number-pad.js';
import {createTabletPanelToggle} from './tablet-panel-toggle.js';
import {compactSketchQuery} from './tablet-sketch-compact.js';

const icons = {
  pen: '<path d="m4 20 4-.9L20 7l-3-3L5 16zM14.5 6.5l3 3"/>',
  line: '<path d="M4 20 20 4"/><circle cx="4" cy="20" r="1"/><circle cx="20" cy="4" r="1"/>',
  circle: '<circle cx="12" cy="12" r="8"/>',
  circle3: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="4" r="1.5"/><circle cx="5" cy="16" r="1.5"/><circle cx="19" cy="16" r="1.5"/>',
  rectangle: '<rect x="4" y="6" width="16" height="12" rx="1"/>',
  arc: '<path d="M4 17a8 8 0 0 1 16 0"/><circle cx="4" cy="17" r="1"/><circle cx="20" cy="17" r="1"/>',
  construction: '<path d="m4 20 16-16" stroke-dasharray="3 3"/>',
  select: '<path d="M5 4v15l4-4 3 5 3-2-3-5h6z"/>',
  move: '<rect x="7" y="7" width="10" height="10" rx="1"/><path d="M12 2v3M12 19v3M2 12h3m14 0h3"/>',
  resize: '<path d="M5 10V5h5m4 0h5v5m0 4v5h-5m-4 0H5v-5m3 2 8-8"/>',
  align: '<path d="M5 4v16m5-12h8v4h-8zm0 8h5v4h-5z"/>',
  view: '<path d="M12 3v18M3 12h18M9 6l3-3 3 3m-6 12 3 3 3-3M6 9l-3 3 3 3m12-6 3 3-3 3"/>',
  fit: '<path d="M4 9V4h5m6 0h5v5M4 15v5h5m6 0h5v-5"/><circle cx="12" cy="12" r="2"/>',
  undo: '<path d="m8 6-4 4 4 4m-4-4h9a5 5 0 0 1 0 10"/>',
  redo: '<path d="m16 6 4 4-4 4m4-4h-9a5 5 0 0 0 0 10"/>',
  grid: '<path d="M4 4h16v16H4zM4 12h16M12 4v16"/>',
  practice: '<path d="M4 18h16M4 6h16"/><path d="m8 9 8 6m0-6-8 6"/>',
  panel: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M14 5v14"/>',
  preview: '<path d="m12 3 8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9"/>',
  save: '<path d="M4 4h14l2 2v14H4zM8 4v6h8V4m-8 16v-6h8v6"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
};

function decorate(button, icon, label) {
  button.classList.add('tablet-sketch-icon');
  button.type = 'button';
  button.title = label;
  button.setAttribute('aria-label', label);
  button.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
    + icons[icon] + '</svg>';
  return button;
}

function change(select, value) {
  if (select.value === value) return;
  select.value = value;
  select.dispatchEvent(new Event('change', {bubbles: true}));
}

export function mountTabletSketchLayout(dialog, files, {gestureSettings, setPenSurface, setFingerMode, openPractice, isPracticing, transfer, hiddenEdges}) {
  const $ = id => dialog.querySelector('#' + id);
  const editor = dialog.querySelector('.sketch-editor');
  const [canvas, panel] = editor.children;
  const board = $('sketch-board');
  const tool = $('sketch-tool');
  const shape = $('sketch-profile-shape');
  const role = $('sketch-profile-role');
  const kind = $('sketch-kind');
  const profile = $('sketch-profile-enable');
  const top = dialog.querySelector('.tablet-sketch-top');
  const feedback = canvas.querySelector('.tablet-pen-hint');
  const listeners = new AbortController();
  const options = {signal: listeners.signal};
  const compact = matchMedia(compactSketchQuery);
  let sentSurface = '';
  let surfaceRequest = 0;
  let penNearby = false;

  canvas.classList.add('tablet-sketch-canvas');
  panel.classList.add('tablet-sketch-panel');
  panel.id = 'tablet-sketch-panel';
  panel.setAttribute('aria-label', 'Skizzendetails');
  canvas.querySelector(':scope > .small-note')?.classList.add('tablet-sketch-usage');
  $('sketch-expand').hidden = true;
  for (const node of [...canvas.children]) {
    if (node !== board && node !== feedback && !node.classList.contains('sketch-align-tools')) panel.append(node);
  }
  panel.prepend(files);
  const {grid, mode, section, refreshGridControls, closeGridPad} = installTabletGrid(panel, $('sketch-grid'), options, isPracticing);

  const bar = document.createElement('div');
  bar.className = 'tablet-sketch-bar';
  bar.setAttribute('role', 'toolbar');
  bar.setAttribute('aria-label', 'Skizzenwerkzeuge');
  const tools = document.createElement('div');
  tools.className = 'tablet-sketch-tools';
  const actions = document.createElement('div');
  actions.className = 'tablet-sketch-actions';
  bar.append(tools, actions);
  const button = (icon, label, handler) => {
    const result = decorate(document.createElement('button'), icon, label);
    result.addEventListener('click', handler, options);
    return result;
  };
  const modes = [];
  function addMode(icon, label, mode, drawingShape) {
    const control = button(icon, label, () => {
      if (drawingShape) {
        if (!profile.hidden) profile.click();
        if (shape.value !== drawingShape && tool.value === mode) {
          tool.dispatchEvent(new Event('change', {bubbles: true}));
        }
        change(shape, drawingShape);
      }
      change(tool, mode);
      update();
    });
    modes.push({control, mode, drawingShape});
    tools.append(control);
  }
  addMode('pen', 'Stift erkennen', 'recognize-pen');
  addMode('line', 'Linie zeichnen', 'draw', 'line');
  addMode('circle', 'Kreis zeichnen', 'draw', 'circle');
  addMode('circle3', 'Kreis durch 3 Punkte', 'draw', 'circle3');
  addMode('rectangle', 'Rechteck zeichnen', 'draw', 'rectangle');
  addMode('arc', 'Dreipunktbogen zeichnen', 'draw', 'arc');
  addMode('construction', 'Hilfslinie zeichnen', 'draw', 'construction');
  addMode('select', 'Punkte wählen und ziehen', 'select');
  addMode('move', 'Kontur verschieben', 'move');
  addMode('resize', 'Größe ändern', 'scale');
  addMode('align', 'Ausrichten', 'align');
  addMode('view', 'Ansicht verschieben und zoomen', 'pan');

  const contour = document.createElement('select');
  contour.className = 'tablet-sketch-role';
  contour.setAttribute('aria-label', 'Konturrolle');
  contour.add(new Option('Außen', 'outer'));
  contour.add(new Option('Loch', 'hole'));
  contour.addEventListener('change', () => change(role, contour.value), options);
  tools.append(contour);

  const finger = document.createElement('div');
  finger.id = 'sketch-finger-drawing';
  finger.className = 'tablet-sketch-finger';
  finger.setAttribute('role', 'radiogroup');
  finger.setAttribute('aria-label', 'Mit dem Finger zeichnen');
  const fingerModes = [['on', 'Finger'], ['auto', 'Auto'], ['off', 'Aus']].map(([value, text]) => {
    const label = document.createElement('label');
    const input = document.createElement('input');
    input.type = 'radio';
    input.name = 'tablet-sketch-finger-mode';
    input.value = value;
    const title = document.createElement('span');
    title.textContent = text;
    label.append(input, title);
    finger.append(label);
    return input;
  });
  finger.addEventListener('change', event => setFingerMode(event.target.value), options);
  tools.append(finger);

  function showPenProximity(nearby) {
    penNearby = nearby;
    const blocked = nearby && finger.dataset.mode === 'auto';
    finger.dataset.penNearby = String(blocked);
    finger.title = blocked ? 'S Pen erkannt. Fingereingabe pausiert.' : 'Fingereingabe wählen';
  }
  window.addEventListener('mini-sketch-pen-near', event => {
    surfaceRequest++;
    showPenProximity(event.detail);
  }, options);

  for (const [id, icon, label] of [
    ['sketch-fit', 'fit', 'Einpassen'],
    ['sketch-undo', 'undo', 'Rückgängig'],
    ['sketch-redo', 'redo', 'Wiederholen'],
  ]) (id === 'sketch-undo' ? actions : tools).append(decorate($(id), icon, label));

  const gridButton = button('grid', 'Raster einstellen', () => {
    showPanel(true);
    section.scrollIntoView({block: 'nearest'});
  });
  gridButton.classList.add('tablet-sketch-grid-button');
  const gridSize = document.createElement('span');
  gridButton.append(gridSize);
  tools.append(gridButton);
  if (hiddenEdges) tools.append(hiddenEdges);

  const spacer = document.createElement('span');
  spacer.className = 'tablet-sketch-bar-spacer';
  actions.append(spacer);
  const panelButton = button('panel', 'Maße und Details', () => showPanel(panel.hidden));
  panelButton.id = 'tablet-sketch-panel-toggle';
  panelButton.setAttribute('aria-controls', panel.id);
  actions.append(panelButton);
  const panelEdge = createTabletPanelToggle({panel, side: 'right', label: 'Maße und Details', onToggle: () => showPanel(panel.hidden)});
  panel.after(panelEdge.button);
  if (openPractice && !isPracticing) tools.append(button('practice', 'Zeichnen üben', openPractice));
  for (const [id, icon] of [
    ['sketch-preview', 'preview'],
    ['sketch-apply', 'save'],
    ['sketch-cancel', 'close'],
  ]) {
    const control = $(id);
    if (id === 'sketch-apply' && transfer) actions.append(transfer);
    actions.append(decorate(control, icon, control.textContent.trim()));
    if (id !== 'sketch-cancel') control.addEventListener('click', () => showPanel(true), {capture: true, ...options});
  }
  panel.querySelector('.modal-actions')?.remove();
  top.append(bar);
  if (feedback) top.append(feedback);

  function showPanel(show) {
    panel.hidden = !show;
    editor.classList.toggle('tablet-sketch-details-open', show);
    panelEdge.setExpanded(show);
    panelButton.setAttribute('aria-expanded', String(show));
    panelButton.setAttribute('aria-pressed', String(show));
    updateSurface();
  }

  function updateSurface() {
    const choice = gestureSettings.values.fingerDrawingMode;
    // The WebView blocks single-finger drawing in this mode and still tracks pinch.
    const mode = choice === 'off' || board.dataset.photoCalibrating === 'true' ? 'on' : choice;
    let rect = null;
    if (dialog.open && board.clientWidth && board.clientHeight) {
      const box = board.getBoundingClientRect();
      const right = panel.hidden || compact.matches ? box.right : Math.min(box.right, panel.getBoundingClientRect().left);
      const unit = (coordinate, size) => Math.round(Math.max(0, Math.min(1, coordinate / size)) * 10000) / 10000;
      rect = [unit(box.left, innerWidth), unit(box.top, innerHeight), unit(right, innerWidth), unit(box.bottom, innerHeight)];
    }
    const signature = JSON.stringify([rect, mode]);
    if (sentSurface === signature) return;
    sentSurface = signature;
    const request = ++surfaceRequest;
    void setPenSurface?.(rect, mode)?.then(result => {
      if (request === surfaceRequest && !listeners.signal.aborted && typeof result.penNearby === 'boolean') {
        showPenProximity(result.penNearby);
      }
    }).catch(() => {});
  }

  function update() {
    const currentShape = profile.hidden ? shape.value : kind.value;
    for (const {control, mode, drawingShape} of modes) {
      control.disabled = !!tool.querySelector('option[value="' + mode + '"]')?.disabled ||
        (!!drawingShape && shape.disabled);
      control.setAttribute('aria-pressed', String(tool.value === mode && (!drawingShape || currentShape === drawingShape)));
    }
    contour.value = role.value;
    contour.disabled = role.disabled;
    finger.dataset.mode = gestureSettings.values.fingerDrawingMode;
    for (const input of fingerModes) input.checked = input.value === finger.dataset.mode;
    showPenProximity(penNearby);
    const spacing = Number(grid.value);
    gridSize.textContent = spacing.toLocaleString('de-DE') + ' mm';
    refreshGridControls(spacing);
    gridButton.setAttribute('aria-label', 'Raster einstellen · ' + gridSize.textContent);
    updateSurface();
  }

  editor.addEventListener('change', event => {
    if ([tool, shape, role, kind, grid, mode].includes(event.target)) update();
  }, options);
  grid.addEventListener('input', update, options);
  const dimensionEditor = panel.querySelector('.sketch-constraint-direct-editor');
  const editorVisibility = new MutationObserver(() => {
    if (!dimensionEditor.hidden) showPanel(true);
  });
  if (dimensionEditor) editorVisibility.observe(dimensionEditor, {attributes: true, attributeFilter: ['hidden']});
  const calibrationMode = new MutationObserver(updateSurface);
  calibrationMode.observe(board, {attributes: true, attributeFilter: ['data-photo-calibrating']});

  const size = new ResizeObserver(updateSurface);
  size.observe(board);
  size.observe(panel);
  window.addEventListener('resize', updateSurface, options);
  compact.addEventListener('change', updateSurface, options);
  const close = () => {
    calibrationMode.disconnect();
    size.disconnect();
    editorVisibility.disconnect();
    closeGridPad();
    listeners.abort();
    if (sentSurface) void setPenSurface?.(null, 'on')?.catch(() => {});
    sentSurface = '';
  };
  dialog.addEventListener('close', () => {
    if (!dialog.open) close();
  }, options);
  if (!profile.hidden) change(role, 'outer');
  showPanel(false);
  update();
  return {close, update, showPanel};
}

function installTabletGrid(panel, grid, options, inPractice) {
  const key = 'formnaro-tablet-sketch-grid-v1';
  const section = document.createElement('fieldset');
  section.className = 'tablet-sketch-grid-settings';
  const heading = document.createElement('legend');
  heading.textContent = 'Raster und Fang';
  const label = grid.closest('label');
  label.hidden = true;
  grid.max = '1000';
  grid.step = 'any';
  grid.inputMode = 'none';
  const spacingChoices = document.createElement('div');
  spacingChoices.className = 'tablet-sketch-grid-choices';
  spacingChoices.setAttribute('aria-label', 'Rasterabstand in Millimetern');
  const presets = [0.5, 1, 2, 5, 10].map(value => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = value.toLocaleString('de-DE');
    button.setAttribute('aria-label', 'Raster ' + button.textContent + ' mm');
    button.addEventListener('click', () => setSpacing(value), options);
    spacingChoices.append(button);
    return {button, value};
  });
  const edit = document.createElement('button');
  edit.type = 'button';
  edit.className = 'tablet-sketch-grid-custom';
  edit.addEventListener('click', () => openTabletDimensionPad({
    anchor: edit,
    value: grid.value,
    caption: 'Rasterabstand in Millimetern',
    accept(value) {
      if (!validSpacing(value)) {
        throw Error('Rasterabstand zwischen 0,01 und 1.000 mm eingeben.');
      }
      setSpacing(value);
    },
  }), options);
  const mode = document.createElement('select');
  mode.id = 'tablet-sketch-grid-mode';
  mode.add(new Option('Rasterkreuzungen', 'corners'));
  mode.add(new Option('Zellmitten', 'centers'));
  mode.add(new Option('Kreuzungen und Zellmitten', 'both'));
  const modeLabel = document.createElement('label');
  modeLabel.append('Rasterfangpunkte', mode);
  const switches = document.createElement('div');
  switches.className = 'tablet-sketch-grid-switches';
  section.append(heading, switches, label, spacingChoices, edit, modeLabel);
  panel.insertBefore(section, panel.children[1] ?? null);

  const allowed = new Set(['corners', 'centers', 'both']);
  const validSpacing = value => Number.isFinite(value) && value >= 0.01 && value <= 1000;
  let stored = null;
  if (!inPractice) {
    try { stored = JSON.parse(localStorage.getItem(key)); } catch {}
  }
  const setSpacing = value => {
    grid.value = String(value);
    grid.dispatchEvent(new Event('input', {bubbles: true}));
    grid.dispatchEvent(new Event('change', {bubbles: true}));
  };
  function refreshGridControls(value) {
    for (const preset of presets) preset.button.setAttribute('aria-pressed', String(value === preset.value));
    edit.textContent = 'Eigener Abstand · ' + value.toLocaleString('de-DE') + ' mm';
  }

  let spacing = validSpacing(stored?.spacing) ? stored.spacing : 1;
  grid.value = String(spacing);
  mode.value = allowed.has(stored?.mode) ? stored.mode : 'corners';
  grid.dataset.mode = mode.value;
  const flags = {};
  for (const [name, title, enabled] of [
    ['showGrid', 'Raster anzeigen', stored?.spacing !== 0],
    ['gridSnap', 'Rasterfang', stored?.spacing !== 0],
    ['pointSnap', 'Punktfang', true],
  ]) {
    const option = document.createElement('label');
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = typeof stored?.[name] === 'boolean' ? stored[name] : enabled;
    flags[name] = input.checked;
    grid.dataset[name] = String(input.checked);
    option.append(input, title);
    switches.append(option);
    input.addEventListener('change', () => {
      flags[name] = input.checked;
      grid.dataset[name] = String(input.checked);
      grid.dispatchEvent(new Event('input', {bubbles: true}));
      save();
    }, options);
  }
  function save() {
    if (inPractice) return;
    try { localStorage.setItem(key, JSON.stringify({spacing, mode: mode.value, ...flags})); } catch {}
  }
  grid.addEventListener('change', () => {
    const value = grid.value.trim() === '' ? NaN : Number(grid.value);
    if (validSpacing(value)) spacing = value;
    if (Number(grid.value) !== spacing || grid.value.trim() === '') {
      grid.value = String(spacing);
      grid.dispatchEvent(new Event('input', {bubbles: true}));
    }
    save();
  }, options);
  mode.addEventListener('change', () => {
    grid.dataset.mode = mode.value;
    grid.dispatchEvent(new Event('input', {bubbles: true}));
    save();
  }, options);
  grid.dispatchEvent(new Event('input', {bubbles: true}));
  return {grid, mode, section, refreshGridControls, closeGridPad: () => closeTabletDimensionPad(edit)};
}
