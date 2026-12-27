import {TABLET_LAYOUT_GRID_STEP as step} from './tablet-layout-data.js';
import {moveSketchToolbarItem, sketchToolbarCaptions} from './tablet-sketch-toolbar.js';
import {bindSketchPenButton} from '../../src/sketch-alignment-guides.js';
import preset from './tablet-sketch-default-layout.json';

const clamp = (n, max) => Math.min(Math.max(0, n), Math.max(0, max));
const round = n => Math.round(n / step) * step;

export function placeSketchToolbarControl(control, position, dialog, headerHeight) {
  const maxX = dialog.clientWidth - control.offsetWidth;
  const maxY = dialog.clientHeight - control.offsetHeight;
  control.style.left = `${clamp(round(position[0] * maxX), maxX)}px`;
  // Keep the two preset rows below a wrapping header. User placements stay absolute.
  const key = control.dataset.sketchToolbarKey;
  const standard = preset.grid[key];
  const belowHeader = standard?.[1] > 0 && standard.every((n, i) => n === position[i]);
  const row = belowHeader ? Math.ceil(headerHeight / step) + (standard[1] === preset.grid.copy[1] ? 1 : 0) : 0;
  control.style.top = `${clamp(Math.max(row * step, round(position[1] * maxY)), maxY)}px`;
}

