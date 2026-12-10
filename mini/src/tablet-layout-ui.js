import {
  TABLET_LAYOUT_GRID_STEP,
  TABLET_LAYOUT_ITEMS,
  TABLET_LAYOUT_ZONES,
  createTabletLayoutStore,
  defaultTabletLayout,
  moveTabletLayoutItem,
  setTabletLayoutHidden,
  validateTabletLayout,
} from './tablet-layout-data.js';

const ZONE_TARGETS = {
  header: 'header nav',
  toolbar: '.command-bar',
  controls: '.tablet-controls',
  view: '.viewport-top',
};
const ZONE_LABELS = {
  header: 'Kopfzeile',
  toolbar: 'Werkzeugleiste',
  controls: 'Tablet-Leiste',
  view: 'Ansicht',
};
const HIDDEN_CLASS = 'tablet-layout-hidden';
const FLOATING_CLASS = 'tablet-layout-floating';
const SWAPPED_CLASS = 'tablet-layout-swapped';
const EDITING_CLASS = 'tablet-layout-editing';
const MIN_GRID_WIDTH = 760;
const GRID_LIMIT = 255;
const DRAG_START_PX = 4;
const ITEM_BY_KEY = new Map(TABLET_LAYOUT_ITEMS.map(entry => [entry.key, entry]));

const copyLayout = layout => validateTabletLayout(JSON.parse(JSON.stringify(layout)));
const gridPosition = (value, step) => Math.max(0, Math.min(GRID_LIMIT, Math.round(value / step)));

