import { createSketchConstraintClient } from './sketch-constraints-client.js';
import { upgradeSketchConstraints, sketchPointFields, sketchConstraintValues } from './sketch-constraints-data.js';
import { resolveSketchProfile } from './sketch-profile.js';
import { sketchExpression } from './sketch-expression.js';
import {
  DIMENSION_TYPES,
  constraintAnchor,
  constraintsForElements,
  selectedConstraintRefs,
} from './sketch-direct-constraints.js';
import { isCadCurve, curveBeziers } from './cad-curves.js';

const types = {
  coincident: 'Koinzident',
  horizontal: 'Horizontal',
  vertical: 'Vertikal',
  parallel: 'Parallel',
  perpendicular: 'Rechtwinklig',
  equalLength: 'Gleiche Länge',
  equalRadius: 'Gleicher Radius',
  concentric: 'Konzentrisch',
  symmetric: 'Symmetrisch',
  tangent: 'Tangente',
  fixed: 'Fixiert',
  length: 'Länge',
  distance: 'Abstand',
  angle: 'Winkel',
  radius: 'Radius',
};
export function installSketchConstraintsUI({
  s,
  properties,
  fields,
  changed,
  message,
  isCurrent,
  revision,
  board,
  svg,
  redraw,
  clearPointSelection,
}) {
  const $ = (id) => document.getElementById(id),
    client = createSketchConstraintClient(),
    root = document.createElement('fieldset');
  root.id = 'sketch-constraints';
  root.innerHTML =
    '<legend>Dauerhafte Skizzenbedingungen</legend><button id="sketch-constraints-enable">Bedingungen einschalten</button><div id="sketch-constraints-controls" hidden><p class="small-note">Beim Loslassen oder Setzen lösen. Formeln bleiben verbindlich. Bei Widerspruch bleibt der letzte gültige Entwurf. Maximal 128 Elemente und 256 Bedingungen.</p><label>Beziehung<select id="sketch-constraint-type"></select></label><label>Erster Bezug<select id="sketch-constraint-a"></select></label><label>Zweiter Bezug<select id="sketch-constraint-b"></select></label><label>Symmetrieachse<select id="sketch-constraint-axis"></select></label><label>Maß / Formel<input id="sketch-constraint-value" value="10" maxlength="200"></label><label>Tangente<select id="sketch-constraint-mode"><option value="external">Außen</option><option value="internal">Innen (Kreis / Kreis)</option></select></label><button id="sketch-constraint-add">Bedingung setzen</button><button id="sketch-constraints-solve">Jetzt lösen</button><p id="sketch-constraints-status" role="status"></p><ul id="sketch-constraints-list"></ul></div>';
  properties.after(root);
  for (const [value, label] of Object.entries(types)) {
    $('sketch-constraint-type').add(new Option(label, value));
  }
  const editor = document.createElement('div');
  editor.className = 'sketch-constraint-direct-editor';
  editor.hidden = true;
  editor.innerHTML =
    '<label>Maß / Formel <input id="sketch-direct-value" maxlength="200"></label><button id="sketch-direct-save">Übernehmen</button><button id="sketch-direct-cancel">Abbrechen</button>';
  board.after(editor);
  let editId = null,
    highlighted = [],
    conflictElements = [],
    selectionSignature = '';
  $('sketch-direct-cancel').onclick = () => {
    editor.hidden = true;
    editId = null;
  };
  $('sketch-direct-save').onclick = async () => {
    if (busy) {
      message('Bedingungen werden noch gelöst. Bitte warten.', true);
      return;
    }
    const constraint = s.sketch.constraints?.find((c) => c.id === editId);
    if (!constraint) return;
    constraint.value = $('sketch-direct-value').value;
    editor.hidden = true;
    editId = null;
    changed({ record: false });
    await solve({ affected: constraint.refs.map((r) => r.element) });
  };
  $('sketch-direct-value').onkeydown = (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      $('sketch-direct-save').click();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      $('sketch-direct-cancel').click();
    }
  };
  let lastValid = structuredClone(s.sketch),
    epoch = 0,
    busy = false;
  const priorDispose = s.dispose;
  s.dispose = () => {
    epoch++;
    client.cancel();
    priorDispose();
  };
  function dirty() {
    epoch++;
    client.cancel();
    busy = false;
  }
  function openDimension(c) {
    if (busy) {
      message('Bedingungen werden noch gelöst. Bitte warten.', true);
      return;
    }
    editId = c.id;
    editor.hidden = false;
    $('sketch-direct-value').value = String(c.value);
    $('sketch-direct-value').focus();
    $('sketch-direct-value').select();
  }
  async function solve({ before, affected, draft, historyGroup, validate } = {}) {
    const source = draft ?? s.sketch;
    if (source.version < 3) return true;
    const candidate = structuredClone(source),
      baseline = lastValid,
      stamp = ++epoch;
    client.cancel();
    busy = true;
    // Newly drawn closed loops receive the same explicit joins as v2 upgrades.
    try {
      const { scalar } = sketchConstraintValues(candidate),
        map = new Map(candidate.elements.map((e) => [e.id, e]));
      for (const loop of candidate.loops)
        for (let i = 0; i < loop.elements.length; i++) {
          const a = map.get(loop.elements[i]),
            b = map.get(loop.elements[(i + 1) % loop.elements.length]);
          if (
            a?.end &&
            b?.start &&
            Math.hypot(...a.end.map((v, k) => scalar(v) - scalar(b.start[k]))) < 1e-8 &&
            !candidate.constraints.some(
              (c) =>
                c.type === 'coincident' &&
                c.refs.some((r) => r.element === a.id && r.point === 'end') &&
                c.refs.some((r) => r.element === b.id && r.point === 'start'),
            )
          )
            candidate.constraints.push({
              id: 'join-' + crypto.randomUUID(),
              type: 'coincident',
              refs: [
                { element: a.id, point: 'end' },
                { element: b.id, point: 'start' },
              ],
            });
        }
    } catch {}
    if (!affected && JSON.stringify(candidate.variables) === JSON.stringify(baseline.variables))
      affected = candidate.elements
        .filter((e) => JSON.stringify(e) !== JSON.stringify(baseline.elements?.find((b) => b.id === e.id)))
        .map((e) => e.id);
    // A new relation can connect unchanged elements; include its references.
    const added = candidate.constraints.filter(
      (c) => JSON.stringify(c) !== JSON.stringify(baseline.constraints?.find((b) => b.id === c.id)),
    );
    affected = [
      ...new Set([
        ...(affected ?? candidate.elements.map((e) => e.id)),
        ...added.flatMap((c) => c.refs.map((r) => r.element)),
      ]),
    ];
    const previewButton = $('sketch-preview');
    const applyButton = $('sketch-apply');
    const previewDisabled = previewButton.disabled;
    const applyDisabled = applyButton.disabled;
    function restoreFailure() {
      if (draft) {
        previewButton.disabled = previewDisabled;
        applyButton.disabled = applyDisabled;
        return;
      }
      s.sketch = structuredClone(baseline);
      lastValid = structuredClone(baseline);
      fields();
      changed({ record: false });
    }
    previewButton.disabled = true;
    applyButton.disabled = true;
    $('sketch-constraints-status').textContent = 'Bedingungen werden gelöst …';
    try {
      const result = await client.solve(candidate, { affected });
      if (!isCurrent() || stamp !== epoch || revision() !== s.revision) return false;
      busy = false;
      if (!result.ok) {
        conflictElements = [
          ...new Set(
            candidate.constraints
              .filter((c) => result.conflicts?.includes(c.id))
              .flatMap((c) => c.refs.map((r) => r.element)),
          ),
        ];
        restoreFailure();
        const text =
          result.message +
          (result.conflicts?.length
            ? ' Betroffen: ' +
              result.conflicts
                .map((id) => {
                  const c = candidate.constraints.find((c) => c.id === id);
                  return c ? types[c.type] + ' (' + c.refs.map(labelRef).join(' ↔ ') + ')' : id;
                })
                .join(', ')
            : '');
        $('sketch-constraints-status').textContent = text;
        message(text, true);
        return false;
      }
      conflictElements = [];
      validate?.(result.sketch);
      s.sketch = result.sketch;
      lastValid = structuredClone(s.sketch);
      fields();
      changed({ solved: true, historyGroup });
      $('sketch-constraints-status').textContent =
        result.degreesOfFreedom +
        ' freie Koordinaten in der betroffenen Gruppe · ' +
        result.constraints.length +
        ' Bedingungen · ' +
        result.iterations +
        ' Schritte';
      return true;
    } catch (error) {
      if (!isCurrent() || stamp !== epoch || error.name === 'AbortError') return false;
      busy = false;
      restoreFailure();
      $('sketch-constraints-status').textContent = error.message;
      message(error.message, true);
      return false;
    }
  }
  function addLineDirection(elementId, type) {
    if (busy || !['horizontal', 'vertical'].includes(type) ||
        !s.sketch.elements?.some((element) => element.id === elementId && element.type === 'line')) return false;
    try {
      const draft = upgradeSketchConstraints(s.sketch);
      draft.constraints.push({ id: 'condition-' + crypto.randomUUID(), type, refs: [{ element: elementId }] });
      // The solver's result is the only state that is published or written to draft storage.
      return solve({ draft, affected: [elementId] });
    } catch (error) {
      message(error.message, true);
      return false;
    }
  }
  $('sketch-constraints-enable').onclick = () => {
    try {
      s.sketch = upgradeSketchConstraints(s.sketch);
      lastValid = structuredClone(s.sketch);
      fields();
      changed({ solved: true });
    } catch (error) {
      message(error.message, true);
    }
  };
  const ref = (id) => JSON.parse($(id).value);
  $('sketch-constraint-add').onclick = async () => {
    const before = structuredClone(lastValid);
    try {
      const type = $('sketch-constraint-type').value,
        a = ref('sketch-constraint-a'),
        b = ref('sketch-constraint-b'),
        refs = [a];
      if (!['horizontal', 'vertical', 'fixed', 'length', 'angle', 'radius'].includes(type)) refs.push(b);
      if (type === 'symmetric') refs.push(ref('sketch-constraint-axis'));
      const c = { id: 'condition-' + crypto.randomUUID(), type, refs };
      if (['length', 'distance', 'angle', 'radius'].includes(type)) c.value = $('sketch-constraint-value').value;
      if (type === 'tangent') c.mode = $('sketch-constraint-mode').value;
      if (type === 'fixed') {
        const e = resolveSketchProfile(s.sketch, sketchExpression, { geometryOnly: true }).elements.find(
          (e) => e.id === a.element,
        );
        c.value = a.point
          ? [...e[a.point]]
          : Object.fromEntries([
              ...sketchPointFields(e).map((field) => [field, [...e[field]]]),
              ...(e.type === 'circle' ? [['diameter', e.radius * 2]] : []),
            ]);
      }
      s.sketch.constraints.push(c);
      changed({ record: false });
      await solve({ before, affected: refs.map((r) => r.element) });
    } catch (error) {
      s.sketch = before;
      fields();
      changed({ record: false });
      message(error.message, true);
    }
  };
  $('sketch-constraints-solve').onclick = () => void solve();
  function labelRef(r) {
    const index = (s.sketch.elements ?? []).findIndex((e) => e.id === r.element),
      e = s.sketch.elements?.[index];
    return (
      ({ line: 'Linie', arc: 'Bogen', circle: 'Kreis', bezier: 'Bézier', bspline: 'B-Spline' }[e?.type] ?? 'Element') +
      ' ' +
      (index + 1) +
      (r.point
        ? ' / ' +
          ({ start: 'Start', end: 'Ende', through: 'Bogenpunkt', center: 'Mitte' }[r.point] ??
            'Kontrollpunkt ' + r.point.slice(7))
        : '')
    );
  }
  function options(id, pointMode, filter = () => true) {
    const select = $(id),
      prior = select.value;
    select.replaceChildren();
    for (const e of s.sketch.elements ?? []) {
      if (!filter(e)) continue;
      const refs =
        pointMode === 'both'
          ? [{ element: e.id }, ...sketchPointFields(e).map((point) => ({ element: e.id, point }))]
          : pointMode
            ? sketchPointFields(e).map((point) => ({ element: e.id, point }))
            : [{ element: e.id }];
      for (const r of refs) select.add(new Option(labelRef(r), JSON.stringify(r)));
    }
    if ([...select.options].some((o) => o.value === prior)) select.value = prior;
  }
  function references() {
    const type = $('sketch-constraint-type').value,
      points = ['coincident', 'distance', 'symmetric'].includes(type),
      single = ['horizontal', 'vertical', 'fixed', 'length', 'angle', 'radius'].includes(type),
      line = ['horizontal', 'vertical', 'parallel', 'perpendicular', 'equalLength', 'length', 'angle'].includes(type),
      round = ['equalRadius', 'concentric', 'radius'].includes(type);
    options(
      'sketch-constraint-a',
      type === 'fixed' ? 'both' : points,
      (e) => (!line && !round) || (line && e.type === 'line') || (round && e.type !== 'line'),
    );
    options(
      'sketch-constraint-b',
      points,
      (e) => (!line && !round) || (line && e.type === 'line') || (round && e.type !== 'line'),
    );
    options('sketch-constraint-axis', false, (e) => e.type === 'line');
    $('sketch-constraint-b').parentElement.hidden = single;
    $('sketch-constraint-axis').parentElement.hidden = type !== 'symmetric';
    $('sketch-constraint-value').parentElement.hidden = !['length', 'distance', 'angle', 'radius'].includes(type);
    $('sketch-constraint-mode').parentElement.hidden = type !== 'tangent';
  }
  $('sketch-constraint-type').onchange = () => {
    references();
    redraw();
  };
  function refresh() {
    root.hidden = s.linked || ![2, 3, 4].includes(s.sketch.version);
    if (root.hidden) return;
    const active = s.sketch.version >= 3;
    $('sketch-constraints-enable').hidden = active;
    $('sketch-constraints-controls').hidden = !active;
    if (!active) return;
    references();
    const list = $('sketch-constraints-list');
    list.replaceChildren();
    for (const c of s.sketch.constraints) {
      const item = document.createElement('li'),
        label = document.createElement('button'),
        remove = document.createElement('button');
      item.dataset.constraintId = c.id;
      label.textContent =
        types[c.type] +
        ' · ' +
        c.refs.map(labelRef).join(' ↔ ') +
        (c.value !== undefined && typeof c.value !== 'object' ? ' = ' + c.value : '');
      label.onclick = () => {
        highlighted = c.refs.map((r) => r.element);
        redraw();
      };
      remove.textContent = 'Entfernen';
      remove.setAttribute('aria-label', types[c.type] + ' entfernen');
      remove.onclick = () => {
        s.sketch.constraints = s.sketch.constraints.filter((x) => x.id !== c.id);
        changed({ record: false });
        void solve();
      };
      item.append(label, remove);
      list.append(item);
    }
  }
  function render(geometry, handles, selected, extent) {
    if (s.linked || s.sketch.version < 3 || !geometry) return;
    const selectedRefs = selectedConstraintRefs(handles, selected),
      ids = [...new Set([...selectedRefs.map((r) => r.element), ...highlighted, ...conflictElements])],
      related = new Set(constraintsForElements(s.sketch.constraints, ids));
    for (const li of root.querySelectorAll('[data-constraint-id]'))
      li.classList.toggle('selected', related.has(li.dataset.constraintId));
    for (const e of geometry.elements) {
      let shape;
      if (e.type === 'line')
        shape = svg('line', {
          x1: e.start[0],
          y1: -e.start[1],
          x2: e.end[0],
          y2: -e.end[1],
          class: 'constraint-element-hit',
        });
      else if (e.type === 'circle')
        shape = svg('circle', { cx: e.center[0], cy: -e.center[1], r: e.radius, class: 'constraint-element-hit' });
      else if (e.type === 'arc')
        shape = svg('path', {
          d:
            'M ' +
            e.start[0] +
            ' ' +
            -e.start[1] +
            ' A ' +
            e.radius +
            ' ' +
            e.radius +
            ' 0 ' +
            (Math.abs(e.sweep) > Math.PI ? 1 : 0) +
            ' ' +
            (e.sweep > 0 ? 0 : 1) +
            ' ' +
            e.end[0] +
            ' ' +
            -e.end[1],
          class: 'constraint-element-hit',
        });
      else if (isCadCurve(e))
        shape = svg('path', {
          d:
            'M ' +
            e.start[0] +
            ' ' +
            -e.start[1] +
            curveBeziers(e)
              .map(
                (p) =>
                  ' C ' +
                  p
                    .slice(1)
                    .map((v) => v[0] + ' ' + -v[1])
                    .join(' '),
              )
              .join(''),
          class: 'constraint-element-hit',
        });
      if (shape) {
        shape.classList.toggle('selected', ids.includes(e.id));
        shape.classList.toggle('conflict', conflictElements.includes(e.id));
        board.insertBefore(shape, board.querySelector('[data-point-index]'));
        shape.onpointerdown = (event) => {
          if (board.dataset.tool !== 'select') return;
          event.preventDefault();
          event.stopPropagation();
          if (!event.ctrlKey && !event.shiftKey) clearPointSelection();
          highlighted =
            event.ctrlKey || event.shiftKey
              ? highlighted.includes(e.id)
                ? highlighted.filter((id) => id !== e.id)
                : [...highlighted, e.id]
              : [e.id];
          redraw();
        };
      }
    }
    for (const h of handles) {
      if (!h.references.some((r) => ids.includes(r.id))) continue;
      svg('circle', {
        cx: h.point[0],
        cy: -h.point[1],
        r: extent / 75,
        class: conflictElements.some((id) => h.references.some((r) => r.id === id))
          ? 'constraint-conflict'
          : 'constraint-highlight',
      });
    }
    for (const c of s.sketch.constraints.filter((c) => DIMENSION_TYPES.has(c.type))) {
      const anchor = constraintAnchor(c, geometry.elements);
      if (!anchor) continue;
      const text = svg('text', {
        x: anchor[0],
        y: -anchor[1] - extent / 35,
        class: 'constraint-dimension' + (related.has(c.id) ? ' selected' : ''),
        'data-constraint-id': c.id,
        'font-size': extent / 17,
        tabindex: 0,
        role: 'button',
        'aria-label': types[c.type] + ' ' + c.value + ' bearbeiten',
      });
      text.textContent =
        (c.type === 'radius' ? 'R ' : c.type === 'angle' ? '∠ ' : '') + c.value + (c.type === 'angle' ? '°' : '');
      text.onpointerdown = (e) => e.stopPropagation();
      text.ondblclick = (e) => {
        e.preventDefault();
        e.stopPropagation();
        openDimension(c);
      };
      text.onkeydown = (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          e.stopPropagation();
          openDimension(c);
        }
      };
    }
    const type = $('sketch-constraint-type').value,
      signature = JSON.stringify([type, selectedRefs, highlighted]);
    if (signature !== selectionSignature) {
      selectionSignature = signature;
      if (selectedRefs.length || highlighted.length) {
        const pointType = ['coincident', 'distance', 'symmetric'].includes(type),
          refs = pointType
            ? selectedRefs
            : [
                ...new Map(
                  [
                    ...highlighted.map((element) => ({ element })),
                    ...selectedRefs.map((r) => ({ element: r.element })),
                  ].map((r) => [r.element, r]),
                ).values(),
              ];
        for (const [index, id] of ['sketch-constraint-a', 'sketch-constraint-b'].entries()) {
          const option = [...$(id).options].find((o) => o.value === JSON.stringify(refs[index]));
          if (option) $(id).value = option.value;
        }
      }
    }
  }
  const modal = $('modal');
  const onChange = (event) => {
    if (
      s.sketch.version >= 3 &&
      event.target.matches('#sketch-profile-fields input,#sketch-variables input,#sketch-dimensions input')
    )
      void solve();
  };
  modal.addEventListener('change', onChange);
  const oldDispose = s.dispose;
  s.dispose = () => {
    modal.removeEventListener('change', onChange);
    oldDispose();
  };
  return {
    refresh,
    render,
    solve,
    addLineDirection,
    dirty,
    busy: () => busy,
    clearElementSelection: () => {
      highlighted = [];
    },
    restore: () => {
      dirty();
      lastValid = structuredClone(s.sketch);
    },
  };
}
