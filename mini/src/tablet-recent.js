const MAX_ITEMS = 3;
const MAX_IMAGE_WIDTH = 320;
const MAX_IMAGE_HEIGHT = 240;
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const WARN = 'Formnaro: Zuletzt geöffnet: ';

function timeValue(openedAt) {
  if (typeof openedAt === 'number' && Number.isFinite(openedAt)) return openedAt;
  if (typeof openedAt === 'string' && openedAt.trim()) {
    const parsed = Date.parse(openedAt);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

function recentAge(openedAt, now = Date.now()) {
  const value = timeValue(openedAt);
  if (!value) return '';
  const elapsed = Math.max(0, now - value);
  if (elapsed < MINUTE) return 'gerade eben';
  if (elapsed < HOUR) return `vor ${Math.floor(elapsed / MINUTE)} Min.`;
  if (elapsed < DAY) return `vor ${Math.floor(elapsed / HOUR)} Std.`;
  const days = Math.floor(elapsed / DAY);
  if (days === 1) return 'vor 1 Tag';
  if (days < 7) return `vor ${days} Tagen`;
  return new Intl.DateTimeFormat('de-DE').format(new Date(value));
}

function itemName(item) {
  const name = item?.name;
  return typeof name === 'string' ? name : String(name ?? '');
}

export function createTabletRecent({document: doc, bridge, openItem, toast} = {}) {
  if (!doc) throw new Error('tablet-recent: document fehlt');

  let welcome = null;
  let container = null;
  let list = null;
  let opening = false;

  function el(tag, className, content) {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (content != null) node.textContent = content;
    return node;
  }

  function clearNotice() {
    if (!container) return;
    for (const child of [...container.children]) {
      if (child.classList?.contains('tablet-recent-notice')) child.remove();
    }
  }

  function showNotice(message, actionLabel, action) {
    if (!container) return;
    clearNotice();
    const notice = el('div', 'tablet-recent-notice');
    notice.setAttribute('role', 'status');
    const text = el('span', 'tablet-recent-notice-text', message);
    const button = el('button', 'tablet-recent-notice-action', actionLabel);
    button.type = 'button';
    button.addEventListener('click', event => {
      event?.stopPropagation?.();
      action();
    });
    notice.append(text, button);
    container.append(notice);
  }

  async function removeItem(item) {
    try {
      await bridge?.recentRemove?.(item?.id);
    } catch (error) {
      console.warn(`${WARN}Eintrag konnte nicht entfernt werden.`, error);
      toast?.('Eintrag konnte nicht entfernt werden.');
    }
    await refresh();
  }

  function showMissing(item) {
    const name = itemName(item) || 'Diese Datei';
    showNotice(`„${name}“ ist nicht mehr vorhanden.`, 'Aus Liste entfernen', () => removeItem(item));
  }

  async function openCard(item) {
    if (opening) return;
    opening = true;
    try {
      const result = await openItem?.(item);
      if (result && result.ok === false && result.missing) showMissing(item);
      else if (result && result.ok === false) toast?.(result.error || 'Datei konnte nicht geöffnet werden.');
    } catch (error) {
      console.warn(`${WARN}Öffnen fehlgeschlagen.`, error);
      toast?.('Datei konnte nicht geöffnet werden.');
    } finally {
      opening = false;
    }
  }

  function card(item) {
    const name = itemName(item);
    const li = el('li', 'tablet-recent-card');
    li.dataset.recentId = String(item?.id ?? '');

    const open = el('button', 'tablet-recent-open');
    open.type = 'button';
    open.setAttribute('aria-label', `Öffnen: ${name || 'Ohne Namen'}`);
    if (item?.image) {
      const image = el('img', 'tablet-recent-image');
      image.src = String(item.image);
      image.alt = '';
      image.setAttribute('draggable', 'false');
      open.append(image);
    } else {
      const placeholder = el('span', 'tablet-recent-placeholder');
      placeholder.setAttribute('aria-hidden', 'true');
      open.append(placeholder);
    }

    const label = el('span', 'tablet-recent-name');
    label.textContent = name || 'Ohne Namen';
    const age = el('span', 'tablet-recent-time', recentAge(item?.openedAt));
    open.append(label, age);
    open.addEventListener('click', () => openCard(item));

    const remove = el('button', 'tablet-recent-remove', 'Entfernen');
    remove.type = 'button';
    remove.setAttribute('aria-label', `Aus Liste entfernen: ${name || 'Ohne Namen'}`);
    remove.addEventListener('click', event => {
      event?.stopPropagation?.();
      removeItem(item);
    });

    li.append(open, remove);
    return li;
  }

  function render(items) {
    if (!container) return;
    clearNotice();
    list.replaceChildren();
    for (const item of items) list.append(card(item));
    container.hidden = items.length === 0;
  }

  async function refresh() {
    let items = [];
    try {
      const result = await bridge?.recentList?.();
      const raw = Array.isArray(result) ? result : result?.items;
      if (Array.isArray(raw)) items = raw.slice(0, MAX_ITEMS);
    } catch (error) {
      console.warn(`${WARN}Liste konnte nicht geladen werden.`, error);
    }
    render(items);
    return items;
  }

  function mount(host) {
    welcome = host || null;
    if (!welcome) return Promise.resolve([]);

    container?.remove?.();
    container = null;

    const demo = welcome.querySelector?.('#demo') || doc.getElementById?.('demo');
    demo?.remove?.();

    container = el('section', 'tablet-recent');
    container.id = 'tablet-recent';
    container.setAttribute('aria-label', 'Zuletzt geöffnet');
    container.hidden = true;
    list = el('ul', 'tablet-recent-list');
    container.append(list);

    const heading = welcome.querySelector?.('h2');
    if (heading?.after) heading.after(container);
    else welcome.append(container);

    return refresh();
  }

  function thumbnail(canvas) {
    const width = Math.max(0, Math.floor(Number(canvas?.width) || 0));
    const height = Math.max(0, Math.floor(Number(canvas?.height) || 0));
    if (!width || !height) return null;
    const scale = Math.min(1, MAX_IMAGE_WIDTH / width, MAX_IMAGE_HEIGHT / height);
    if (scale >= 1) return canvas.toDataURL('image/png');
    const targetWidth = Math.max(1, Math.round(width * scale));
    const targetHeight = Math.max(1, Math.round(height * scale));
    const copy = doc.createElement('canvas');
    copy.width = targetWidth;
    copy.height = targetHeight;
    const context = copy.getContext?.('2d');
    if (!context) return null;
    context.drawImage(canvas, 0, 0, targetWidth, targetHeight);
    return copy.toDataURL('image/png');
  }

  async function remember(recentId, canvas) {
    try {
      if (!recentId || !canvas) return false;
      const image = thumbnail(canvas);
      if (!image) return false;
      await bridge?.recentImage?.(recentId, image);
      return true;
    } catch (error) {
      console.warn(`${WARN}Vorschaubild konnte nicht gespeichert werden.`, error);
      return false;
    }
  }

  return {mount, refresh, remember};
}