export function createTabletLayout({document, storage, toast = () => {}}) {
  if (!document || typeof document.createElement !== 'function') {
    throw new Error('Die Layout-Oberfläche braucht ein Dokument.');
  }
  const store = createTabletLayoutStore(storage);
  const reportToast = (message, error = false) => {
    try {
      toast(message, error);
    } catch {
      // A failing toast must never break the visible controls.
    }
  };
  let editing = null;
  let settings = null;

  function viewWidth() {
    const width = Number(document.defaultView?.innerWidth);
    return Number.isFinite(width) && width > 0 ? width : 1024;
  }

  function nodeFor(key) {
    return typeof document.getElementById === 'function' ? document.getElementById(key) : null;
  }

  function zoneContainers() {
    const containers = {};
    for (const zone of TABLET_LAYOUT_ZONES) {
      containers[zone] = document.querySelector(ZONE_TARGETS[zone]);
    }
    return containers;
  }

  function containsTool(node) {
    for (const child of node.children ?? []) {
      const id = child.id;
      if (id && ITEM_BY_KEY.has(id) && !child.classList.contains(HIDDEN_CLASS) && !child.hidden) {
        return true;
      }
      if (containsTool(child)) return true;
    }
    return false;
  }

  function cleanContainer(container) {
    const groups = [...container.querySelectorAll('.tool-group')];
    for (const group of groups) {
      group.classList.toggle(HIDDEN_CLASS, !containsTool(group));
    }
    const children = [...container.children];
    const kinds = children.map(child => {
      if (child.classList.contains(HIDDEN_CLASS) || child.hidden) return 'hidden';
      if (child.classList.contains('tool-divider')) return 'divider';
      if (child.classList.contains('tool-spacer')) return 'spacer';
      if (containsTool(child) || (child.id && ITEM_BY_KEY.has(child.id))) return 'tool';
      return 'other';
    });
    children.forEach((child, index) => {
      if (kinds[index] !== 'divider') return;
      let before = false;
      let after = false;
      for (let at = index - 1; at >= 0; at -= 1) {
        if (kinds[at] === 'tool') {
          before = true;
          break;
        }
      }
      for (let at = index + 1; at < kinds.length; at += 1) {
        if (kinds[at] === 'tool') {
          after = true;
          break;
        }
      }
      const duplicate = index > 0 && kinds[index - 1] === 'divider';
      child.classList.toggle(HIDDEN_CLASS, !before || !after || duplicate);
    });
    const visibleGroup = groups.some(group => !group.classList.contains(HIDDEN_CLASS));
    children.forEach((child, index) => {
      if (kinds[index] === 'spacer') child.classList.toggle(HIDDEN_CLASS, !visibleGroup);
    });
  }

  function apply(value) {
    let layout;
    try {
      layout = value ? validateTabletLayout(value) : store.current();
    } catch (error) {
      reportToast(error.message, true);
      return;
    }
    const width = viewWidth();
    const containers = zoneContainers();
    for (const zone of TABLET_LAYOUT_ZONES) {
      const container = containers[zone];
      if (!container) continue;
      for (const key of layout.zones[zone]) {
        const node = nodeFor(key);
        if (!node) continue;
        container.append(node);
        const grid = layout.grid[key];
        if (width >= MIN_GRID_WIDTH && Array.isArray(grid)) {
          node.style.position = 'fixed';
          node.style.left = `${grid[0] * TABLET_LAYOUT_GRID_STEP}px`;
          node.style.top = `${grid[1] * TABLET_LAYOUT_GRID_STEP}px`;
          node.style.zIndex = '60';
          node.classList.add(FLOATING_CLASS);
          node.setAttribute('data-layout-grid', 'true');
        } else {
          node.style.position = '';
          node.style.left = '';
          node.style.top = '';
          node.style.zIndex = '';
          node.classList.remove(FLOATING_CLASS);
          node.removeAttribute('data-layout-grid');
        }
        node.classList.toggle(HIDDEN_CLASS, layout.hidden.includes(key));
      }
    }
    for (const container of Object.values(containers)) {
      if (container) cleanContainer(container);
    }

    const main = document.querySelector('main') || document.documentElement;
    const setSize = (name, value) => {
      if (value === null || value === undefined) main.style.removeProperty(name);
      else main.style.setProperty(name, `${value}px`);
    };
    setSize('--tablet-shapes-size', layout.leftWidth);
    setSize('--tablet-properties-size', layout.rightWidth);
    main.style.setProperty('--tablet-grip-size', `${layout.gripSize}px`);
    document.documentElement.classList.toggle(SWAPPED_CLASS, layout.swapSides);
    return layout;
  }

  function makeElement(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  }

  function makeButton(text, className) {
    const button = makeElement('button', className, text);
    button.type = 'button';
    return button;
  }

  function toolNodeFromTarget(target) {
    for (let node = target; node; node = node.parentNode) {
      if (node === document) return null;
      if (editing?.overlay && node === editing.overlay) return null;
      const id = node.id;
      if (id && ITEM_BY_KEY.has(id)) return node;
    }
    return null;
  }

  function targetAt(x, y) {
    if (!editing) return null;
    const containers = zoneContainers();
    for (const zone of TABLET_LAYOUT_ZONES) {
      const container = containers[zone];
      if (!container) continue;
      const rect = container.getBoundingClientRect();
      if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) continue;
      const keys = editing.draft.zones[zone].filter(key => key !== editing.drag?.key);
      let index = keys.length;
      for (let at = 0; at < keys.length; at += 1) {
        const node = nodeFor(keys[at]);
        if (!node) continue;
        const nodeRect = node.getBoundingClientRect();
        if (x < nodeRect.left + nodeRect.width / 2) {
          index = at;
          break;
        }
      }
      return {zone, index, rect};
    }
    return {
      grid: [
        gridPosition(x, TABLET_LAYOUT_GRID_STEP),
        gridPosition(y, TABLET_LAYOUT_GRID_STEP),
      ],
    };
  }

  function showMarker(target) {
    if (!editing) return;
    const marker = editing.marker;
    marker.hidden = !target;
    if (!target) return;
    if (target.grid) {
      marker.style.left = `${target.grid[0] * TABLET_LAYOUT_GRID_STEP}px`;
      marker.style.top = `${target.grid[1] * TABLET_LAYOUT_GRID_STEP}px`;
      marker.style.width = `${TABLET_LAYOUT_GRID_STEP}px`;
      marker.style.height = `${TABLET_LAYOUT_GRID_STEP}px`;
      marker.classList.add('grid');
      marker.setAttribute('data-layout-marker', 'grid');
      return;
    }
    const keys = editing.draft.zones[target.zone].filter(key => key !== editing.drag?.key);
    let anchor = null;
    for (let at = target.index; at < keys.length; at += 1) {
      anchor = nodeFor(keys[at]);
      if (anchor) break;
    }
    const rect = anchor ? anchor.getBoundingClientRect() : target.rect;
    marker.style.left = `${anchor ? rect.left - 2 : rect.right - 2}px`;
    marker.style.top = `${rect.top}px`;
    marker.style.width = '4px';
    marker.style.height = `${rect.height}px`;
    marker.classList.remove('grid');
    marker.setAttribute('data-layout-marker', 'zone');
  }

  function clearDrag() {
    if (!editing) return;
    const drag = editing.drag;
    if (drag?.node) {
      drag.node.classList.remove('tablet-layout-dragging');
      drag.node.removeAttribute('data-layout-dragging');
    }
    editing.drag = null;
    editing.ghost.hidden = true;
    editing.marker.hidden = true;
  }

  function onPointerDown(event) {
    if (!editing) return;
    if (event.button !== undefined && event.button !== 0) return;
    const node = toolNodeFromTarget(event.target);
    if (!node) return;
    event.preventDefault();
    event.stopPropagation();
    editing.drag = {
      key: node.id,
      node,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      moved: false,
    };
    node.classList.add('tablet-layout-dragging');
    node.setAttribute('data-layout-dragging', 'true');
    try {
      node.setPointerCapture?.(event.pointerId);
    } catch {
      // Pointer capture is optional; document listeners still follow the drag.
    }
  }

  function onPointerMove(event) {
    if (!editing?.drag || editing.drag.pointerId !== event.pointerId) return;
    event.preventDefault();
    event.stopPropagation();
    const drag = editing.drag;
    const distance = Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY);
    if (distance > DRAG_START_PX) drag.moved = true;
    if (!drag.moved) return;
    editing.ghost.hidden = false;
    editing.ghost.textContent = ITEM_BY_KEY.get(drag.key)?.label ?? drag.key;
    editing.ghost.style.left = `${Math.max(0, Math.min(viewWidth() - 150, event.clientX + 12))}px`;
    editing.ghost.style.top = `${Math.max(0, event.clientY + 12)}px`;
    const target = targetAt(event.clientX, event.clientY);
    drag.target = target;
    showMarker(target);
  }

  function onPointerUp(event) {
    if (!editing?.drag || editing.drag.pointerId !== event.pointerId) return;
    event.preventDefault();
    event.stopPropagation();
    if (editing.overlay.contains(event.target)) {
      clearDrag();
      return;
    }
    const drag = editing.drag;
    const target = drag.moved ? targetAt(event.clientX, event.clientY) : null;
    clearDrag();
    if (!target) return;
    try {
      if (target.zone) {
        const next = moveTabletLayoutItem(editing.draft, drag.key, target.zone, target.index);
        delete next.grid[drag.key];
        editing.draft = next;
      } else if (target.grid) {
        const grid = {...editing.draft.grid, [drag.key]: target.grid};
        editing.draft = validateTabletLayout({...editing.draft, grid});
      }
      apply(editing.draft);
    } catch (error) {
      reportToast(error.message, true);
    }
  }

  function onPointerCancel(event) {
    if (event) event.stopPropagation();
    clearDrag();
  }

  function onClick(event) {
    if (!editing) return;
    if (editing.overlay.contains(event.target)) return;
    if (!toolNodeFromTarget(event.target)) return;
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation?.();
  }

  function onKeyDown(event) {
    if (!editing || event.key !== 'Escape') return;
    event.preventDefault();
    stopEditing();
  }

  function discardEditing() {
    if (!editing) return;
    const state = editing;
    clearDrag();
    editing = null;
    for (const [type, listener] of state.listeners) {
      document.removeEventListener(type, listener, true);
    }
    state.overlay.remove();
    document.documentElement.classList.remove(EDITING_CLASS);
    try {
      apply(store.current());
    } catch (error) {
      reportToast(error.message, true);
    }
  }

  function finishEditing() {
    if (!editing) return;
    try {
      const saved = store.set(editing.draft);
      const state = editing;
      clearDrag();
      editing = null;
      for (const [type, listener] of state.listeners) {
        document.removeEventListener(type, listener, true);
      }
      state.overlay.remove();
      document.documentElement.classList.remove(EDITING_CLASS);
      apply(saved);
      settings?.refresh?.();
      editStatus?.('Layout gespeichert.');
      reportToast('Layout gespeichert.');
    } catch (error) {
      reportToast(error.message, true);
      if (editing) editStatus?.('Speichern fehlgeschlagen. Du kannst es erneut versuchen oder verwerfen.');
    }
  }

  function editStatus(text) {
    if (editing?.status) editing.status.textContent = text;
  }

  function startEditing() {
    if (editing) return;
    let draft;
    try {
      draft = copyLayout(store.current());
    } catch (error) {
      reportToast(error.message, true);
      return;
    }
    const overlay = makeElement('div', 'tablet-layout-overlay');
    const marker = makeElement('div', 'tablet-layout-marker');
    marker.hidden = true;
    const ghost = makeElement('div', 'tablet-layout-ghost');
    ghost.hidden = true;
    const bar = makeElement('section', 'tablet-layout-editbar');
    bar.setAttribute('role', 'region');
    bar.setAttribute('aria-label', 'Layout bearbeiten');
    const title = makeElement('strong', '', 'Layout bearbeiten');
    const hint = makeElement(
      'p',
      '',
      'Werkzeuge ziehen. Über einer Leiste einsortieren oder über freier Fläche am 44-px-Raster ablegen.',
    );
    const actions = makeElement('div', 'tablet-layout-editbar-actions');
    const done = makeButton('Fertig', 'tablet-layout-done primary');
    const cancel = makeButton('Verwerfen', 'tablet-layout-cancel');
    const reset = makeButton('Standard', 'tablet-layout-default');
    const status = makeElement('p', 'tablet-layout-status', '');
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');
    actions.append(done, cancel, reset);
    bar.append(title, hint, actions, status);
    overlay.append(marker, ghost, bar);
    document.body.append(overlay);

    const listeners = new Map();
    const listen = (type, listener) => {
      listeners.set(type, listener);
      document.addEventListener(type, listener, true);
    };
    editing = {draft, overlay, marker, ghost, bar, status, drag: null, listeners};
    listen('pointerdown', onPointerDown);
    listen('pointermove', onPointerMove);
    listen('pointerup', onPointerUp);
    listen('pointercancel', onPointerCancel);
    listen('click', onClick);
    listen('keydown', onKeyDown);
    done.addEventListener('click', finishEditing);
    cancel.addEventListener('click', stopEditing);
    reset.addEventListener('click', () => {
      if (!editing) return;
      editing.draft = defaultTabletLayout();
      apply(editing.draft);
      editStatus('Standardanordnung geladen. Noch nicht gespeichert.');
    });
    document.documentElement.classList.add(EDITING_CLASS);
    apply(draft);
    try {
      done.focus?.();
    } catch {
      // Focus is a convenience, not a requirement for editing.
    }
  }

  function stopEditing() {
    discardEditing();
  }

  function mountSettings(root) {
    if (!root || typeof root.append !== 'function') {
      throw new Error('Die Layout-Einstellungen brauchen einen Container.');
    }
    if (settings) settings.dispose();
    const wrap = makeElement('section', 'tablet-layout-settings');
    wrap.setAttribute('aria-label', 'Layout');
    wrap.append(
      makeElement('h3', '', 'Layout'),
      makeElement(
        'p',
        'tablet-layout-note',
        'Ordne Werkzeuge und Leisten nach deinen Wünschen. Alles bleibt auf diesem Gerät.',
      ),
    );
    const start = makeButton('Layout bearbeiten', 'tablet-layout-start');
    const swap = makeButton('Seiten tauschen', 'tablet-layout-swap');
    swap.setAttribute('data-layout-action', 'swap');
    swap.setAttribute('aria-pressed', 'false');
    wrap.append(start, swap);

    const list = makeElement('div', 'tablet-layout-list');
    list.setAttribute('role', 'list');
    list.setAttribute('aria-label', 'Alle Werkzeuge');
    const rows = [];
    for (const item of TABLET_LAYOUT_ITEMS) {
      const row = makeElement('div', 'tablet-layout-row');
      row.setAttribute('role', 'listitem');
      row.setAttribute('data-layout-key', item.key);
      const name = makeElement('span', 'tablet-layout-name', item.label);
      const zone = makeElement('select', 'tablet-layout-zone');
      zone.setAttribute('aria-label', `Bereich für ${item.label}`);
      zone.setAttribute('data-layout-zone', item.key);
      for (const value of TABLET_LAYOUT_ZONES) {
        const option = makeElement('option', '', ZONE_LABELS[value]);
        option.value = value;
        zone.append(option);
      }
      const back = makeButton('Früher', 'tablet-layout-back');
      back.setAttribute('aria-label', `${item.label} früher einsortieren`);
      const forward = makeButton('Später', 'tablet-layout-forward');
      forward.setAttribute('aria-label', `${item.label} später einsortieren`);
      const visibleLabel = makeElement('label', 'tablet-layout-visible');
      const visible = makeElement('input', '');
      visible.type = 'checkbox';
      visible.setAttribute('data-layout-visible', item.key);
      visible.setAttribute('aria-label', `${item.label} sichtbar`);
      visibleLabel.append(visible, makeElement('span', '', 'Sichtbar'));
      row.append(name, zone, back, forward, visibleLabel);
      list.append(row);
      rows.push({item, zone, back, forward, visible});
      zone.addEventListener('change', () => {
        run(() => {
          const layout = store.current();
          const from = TABLET_LAYOUT_ZONES.find(name => layout.zones[name].includes(item.key));
          let next = moveTabletLayoutItem(layout, item.key, zone.value, layout.zones[zone.value].length);
          if (from !== zone.value && next.grid[item.key]) {
            delete next.grid[item.key];
            next = validateTabletLayout(next);
          }
          commit(next);
        });
      });
      back.addEventListener('click', () => moveWithin(item.key, -1));
      forward.addEventListener('click', () => moveWithin(item.key, 1));
      visible.addEventListener('change', () => {
        if (item.locked) {
          visible.checked = true;
          return;
        }
        run(() => commit(setTabletLayoutHidden(store.current(), item.key, !visible.checked)));
      });
    }
    wrap.append(list);

    const fields = makeElement('div', 'tablet-layout-fields');
    const widthInputs = {};
    for (const [field, text] of [
      ['leftWidth', 'Breite Formen (px)'],
      ['rightWidth', 'Breite Eigenschaften (px)'],
    ]) {
      const label = makeElement('label', '', text);
      const input = makeElement('input', '');
      input.type = 'number';
      input.min = '140';
      input.max = '420';
      input.step = '1';
      input.setAttribute('data-layout-width', field);
      input.setAttribute('aria-label', text);
      label.append(input);
      fields.append(label);
      widthInputs[field] = input;
      input.addEventListener('change', () => {
        run(() => {
          const raw = String(input.value).trim();
          const width = raw === '' ? null : Number(raw);
          if (width !== null && !Number.isFinite(width)) throw new Error('Bitte eine Breite zwischen 140 und 420 eingeben.');
          commit(validateTabletLayout({...store.current(), [field]: width}));
        });
      });
    }
    const gripLabel = makeElement('label', '', 'Griffgröße (px)');
    const grip = makeElement('input', '');
    grip.type = 'range';
    grip.min = '12';
    grip.max = '32';
    grip.step = '1';
    grip.setAttribute('data-layout-grip', 'true');
    grip.setAttribute('aria-label', 'Griffgröße in Pixeln');
    const gripOutput = makeElement('output', 'tablet-layout-grip-output', '18');
    gripLabel.append(grip, gripOutput);
    fields.append(gripLabel);
    grip.addEventListener('input', () => {
      gripOutput.textContent = String(grip.value);
    });
    grip.addEventListener('change', () => {
      run(() => commit(validateTabletLayout({...store.current(), gripSize: Number(grip.value)})));
    });
    wrap.append(fields);

    const library = makeElement('div', 'tablet-layout-library');
    library.append(makeElement('h4', '', 'Benannte Layouts'));
    const names = makeElement('select', 'tablet-layout-names');
    names.setAttribute('data-layout-names', 'true');
    names.setAttribute('aria-label', 'Gespeicherte Layouts');
    const nameInput = makeElement('input', 'tablet-layout-name-input');
    nameInput.type = 'text';
    nameInput.maxLength = 60;
    nameInput.placeholder = 'Zum Beispiel: Arbeiten';
    nameInput.setAttribute('data-layout-name', 'true');
    nameInput.setAttribute('aria-label', 'Name für ein neues Layout');
    const save = makeButton('Speichern', 'tablet-layout-save');
    save.setAttribute('data-layout-save', 'true');
    const load = makeButton('Laden', 'tablet-layout-load');
    load.setAttribute('data-layout-load', 'true');
    const remove = makeButton('Löschen', 'tablet-layout-remove');
    remove.setAttribute('data-layout-remove', 'true');
    const libraryActions = makeElement('div', 'tablet-layout-library-actions');
    libraryActions.append(save, load, remove);
    library.append(names, nameInput, libraryActions);
    wrap.append(library);

    save.addEventListener('click', () => {
      run(() => {
        const clean = store.saveAs(nameInput.value);
        refresh();
        statusText(`Layout „${clean}“ gespeichert.`);
      });
    });
    load.addEventListener('click', () => {
      if (!names.value) {
        reportToast('Bitte ein Layout auswählen.', true);
        return;
      }
      run(() => {
        const loaded = store.load(names.value);
        apply(loaded);
        refresh();
        statusText('Layout geladen.');
        reportToast('Layout geladen.');
      });
    });
    remove.addEventListener('click', () => {
      if (!names.value) {
        reportToast('Bitte ein Layout auswählen.', true);
        return;
      }
      run(() => {
        store.remove(names.value);
        refresh();
        statusText('Layout gelöscht.');
      });
    });

    const textField = makeElement('label', 'tablet-layout-text-field', 'Layout als Text');
    const text = makeElement('textarea', 'tablet-layout-text');
    text.rows = 4;
    text.spellcheck = false;
    text.setAttribute('data-layout-text', 'true');
    text.setAttribute('aria-label', 'Layout als Text');
    textField.append(text);
    const exportButton = makeButton('Exportieren', 'tablet-layout-export');
    exportButton.setAttribute('data-layout-export', 'true');
    const importButton = makeButton('Importieren', 'tablet-layout-import');
    importButton.setAttribute('data-layout-import', 'true');
    const textActions = makeElement('div', 'tablet-layout-text-actions');
    textActions.append(exportButton, importButton);
    wrap.append(textField, textActions);

    const status = makeElement('p', 'tablet-layout-status', '');
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');
    wrap.append(status);

    function statusText(textValue) {
      status.textContent = textValue;
    }

    function run(action) {
      try {
        action();
      } catch (error) {
        reportToast(error.message, true);
        statusText(error.message);
        refresh();
      }
    }

    function commit(next) {
      const saved = store.set(next);
      apply(saved);
      refresh();
      return saved;
    }

    function moveWithin(key, delta) {
      run(() => {
        const layout = store.current();
        const zone = TABLET_LAYOUT_ZONES.find(name => layout.zones[name].includes(key));
        const at = layout.zones[zone].indexOf(key);
        const target = Math.max(0, Math.min(layout.zones[zone].length - 1, at + delta));
        if (target === at) return;
        commit(moveTabletLayoutItem(layout, key, zone, target));
      });
    }

    function refresh() {
      let layout;
      try {
        layout = store.current();
      } catch (error) {
        reportToast(error.message, true);
        statusText(error.message);
        return;
      }
      for (const {item, zone, back, forward, visible} of rows) {
        const zoneName = TABLET_LAYOUT_ZONES.find(name => layout.zones[name].includes(item.key));
        zone.value = zoneName;
        const at = layout.zones[zoneName].indexOf(item.key);
        back.disabled = at <= 0;
        forward.disabled = at >= layout.zones[zoneName].length - 1;
        visible.checked = !layout.hidden.includes(item.key);
        visible.disabled = item.locked;
      }
      swap.setAttribute('aria-pressed', String(layout.swapSides));
      widthInputs.leftWidth.value = layout.leftWidth === null ? '' : String(layout.leftWidth);
      widthInputs.rightWidth.value = layout.rightWidth === null ? '' : String(layout.rightWidth);
      grip.value = String(layout.gripSize);
      gripOutput.textContent = String(layout.gripSize);
      const selected = names.value;
      let saved = [];
      try {
        saved = store.list();
      } catch (error) {
        reportToast(error.message, true);
      }
      names.replaceChildren();
      const placeholder = makeElement('option', '', saved.length ? 'Layout wählen …' : 'Noch keine eigenen Layouts');
      placeholder.value = '';
      names.append(placeholder);
      for (const name of saved) {
        const option = makeElement('option', '', name);
        option.value = name;
        names.append(option);
      }
      if (saved.includes(selected)) names.value = selected;
      load.disabled = saved.length === 0;
      remove.disabled = saved.length === 0;
    }

    start.addEventListener('click', startEditing);
    swap.addEventListener('click', () => {
      run(() => commit(validateTabletLayout({...store.current(), swapSides: !store.current().swapSides})));
    });
    exportButton.addEventListener('click', () => {
      run(() => {
        text.value = store.exportText();
        statusText('Layout als Text bereit.');
      });
    });
    importButton.addEventListener('click', () => {
      run(() => {
        const imported = store.importText(text.value);
        apply(imported);
        refresh();
        statusText('Layout übernommen.');
        reportToast('Layout übernommen.');
      });
    });

    root.append(wrap);
    refresh();
    apply();

    const current = {
      refresh,
      dispose() {
        if (settings === current) settings = null;
        stopEditing();
        wrap.remove();
      },
    };
    settings = current;
    return () => current.dispose();
  }

  return {apply, startEditing, stopEditing, mountSettings};
}
