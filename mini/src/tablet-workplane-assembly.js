import {workplaneMotionControls} from './tablet-workplane-motion.js';

const jointTypes = {fixed: 'Feste Verbindung', revolute: 'Drehgelenk', prismatic: 'Schiebegelenk'};
const identifier = value => typeof value === 'string' && value.trim().length > 0 && value.length <= 200;
const name = value => typeof value === 'string' && value.trim() && value.length <= 200;

export function validateWorkplaneAssemblyNode(node) {
  const {cadSourceId, cadFolderPath, cadSourceTree} = node;
  if (cadSourceId !== undefined && (!node.cadWorkplaneSource || !identifier(cadSourceId))
    || cadFolderPath !== undefined && (!cadSourceId || !Array.isArray(cadFolderPath) || cadFolderPath.length > 13
      || cadFolderPath.some(folder => !folder || !identifier(folder.id) || !name(folder.name))
      || new Set(cadFolderPath.map(folder => folder.id)).size !== cadFolderPath.length)) {
    throw Error('Ungültige Baugruppenzuordnung.');
  }
  if (cadSourceTree !== undefined) {
    let count = 0;
    function validTree(entries, depth = 1) {
      return depth <= 12 && Array.isArray(entries) && entries.every(entry =>
        ++count <= 5000 && entry && name(entry.name)
        && (entry.children === undefined || validTree(entry.children, depth + 1)));
    }
    if (!cadSourceId || !validTree(cadSourceTree)) throw Error('Ungültiger CAD-Quellenbaum.');
  }
}

export function validateWorkplaneJoints(joints) {
  if (!Array.isArray(joints) || joints.length > 1000
    || joints.some(joint => !joint || !identifier(joint.id) || !name(joint.name)
      || !Object.hasOwn(jointTypes, joint.kind) || !identifier(joint.parentId) || !identifier(joint.childId)
      || joint.parentId === joint.childId || !name(joint.parentName) || !name(joint.childName))
    || new Set(joints.map(joint => joint.id)).size !== joints.length) {
    throw Error('Ungültige Gelenkliste.');
  }
}

export function workplaneSources(nodes) {
  return nodes.map(node => ({
    name: node.name,
    ...(node.children?.length ? {children:workplaneSources(node.children)} : {}),
  }));
}

export function workplaneAssemblyTransfer(scene, bodies) {
  const folders = new Map(scene.folders.map(folder => [folder.id, folder]));
  const parts = new Map(scene.nodes.map(node => [node.id, node.name]));
  const ids = new Set(bodies.map(body => body.id));
  const folderPaths = new Map(bodies.map(body => {
    const path = [];
    let folder = folders.get(body.folderId);
    while (folder && path.length < 13) {
      path.unshift({id: folder.id, name: folder.name});
      folder = folders.get(folder.parentId);
    }
    return [body.id, path];
  }));
  const joints = scene.joints
    .filter(joint => ids.has(joint.parentId) || ids.has(joint.childId))
    .map(({id, name, kind, parentId, childId}) => ({
      id, name, kind, parentId, childId, parentName: parts.get(parentId), childName: parts.get(childId),
    }));
  return {folderPaths, joints};
}

export function workplaneTree(nodes) {
  const root = {children: new Map(), nodes: []};
  for (const node of nodes) {
    let branch = root;
    const path = [];
    const folders = node.folder !== undefined
      ? (node.folder ? [{id: 'local:' + node.folder, name: node.folder}] : [])
      : (node.cadFolderPath ?? []);
    for (const {id, name} of folders) {
      path.push(id);
      if (!branch.children.has(id)) branch.children.set(id, {key: JSON.stringify(path), name, children: new Map(), nodes: []});
      branch = branch.children.get(id);
    }
    branch.nodes.push(node);
  }
  return root;
}

export function renderWorkplaneSources(host, sources, id, expandedSources) {
  if (!sources?.length) return;
  const doc = host.ownerDocument, wrapper = doc.createElement('details');
  wrapper.className = 'workplane-sources';
  const title = doc.createElement('summary');
  title.textContent = 'Quellen';
  wrapper.append(title);
  function appendEntries(target, entries) {
    const list = doc.createElement('ul');
    for (const source of entries) {
      const item = doc.createElement('li');
      item.textContent = source.name;
      if (source.children?.length) appendEntries(item, source.children);
      list.append(item);
    }
    target.append(list);
  }
  function syncContents() {
    if (wrapper.open && wrapper.children.length === 1) appendEntries(wrapper, sources);
  }
  wrapper.open = expandedSources.has(id);
  syncContents();
  wrapper.ontoggle = () => {
    if (wrapper.open) expandedSources.add(id);
    else expandedSources.delete(id);
    syncContents();
  };
  host.append(wrapper);
}

