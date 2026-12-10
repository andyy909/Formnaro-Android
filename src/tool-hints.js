const HINT_ID = 'tool-hint';
const CLOSE_DELAY_MS = 2500;
const CLICK_GUARD_MS = 400;
const EDGE_MARGIN_PX = 8;
const TOOL_GAP_PX = 8;
const IGNORED_TAGS = new Set(['select', 'input', 'textarea']);

export function installToolHints({
  root = document,
  hintFor,
  holdMs = 520,
  moveTolerance = 8,
  enabled = () => true,
} = {}) {
  if (!root || typeof hintFor !== 'function') throw new TypeError('installToolHints braucht root und hintFor.');
  const ownerDocument = root.nodeType === 9 ? root : root.ownerDocument ?? root;
  const view = ownerDocument.defaultView ?? globalThis;
  const fallbackHost = ownerDocument.body ?? ownerDocument.documentElement ?? root;

  let gesture = null;
  let hintElement = null;
  let describedElement = null;
  let previousDescribedBy = null;
  let closeTimer = null;
  let visiblePointerId = null;
  let armedPointerId = null;
  let contextMenuBlocked = false;
  let clickGuard = null;
  let clickGuardTimer = null;
  let disposed = false;

  const setTimer = (callback, delay) => view.setTimeout(callback, delay);
  const clearTimer = (id) => view.clearTimeout(id);

  function isIgnored(element) {
    for (let node = element; node && node.nodeType === 1; node = node.parentNode) {
      if (IGNORED_TAGS.has(String(node.tagName ?? '').toLowerCase())) return true;
      const editable = node.getAttribute?.('contenteditable');
      if (editable !== null && editable !== undefined && String(editable).toLowerCase() !== 'false') return true;
    }
    return false;
  }

  function hintText(element) {
    try {
      const text = hintFor(element);
      return typeof text === 'string' && text.trim() ? text.trim() : null;
    } catch {
      return null;
    }
  }

  function findHint(target, x, y) {
    const start = target?.nodeType === 1 ? target : target?.parentNode;
    if (!start || isIgnored(start)) return null;

    let pointed = [];
    try {
      pointed = typeof ownerDocument.elementsFromPoint === 'function' ? ownerDocument.elementsFromPoint(x, y) : [];
    } catch {
      pointed = [];
    }
    for (const candidate of pointed ?? []) {
      if (!candidate || candidate.nodeType !== 1 || candidate === hintElement) continue;
      if (isIgnored(candidate)) continue;
      const text = hintText(candidate);
      if (text) return { element: candidate, text };
    }

    for (let node = start; node && node.nodeType === 1; node = node.parentNode) {
      const text = hintText(node);
      if (text) return { element: node, text };
    }
    return null;
  }

  function acceptsPointer(event) {
    const type = event.pointerType;
    if (type === 'touch' || type === 'pen') return true;
    if (type === 'mouse' || type === '' || type === undefined || type === null) {
      return event.button === undefined || event.button === null || event.button === 0;
    }
    return false;
  }

  function topDialog() {
    if (typeof ownerDocument.querySelectorAll !== 'function') return null;
    const dialogs = ownerDocument.querySelectorAll('dialog[open]');
    return dialogs.length ? dialogs[dialogs.length - 1] : null;
  }

  function placeHint(element, tool) {
    const toolRect = tool.getBoundingClientRect?.() ?? {};
    const hintRect = element.getBoundingClientRect?.() ?? {};
    const width = hintRect.width || element.offsetWidth || 0;
    const height = hintRect.height || element.offsetHeight || 0;
    const windowWidth = view.innerWidth ?? ownerDocument.documentElement?.clientWidth ?? 0;
    const windowHeight = view.innerHeight ?? ownerDocument.documentElement?.clientHeight ?? 0;
    const toolLeft = Number.isFinite(toolRect.left) ? toolRect.left : 0;
    const toolTop = Number.isFinite(toolRect.top) ? toolRect.top : 0;
    const toolRight = Number.isFinite(toolRect.right) ? toolRect.right : toolLeft;
    const toolBottom = Number.isFinite(toolRect.bottom) ? toolRect.bottom : toolTop;

    let left = toolRight + TOOL_GAP_PX;
    let top = toolBottom + TOOL_GAP_PX;
    if (windowWidth > 0) {
      if (left + width > windowWidth - EDGE_MARGIN_PX) left = toolLeft - width - TOOL_GAP_PX;
      left = Math.max(EDGE_MARGIN_PX, Math.min(left, windowWidth - width - EDGE_MARGIN_PX));
    } else {
      left = Math.max(EDGE_MARGIN_PX, left);
    }
    if (windowHeight > 0) {
      if (top + height > windowHeight - EDGE_MARGIN_PX) top = toolTop - height - TOOL_GAP_PX;
      top = Math.max(EDGE_MARGIN_PX, Math.min(top, windowHeight - height - EDGE_MARGIN_PX));
    } else {
      top = Math.max(EDGE_MARGIN_PX, top);
    }

    element.style.position = 'fixed';
    element.style.left = `${Math.round(left)}px`;
    element.style.top = `${Math.round(top)}px`;
  }

  function releaseClickGuard() {
    if (clickGuard) {
      ownerDocument.removeEventListener('click', clickGuard, true);
      clickGuard = null;
    }
    if (clickGuardTimer !== null) {
      clearTimer(clickGuardTimer);
      clickGuardTimer = null;
    }
  }

  function guardNextClick() {
    releaseClickGuard();
    const handler = (event) => {
      event.preventDefault?.();
      event.stopPropagation?.();
      event.stopImmediatePropagation?.();
      releaseClickGuard();
    };
    clickGuard = handler;
    ownerDocument.addEventListener('click', handler, true);
    clickGuardTimer = setTimer(releaseClickGuard, CLICK_GUARD_MS);
  }

  function preventContextMenu(event) {
    event.preventDefault?.();
  }

  function restoreDescription() {
    if (!describedElement) return;
    if (previousDescribedBy === null) describedElement.removeAttribute?.('aria-describedby');
    else describedElement.setAttribute?.('aria-describedby', previousDescribedBy);
    describedElement = null;
    previousDescribedBy = null;
  }

  function closeVisible() {
    if (closeTimer !== null) {
      clearTimer(closeTimer);
      closeTimer = null;
    }
    releaseClickGuard();
    if (contextMenuBlocked) {
      ownerDocument.removeEventListener('contextmenu', preventContextMenu, true);
      contextMenuBlocked = false;
    }
    restoreDescription();
    if (hintElement) {
      hintElement.remove?.();
      hintElement = null;
    }
    visiblePointerId = null;
  }

  function cancelGesture() {
    if (!gesture) return;
    if (gesture.timer !== null) clearTimer(gesture.timer);
    gesture = null;
  }

  function showHint(source) {
    if (gesture !== source || disposed) return;
    gesture.timer = null;
    if (!enabled()) {
      gesture = null;
      return;
    }

    const element = source.element;
    const text = source.text;
    closeVisible();

    const host = topDialog() ?? fallbackHost;
    const field = ownerDocument.createElement('div');
    field.id = HINT_ID;
    field.className = 'tool-hint';
    field.setAttribute('role', 'tooltip');
    field.textContent = text;
    host.append(field);

    hintElement = field;
    visiblePointerId = source.pointerId;
    armedPointerId = source.pointerId;
    placeHint(field, element);

    describedElement = element;
    previousDescribedBy = element.getAttribute?.('aria-describedby') ?? null;
    const tokens = previousDescribedBy ? previousDescribedBy.split(/\s+/).filter(Boolean) : [];
    if (!tokens.includes(HINT_ID)) tokens.push(HINT_ID);
    element.setAttribute?.('aria-describedby', tokens.join(' '));

    ownerDocument.addEventListener('contextmenu', preventContextMenu, true);
    contextMenuBlocked = true;
    source.shown = true;
  }

  function onPointerDown(event) {
    if (disposed || !enabled()) return;
    if (hintElement) closeVisible();
    if (event.isPrimary === false) {
      cancelGesture();
      return;
    }
    if (!acceptsPointer(event)) return;

    if (gesture) {
      const samePointer = gesture.pointerId === event.pointerId;
      cancelGesture();
      if (!samePointer) return;
    }

    const found = findHint(event.target, event.clientX ?? 0, event.clientY ?? 0);
    if (!found) return;
    const source = {
      pointerId: event.pointerId,
      startX: event.clientX ?? 0,
      startY: event.clientY ?? 0,
      element: found.element,
      text: found.text,
      timer: null,
      shown: false,
    };
    gesture = source;
    source.timer = setTimer(() => showHint(source), holdMs);
  }

  function onPointerMove(event) {
    if (!gesture || event.pointerId !== gesture.pointerId || gesture.shown) return;
    const dx = (event.clientX ?? gesture.startX) - gesture.startX;
    const dy = (event.clientY ?? gesture.startY) - gesture.startY;
    if (dx * dx + dy * dy > moveTolerance * moveTolerance) cancelGesture();
  }

  function onPointerUp(event) {
    if (armedPointerId === event.pointerId) {
      armedPointerId = null;
      if (gesture && gesture.pointerId === event.pointerId) cancelGesture();
      if (hintElement && visiblePointerId === event.pointerId && closeTimer === null) {
        closeTimer = setTimer(closeVisible, CLOSE_DELAY_MS);
      }
      guardNextClick();
      return;
    }
    if (!gesture || event.pointerId !== gesture.pointerId) return;
    cancelGesture();
  }

  function onPointerCancel(event) {
    if (armedPointerId === event.pointerId) armedPointerId = null;
    if (hintElement && visiblePointerId === event.pointerId) {
      closeVisible();
      return;
    }
    if (gesture && event.pointerId === gesture.pointerId) cancelGesture();
  }

  function onScroll() {
    if (gesture && !gesture.shown) cancelGesture();
  }

  function onKeyDown(event) {
    if (event.key === 'Escape' && hintElement) closeVisible();
  }

  function onResize() {
    if (hintElement) closeVisible();
  }

  function onVisibilityChange() {
    if (hintElement) closeVisible();
  }

  function close() {
    cancelGesture();
    closeVisible();
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    close();
    armedPointerId = null;
    root.removeEventListener('pointerdown', onPointerDown, true);
    root.removeEventListener('pointermove', onPointerMove, true);
    root.removeEventListener('pointerup', onPointerUp, true);
    root.removeEventListener('pointercancel', onPointerCancel, true);
    root.removeEventListener('scroll', onScroll, true);
    root.removeEventListener('keydown', onKeyDown, true);
    view.removeEventListener?.('resize', onResize);
    ownerDocument.removeEventListener('visibilitychange', onVisibilityChange);
  }

  root.addEventListener('pointerdown', onPointerDown, { capture: true, passive: true });
  root.addEventListener('pointermove', onPointerMove, { capture: true, passive: true });
  root.addEventListener('pointerup', onPointerUp, { capture: true, passive: true });
  root.addEventListener('pointercancel', onPointerCancel, { capture: true, passive: true });
  root.addEventListener('scroll', onScroll, { capture: true, passive: true });
  root.addEventListener('keydown', onKeyDown, true);
  view.addEventListener?.('resize', onResize);
  ownerDocument.addEventListener('visibilitychange', onVisibilityChange);

  return { close, dispose };
}
