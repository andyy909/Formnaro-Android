import {createTabletCadViewport} from '../src/tablet-cad-viewport.js';
import {createTabletCadWorkspace} from '../src/tablet-cad-workspace.js';

// These checks need the actual DOM and WebGL, unavailable in the Node-only suite.
export function checkHiddenEdges() {
  const results = [];
  function check(name, passed) {
    results.push({name, error: passed ? undefined : 'Unexpected hidden-edge state'});
  }
  const host = document.createElement('div');
  document.body.append(host);
  const viewport = createTabletCadViewport(host, {onSelect() {}, onViewChange() {}, gestureSettings: {}});
  check('CAD viewport starts without hidden edges', viewport.getHiddenEdges() === false);
  viewport.setHiddenEdges(true);
  const enabled = viewport.getHiddenEdges();
  viewport.setHiddenEdges(false);
  check('CAD viewport toggles hidden edges in both directions', enabled && !viewport.getHiddenEdges());
  viewport.setHiddenEdges(true);
  viewport.dispose();
  viewport.dispose();
  check('CAD viewport disposal clears hidden edges and canvas', !viewport.getHiddenEdges() && !host.querySelector('canvas'));
  host.remove();

  const key = 'formnaro-tablet-cad-hidden-edges';
  localStorage.removeItem(key);
  const create = () => {
    createTabletCadWorkspace({bridge: {}, gestureSettings: {}});
    return document.getElementById('tablet-cad-project-hidden-edges');
  };
  const button = create();
  check('CAD workspace has an initially inactive hidden edges button',
    button.textContent === 'Verdeckte Kanten' && button.getAttribute('aria-pressed') === 'false');
  button.click();
  button.closest('dialog').remove();
  const restored = create();
  check('New CAD workspace restores hidden edges', localStorage.getItem(key) === 'true' &&
    restored.getAttribute('aria-pressed') === 'true');
  localStorage.removeItem(key);
  return results;
}