const jointNumber = new Intl.NumberFormat('de-DE', {maximumFractionDigits:2});
const jointUnit = joint => joint.kind === 'revolute' ? '°' : 'mm';

export function formatJointValue(joint) {
  return jointNumber.format(joint.value) + (jointUnit(joint) === '°' ? '°' : ' mm');
}

function renderMotionControls(doc, motions, {onPreview, onCancel, onMove, busy}) {
  const section = doc.createElement('section');
  section.className = 'workplane-motion-controls';
  const heading = doc.createElement('h3');
  heading.textContent = 'Antriebe und Bewegung';
  section.append(heading);
  const status = doc.createElement('p');
  status.className = 'subtle';
  status.setAttribute('role', 'status');
  for (const {setId, joint, driveName} of motions) {
    const block = doc.createElement('div');
    block.className = 'workplane-motion';
    block.dataset.jointId = joint.id;
    const title = doc.createElement('div');
    title.textContent = driveName || joint.name;
    const label = joint.name + ' (' + jointUnit(joint) + ')';
    const range = doc.createElement('input'), number = doc.createElement('input');
    range.type = 'range';
    number.type = 'number';
    for (const input of [range, number]) {
      input.min = joint.limits.min;
      input.max = joint.limits.max;
      input.step = 'any';
      input.value = joint.value;
      input.disabled = busy || joint.limits.min === joint.limits.max;
    }
    range.setAttribute('aria-label', label + ' einstellen');
    number.setAttribute('aria-label', label);
    range.oninput = () => {
      number.value = range.value;
      onPreview(setId, joint.id, range.valueAsNumber, status);
    };
    range.onchange = () => onMove(setId, joint.id, range.valueAsNumber);
    range.onpointercancel = () => {
      range.value = number.value = joint.value;
      status.textContent = '';
      onCancel();
    };
    number.onchange = () => onMove(setId, joint.id, number.valueAsNumber);
    block.append(title, range, number);
    if (joint.kind === 'revolute' && joint.limits.max - joint.limits.min >= 360) {
      const turns = doc.createElement('div');
      turns.className = 'workplane-motion-turns';
      for (const offset of [-360, 360]) {
        const button = doc.createElement('button');
        button.type = 'button';
        button.textContent = offset < 0 ? '−360°' : '+360°';
        button.setAttribute('aria-label', label + ' ' + button.textContent);
        const value = Math.min(joint.limits.max, Math.max(joint.limits.min, joint.value + offset));
        button.disabled = busy || value === joint.value;
        button.onclick = () => onMove(setId, joint.id, value);
        turns.append(button);
      }
      block.append(turns);
    }
    section.append(block);
  }
  section.append(status);
  return section;
}

export function renderWorkplaneJoints(host, project, actions) {
  const linked = new Map();
  for (const node of project.nodes) {
    if (node.cadSourceId && !linked.has(node.cadSourceId)) linked.set(node.cadSourceId, node);
  }
  const doc = host.ownerDocument;
  const list = doc.createElement('ul');
  list.className = 'workplane-joints';
  for (const joint of project.cadJoints ?? []) {
    const parent = linked.get(joint.parentId), child = linked.get(joint.childId);
    if (!parent && !child) continue;
    const row = doc.createElement('li');
    const button = doc.createElement('button');
    button.type = 'button';
    button.textContent = joint.name;
    button.onclick = () => actions.onSelect([parent?.id, child?.id].filter(Boolean));
    const detail = doc.createElement('p');
    detail.textContent = jointTypes[joint.kind] + ' · ' + (parent?.name ?? joint.parentName) + ' → ' + (child?.name ?? joint.childName);
    row.append(button, detail);
    list.append(row);
  }
  if (list.children.length) {
    const motions = workplaneMotionControls(project);
    if (motions.length) host.replaceChildren(renderMotionControls(doc, motions, actions), list);
    else {
      const hint = doc.createElement('p');
      hint.className = 'subtle';
      hint.textContent = 'Für die Bewegung alle verbundenen Teile gemeinsam aus dem CAD-Projekt übernehmen.';
      host.replaceChildren(...((project.cadJoints ?? []).some(joint => joint.kind !== 'fixed') ? [hint] : []), list);
    }
  } else {
    const empty = doc.createElement('p');
    empty.className = 'subtle';
    empty.textContent = 'Keine Gelenke in der Hauptansicht.';
    host.replaceChildren(empty);
  }
}
