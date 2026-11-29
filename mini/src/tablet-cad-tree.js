import {tabletCadPrimitives} from './tablet-cad-primitives.js';

const NUMBER = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 2 });
const emptyFolders = [];
const MAX_TEXT = 120;
const MAX_ROWS = 500;
const MAX_LEVEL = 8;
const SOURCE_KEYS = ['name', 'label', 'type', 'kind'];

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const fmt = (v) => NUMBER.format(v);

function text(value) {
  if (typeof value !== 'string' && !isNum(value)) return '';
  const cleaned = String(value).replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').trim();
  return cleaned.length > MAX_TEXT ? `${cleaned.slice(0, MAX_TEXT - 1)}…` : cleaned;
}

function sourceText(source) {
  if (source && typeof source === 'object') {
    for (const key of SOURCE_KEYS) {
      const value = text(source[key]);
      if (value) return value;
    }
    return '';
  }
  return text(source);
}

function isSelectable(node, sourceChild) {
  if (sourceChild || node.kind === 'folder' || node.solid === false || node.selectable === false) return false;
  // The PC live view supplies selectable explicitly and has no CAD kind.
  return node.kind === 'cad' || (node.kind == null && node.selectable === true);
}

function primitiveDetails(node, type) {
  const primitive = Object.hasOwn(tabletCadPrimitives, type) ? tabletCadPrimitives[type] : null;
  const recipe = node?.recipe;
  if (!primitive || !recipe) return [];
  const rows = [];
  if (Array.isArray(recipe.size)) {
    for (const { axis, caption } of primitive.dimensions) {
      const value = recipe.size[axis];
      if (isNum(value) && value > 0) rows.push([caption, `${fmt(value)} mm`]);
    }
  }
  const parameter = primitive.parameter;
  const value = parameter ? recipe.params?.[parameter.key] : undefined;
  if (isNum(value) && value > 0) rows.push([parameter.caption, `${fmt(value)} mm`]);
  return rows;
}

function el(tag, className, content, attrs) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (content) e.textContent = content;
  if (attrs) for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  return e;
}