export function editSketchToolbar({dialog, controls, layout, preview, onClose, panel, showPanel, tools, inert}) {
  const overlay = document.createElement('div');
  overlay.className = 'tablet-sketch-layout-editor';
  overlay.style.setProperty('--layout-grid-step', `${step}px`);
  const actions = document.createElement('div');
  actions.className = 'tablet-sketch-layout-edit-actions';
  const instruction = 'Knöpfe mit Stift oder Finger ziehen';
  const occupied = 'Dieser Platz ist bereits belegt.';
  const note = document.createElement('span');
  note.setAttribute('role', 'status');
  note.textContent = instruction;
  const marker = document.createElement('div');
  marker.className = 'tablet-sketch-layout-marker';
  marker.hidden = true;
  const ghost = document.createElement('div');
  ghost.className = 'tablet-sketch-layout-ghost';
  ghost.inert = true;
  ghost.hidden = true;
  overlay.append(marker, ghost);
  const handles = new Map();
  let draft = layout.current();
  let drag;
  let frame;
  let closed = false;
  const listeners = new AbortController();
  const options = {signal: listeners.signal};

  function button(label, action) {
    const control = document.createElement('button');
    control.type = 'button';
    control.textContent = label;
    bindSketchPenButton(control, action);
    actions.append(control);
    return control;
  }
  button('Speichern', () => {
    try { layout.set(draft); }
    catch {
      note.textContent = 'Das Layout konnte nicht gespeichert werden.';
      return;
    }
    close();
  });
  button('Abbrechen', close);
  const details = button('Details', () => {
    showPanel(panel.hidden);
    sync();
  });
  details.setAttribute('aria-controls', panel.id);
  const previous = button('←', () => tools.scrollBy({left: -tools.clientWidth * 0.75}));
  const next = button('→', () => tools.scrollBy({left: tools.clientWidth * 0.75}));
  previous.setAttribute('aria-label', 'Werkzeugleiste nach links scrollen');
  next.setAttribute('aria-label', 'Werkzeugleiste nach rechts scrollen');
  actions.prepend(note);

  function close() {
    if (closed) return;
    closed = true;
    listeners.abort();
    observer.disconnect();
    cancelAnimationFrame(frame);
    dialog.classList.remove('tablet-sketch-layout-editing');
    overlay.remove();
    for (const [node, state] of inert) node.inert = state;
    onClose();
  }

  function sync() {
    const origin = dialog.getBoundingClientRect();
    const toolBounds = tools.getBoundingClientRect();
    details.setAttribute('aria-expanded', String(!panel.hidden));
    previous.hidden = next.hidden = tools.scrollWidth <= tools.clientWidth;
    previous.disabled = tools.scrollLeft <= 1;
    next.disabled = tools.scrollLeft + tools.clientWidth >= tools.scrollWidth - 1;
    for (const [key, handle] of handles) {
      const control = controls.get(key);
      const rect = control.getBoundingClientRect();
      const clip = control.parentElement === tools && toolBounds.width;
      const left = clip ? Math.max(toolBounds.left, rect.left) : rect.left;
      const right = clip ? Math.min(toolBounds.right, rect.right) : rect.right;
      handle.hidden = right <= left || !rect.height;
      Object.assign(handle.style, {
        left: `${left - origin.left}px`, top: `${rect.top - origin.top}px`,
        width: `${right - left}px`, height: `${rect.height}px`,
      });
    }
  }
  function scheduleSync() {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(sync);
  }

  function dropAt(x, y) {
    for (const [key, handle] of handles) {
      if (key === drag.key || handle.hidden || controls.get(key).closest('.tablet-sketch-floating-tools')) continue;
      const rect = handle.getBoundingClientRect();
      if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) continue;
      const zone = ['tools', 'actions', 'files'].find(zone => draft[zone].includes(key));
      const after = x >= rect.left + rect.width / 2;
      const index = draft[zone].filter(item => item !== drag.key).indexOf(key) + Number(after);
      return {zone, index, left: after ? rect.right : rect.left, top: rect.top, width: 4, height: rect.height};
    }
    const origin = dialog.getBoundingClientRect();
    const maxX = dialog.clientWidth - drag.rect.width;
    const maxY = dialog.clientHeight - drag.rect.height;
    const left = clamp(round(clamp(x - origin.left - drag.dx, maxX)), maxX);
    const top = clamp(round(clamp(y - origin.top - drag.dy, maxY)), maxY);
    const screenLeft = origin.left + left;
    const screenTop = origin.top + top;
    for (const [key, handle] of handles) {
      if (key === drag.key || handle.hidden) continue;
      const rect = handle.getBoundingClientRect();
      if (screenLeft < rect.right && screenLeft + drag.rect.width > rect.left
          && screenTop < rect.bottom && screenTop + drag.rect.height > rect.top) return null;
    }
    return {
      grid: [maxX > 0 ? left / maxX : 0, maxY > 0 ? top / maxY : 0],
      left: screenLeft, top: screenTop, width: drag.rect.width, height: drag.rect.height,
    };
  }

  function move(event) {
    if (drag?.id !== event.pointerId) return;
    if (!drag.moved && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) <= 4) return;
    if (!drag.moved) {
      drag.moved = true;
      const control = controls.get(drag.key);
      const copy = control.cloneNode(true);
      const style = getComputedStyle(control);
      for (const node of [copy, ...copy.querySelectorAll('[id], [name], [for]')]) {
        for (const attr of ['id', 'name', 'for']) node.removeAttribute(attr);
      }
      Object.assign(copy.style, {
        position: 'static', width: '100%', height: '100%', opacity: 1,
        color: style.color, background: style.background, border: style.border,
        borderRadius: style.borderRadius, padding: style.padding, display: style.display,
      });
      ghost.replaceChildren(copy);
      ghost.style.width = `${drag.rect.width}px`;
      ghost.style.height = `${drag.rect.height}px`;
      ghost.hidden = false;
    }
    const drop = dropAt(event.clientX, event.clientY);
    const origin = dialog.getBoundingClientRect();
    ghost.style.left = `${clamp(event.clientX - origin.left - drag.dx, dialog.clientWidth - drag.rect.width)}px`;
    ghost.style.top = `${clamp(event.clientY - origin.top - drag.dy, dialog.clientHeight - drag.rect.height)}px`;
    const message = drop ? instruction : occupied;
    if (note.textContent !== message) note.textContent = message;
    marker.hidden = !drop;
    if (!drop) return;
    Object.assign(marker.style, {
      left: `${drop.left - origin.left}px`, top: `${drop.top - origin.top}px`,
      width: `${drop.width}px`, height: `${drop.height}px`,
    });
  }

  function end(event) {
    if (drag?.id !== event.pointerId) return;
    const dropping = event.type === 'pointerup' && drag.moved;
    const drop = dropping ? dropAt(event.clientX, event.clientY) : null;
    drag = null;
    marker.hidden = true;
    ghost.hidden = true;
    ghost.replaceChildren();
    note.textContent = dropping && !drop ? occupied : instruction;
    if (!drop) return;
    const key = event.currentTarget.dataset.sketchLayoutHandle;
    draft = drop.zone ? moveSketchToolbarItem(draft, key, drop.zone, drop.index)
      : {...draft, grid: {...draft.grid, [key]: drop.grid}};
    preview(draft);
    sync();
  }

  for (const [key, control] of controls) {
    const handle = document.createElement('button');
    handle.type = 'button';
    handle.className = 'tablet-sketch-layout-handle';
    handle.dataset.sketchLayoutHandle = key;
    handle.setAttribute('aria-label', `${sketchToolbarCaptions[key]} verschieben`);
    handle.addEventListener('pointerdown', event => {
      if (event.button !== 0 || drag) return;
      const rect = control.getBoundingClientRect();
      drag = {key, id: event.pointerId, x: event.clientX, y: event.clientY,
        dx: event.clientX - rect.left, dy: event.clientY - rect.top, rect};
      if (event.isTrusted) handle.setPointerCapture(event.pointerId);
    }, options);
    handle.addEventListener('pointermove', move, options);
    handle.addEventListener('pointerup', end, options);
    handle.addEventListener('pointercancel', end, options);
    handle.addEventListener('lostpointercapture', end, options);
    overlay.append(handle);
    handles.set(key, handle);
  }
  overlay.append(actions);
  dialog.addEventListener('cancel', event => { event.preventDefault(); close(); }, options);
  dialog.addEventListener('scroll', scheduleSync, {capture: true, ...options});
  const observer = new ResizeObserver(scheduleSync);
  observer.observe(dialog);
  for (const control of controls.values()) observer.observe(control);
  for (const node of inert.keys()) node.inert = true;
  dialog.classList.add('tablet-sketch-layout-editing');
  dialog.append(overlay);
  sync();
  actions.querySelector('button').focus({preventScroll: true});
  return {close, get current() { return draft; }};
}