export function createTabletCadTree(host, { onSelect, actionsFor, multiSelect, label = 'Formen' } = {}) {
  const root = el('section', 'tablet-cad-tree', '', { 'aria-label': label });
  const list = el('ul', 'tablet-cad-tree-list', '', { role: 'tree', 'aria-label': label });
  if (multiSelect) list.setAttribute('aria-multiselectable', 'true');
  const info = el('div', 'tablet-cad-tree-details', '', { 'aria-live': 'polite' });
  root.append(list, info);
  host.append(root);

  let rows = [];
  let lastNodes, lastFolders, lastSelectedId, lastSelectedIds, lastDetails;
  let disposed = false;

  function focusRow(i) {
    if (!rows.length) return;
    const t = rows[Math.max(0, Math.min(rows.length - 1, i))];
    rows.forEach((r) => { r.row.tabIndex = -1; });
    t.row.tabIndex = 0;
    t.row.focus();
  }

  function activate(entry, event) {
    if (entry.selectable && typeof onSelect === 'function') onSelect(entry.id, event);
  }

  function onKey(e) {
    if (e.target !== e.currentTarget) return;
    const i = rows.findIndex((r) => r.row === e.currentTarget);
    if (i < 0) return;
    const move = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: rows.length - 1 }[e.key];
    if (move !== undefined) { e.preventDefault(); e.stopPropagation(); focusRow(move); return; }
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); activate(rows[i], e); }
  }

  function buildRow(node, level, selectedIds, sourceChild = false) {
    const folder = node.kind === 'folder';
    const selectable = isSelectable(node, sourceChild);
    const id = node.id;
    const selected = selectable && selectedIds.has(id);
    const name = text(node.name) || 'Ohne Namen';
    const li = el('li', '', '', { role: 'none' });
    const row = el('div', 'tablet-cad-tree-row', '', {
      role: 'treeitem', 'aria-level': String(level), tabindex: '-1',
    });
    if (folder) row.dataset.cadFolderId = id;
    else row.dataset.cadId = id;
    if (selectable) row.setAttribute('aria-selected', selected ? 'true' : 'false');
    else row.setAttribute('aria-readonly', 'true');
    row.classList.toggle('is-selected', selected);
    row.classList.toggle('is-source', !selectable);
    row.classList.toggle('is-muted', !!node.hidden);
    row.style.setProperty('--tree-level', String(level - 1));

    row.append(el('span', 'tablet-cad-tree-name', name));
    const meta = [];
    if (sourceChild) meta.push(sourceText(node.source) || 'Quelle');
    else if (node.kind === 'mesh' || node.kind === 'referenceMesh') meta.push('Netz');
    else if (!selectable && !folder && (node.kind != null || node.source != null))
      meta.push(sourceText(node.source) || 'Quelle');
    const visibilityNote = text(node.visibilityNote);
    if (visibilityNote) meta.push(visibilityNote);
    else if (node.hidden) meta.push('Ausgeblendet');
    if (node.locked) meta.push('Gesperrt');
    if (meta.length) row.append(el('span', 'tablet-cad-tree-meta', meta.join(' · ')));
    const actions = !sourceChild && actionsFor?.(node);
    if (actions) {
      row.classList.add('has-actions');
      actions.addEventListener('click', event => event.stopPropagation());
      row.append(actions);
    }

    const entry = { id, node, row, selectable };
    rows.push(entry);
    row.addEventListener('click', event => activate(entry, event));
    row.addEventListener('keydown', onKey);
    li.append(row);

    const kids = node.children;
    if (Array.isArray(kids) && kids.length && level < MAX_LEVEL && rows.length < MAX_ROWS) {
      const sub = el('ul', 'tablet-cad-tree-children', '', { role: 'group' });
      for (const child of kids) {
        if (rows.length >= MAX_ROWS) break;
        if (child && typeof child === 'object')
          sub.append(buildRow(child, level + 1, selectedIds, sourceChild || !folder));
      }
      if (sub.children.length) {
        row.setAttribute('aria-expanded', 'true');
        li.append(sub);
      }
    }
    return li;
  }

  function renderDetails(node, details) {
    info.replaceChildren();
    if (!node || !details || details.id !== node.id) return;
    const dl = el('dl', 'tablet-cad-tree-props');
    const add = (k, v) => { dl.append(el('dt', '', k), el('dd', '', v)); };
    const nodeType = typeof node.recipe === 'string' ? node.recipe : node.recipe?.type;
    const type = text(details.recipeType) || text(nodeType);
    const size = details.worldBounds && details.worldBounds.size;
    if (Array.isArray(size) && size.length >= 3 && size.slice(0, 3).every(isNum)) {
      ['X', 'Y', 'Z'].forEach((axis, i) => add(axis, `${fmt(size[i])} mm`));
    }
    if (isNum(details.volume)) add('Volumen', `${fmt(details.volume)} mm³`);
    if (isNum(details.solids) && details.solids > 1) add('Körper', fmt(details.solids));
    if (type) {
      const name = Object.hasOwn(tabletCadPrimitives, type) ? tabletCadPrimitives[type].name : type;
      add('Rezepttyp', name);
      for (const [caption, value] of primitiveDetails(node, type)) add(caption, value);
    }
    if (!dl.children.length) return;
    info.append(dl);
  }

  function renderRows(nodes, folders, selectedIds) {
    const focused = document.activeElement;
    const active = root.contains(focused) ? rows.find((r) => r.row.contains(focused)) : null;
    const focusedAction = active ? focused.dataset.treeAction : null;
    const refocus = active ? active.id : null;

    const previousSelection = rows.find(entry => entry.row.getAttribute('aria-selected') === 'true')?.id;
    const scrollTop = list.scrollTop;
    rows = [];
    list.replaceChildren();
    const organized = new Map();
    for (const folder of Array.isArray(folders) ? folders : []) {
      if (folder && typeof folder === 'object') organized.set(folder.id, {...folder, kind:'folder', children:[]});
    }
    const top = [];
    for (const folder of organized.values()) {
      (organized.get(folder.parentId)?.children ?? top).push(folder);
    }
    for (const node of Array.isArray(nodes) ? nodes : []) {
      if (node && typeof node === 'object') (organized.get(node.folderId)?.children ?? top).push(node);
    }
    for (const node of top) {
      if (rows.length >= MAX_ROWS) break;
      list.append(buildRow(node, 1, selectedIds));
    }

    if (!rows.length) {
      list.append(el('li', 'tablet-cad-tree-empty', 'Keine Formen', { role: 'none' }));
    } else {
      const start = rows.find((r) => r.row.classList.contains('is-selected')) || rows[0];
      start.row.tabIndex = 0;
      const back = refocus !== null && rows.find((r) => r.id === refocus);
      if (back) {
        back.row.tabIndex = 0;
        if (back !== start) start.row.tabIndex = -1;
        const action = focusedAction && [...back.row.querySelectorAll('button')].find(button =>
          button.dataset.treeAction === focusedAction && !button.disabled);
        (action || back.row).focus({ preventScroll: true });
      }
    }

    const sel = rows.find(r => r.selectable && selectedIds.has(r.id));
    list.scrollTop = scrollTop;
    if (sel && sel.id !== previousSelection && !active) {
      const item = sel.row.getBoundingClientRect(), container = list.getBoundingClientRect();
      if (item.top < container.top) list.scrollTop += item.top - container.top;
      else if (item.bottom > container.bottom) list.scrollTop += item.bottom - container.bottom;
    }
  }

  function render({ nodes, folders = emptyFolders, selectedId, selectedIds, details }) {
    if (disposed) return;
    const rowsChanged = nodes !== lastNodes || folders !== lastFolders ||
      selectedId !== lastSelectedId || selectedIds !== lastSelectedIds;
    if (rowsChanged) renderRows(nodes, folders, new Set(selectedIds ?? [selectedId]));
    if (rowsChanged || details !== lastDetails) {
      const selected = rows.find(row => row.selectable && row.id === selectedId);
      renderDetails(selected?.node, details);
    }
    lastNodes = nodes;
    lastFolders = folders;
    lastSelectedId = selectedId;
    lastSelectedIds = selectedIds;
    lastDetails = details;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    rows = [];
    root.remove();
  }

  return { render, dispose };
}
