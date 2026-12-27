const SECTION_ORDER = ['general', 'layout', 'sketch-layout', 'ai', 'hints'];

function orderedSections(sections) {
  const list = Array.isArray(sections) ? sections : [];
  const seen = new Set();
  const usable = list.filter(section => {
    const id = section?.id;
    if (typeof id !== 'string' || !id || seen.has(id)) return false;
    seen.add(id);
    return true;
  });
  const known = SECTION_ORDER.map(id => usable.find(section => section.id === id)).filter(Boolean);
  const rest = usable.filter(section => !SECTION_ORDER.includes(section.id));
  return [...known, ...rest];
}

function errorText(error) {
  const raw = typeof error === 'string' ? error : error?.message;
  const message = typeof raw === 'string' ? raw.trim() : '';
  return message ? `Abschnitt konnte nicht geladen werden: ${message}` : 'Abschnitt konnte nicht geladen werden.';
}

export function createTabletSettings({document, sections = [], onOpen} = {}) {
  const entries = orderedSections(sections).map(section => ({
    id: section.id,
    title: typeof section.title === 'string' && section.title.trim() ? section.title.trim() : section.id,
    mount: section.mount,
    tab: null,
    panel: null,
  }));
  const tabs = new Map();
  const mounted = new Map();
  let dialog = null;
  let tablist = null;
  let panelHost = null;
  let activeId = null;
  let openState = false;
  let opener = null;

  function build() {
    if (dialog) return;
    if (!document?.createElement) throw Error('Einstellungen: Dokument fehlt.');
    dialog = document.createElement('dialog');
    dialog.id = 'tablet-settings';
    dialog.className = 'tablet-settings';
    dialog.setAttribute('aria-labelledby', 'tablet-settings-title');

    const head = document.createElement('header');
    head.className = 'tablet-settings-head';
    const title = document.createElement('h2');
    title.id = 'tablet-settings-title';
    title.textContent = 'Einstellungen';
    const closeButton = document.createElement('button');
    closeButton.setAttribute('type', 'button');
    closeButton.className = 'tablet-settings-close';
    closeButton.setAttribute('aria-label', 'Einstellungen schließen');
    closeButton.textContent = '×';
    closeButton.addEventListener('click', () => close());
    head.append(title, closeButton);

    const body = document.createElement('div');
    body.className = 'tablet-settings-body';
    tablist = document.createElement('div');
    tablist.id = 'tablet-settings-tabs';
    tablist.className = 'tablet-settings-tabs';
    tablist.setAttribute('role', 'tablist');
    tablist.setAttribute('aria-label', 'Einstellungsbereiche');
    panelHost = document.createElement('div');
    panelHost.className = 'tablet-settings-panels';

    for (const entry of entries) {
      const tab = document.createElement('button');
      tab.id = `tablet-settings-tab-${entry.id}`;
      tab.className = 'tablet-settings-tab';
      tab.setAttribute('type', 'button');
      tab.setAttribute('role', 'tab');
      tab.setAttribute('aria-controls', `tablet-settings-panel-${entry.id}`);
      tab.setAttribute('aria-selected', 'false');
      tab.setAttribute('tabindex', '-1');
      tab.textContent = entry.title;
      tab.addEventListener('click', () => {
        show(entry.id);
        tab.focus?.();
      });

      const panel = document.createElement('div');
      panel.id = `tablet-settings-panel-${entry.id}`;
      panel.className = 'tablet-settings-panel';
      panel.setAttribute('role', 'tabpanel');
      panel.setAttribute('aria-labelledby', tab.id);
      panel.hidden = true;

      entry.tab = tab;
      entry.panel = panel;
      tabs.set(entry.id, tab);
      tablist.append(tab);
      panelHost.append(panel);
    }

    tablist.addEventListener('keydown', event => {
      const keys = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'];
      if (!keys.includes(event.key) || !entries.length) return;
      event.preventDefault();
      const current = Math.max(0, entries.findIndex(entry => entry.id === activeId));
      let next = current;
      if (event.key === 'Home') next = 0;
      else if (event.key === 'End') next = entries.length - 1;
      else if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = (current + 1) % entries.length;
      else next = (current - 1 + entries.length) % entries.length;
      const id = entries[next].id;
      show(id);
      tabs.get(id)?.focus?.();
    });

    dialog.addEventListener('cancel', event => {
      event.preventDefault();
      close();
    });
    dialog.addEventListener('close', () => {
      // Browsers fire close asynchronously, so it may belong to an earlier
      // session while the dialog was already reopened.
      if (!openState || dialog.open) return;
      openState = false;
      cleanup();
    });

    body.append(tablist, panelHost);
    dialog.append(head, body);
    (document.body ?? document).append(dialog);
  }

  function showError(entry, error) {
    if (!entry.panel) return;
    const message = document.createElement('p');
    message.className = 'tablet-settings-error';
    message.setAttribute('role', 'alert');
    message.textContent = errorText(error);
    entry.panel.append(message);
  }

  function ensureMounted(entry) {
    if (!entry.panel || mounted.has(entry.id)) return;
    entry.panel.textContent = '';
    try {
      const dispose = entry.mount?.(entry.panel);
      mounted.set(entry.id, typeof dispose === 'function' ? dispose : null);
    } catch (error) {
      mounted.set(entry.id, null);
      showError(entry, error);
    }
  }

  function disposeEntry(entry) {
    if (!mounted.has(entry.id)) return;
    const dispose = mounted.get(entry.id);
    mounted.delete(entry.id);
    if (typeof dispose === 'function') {
      try {
        dispose();
      } catch {
        // Other sections still have to be released.
      }
    }
    if (entry.panel) entry.panel.textContent = '';
  }

  function cleanup() {
    for (const entry of entries) disposeEntry(entry);
    const target = opener;
    opener = null;
    target?.focus?.({preventScroll: true});
  }

  function show(sectionId) {
    if (!entries.length) return null;
    build();
    const entry = entries.find(candidate => candidate.id === sectionId) ?? entries[0];
    activeId = entry.id;
    for (const candidate of entries) {
      const selected = candidate.id === entry.id;
      candidate.tab?.setAttribute('aria-selected', String(selected));
      candidate.tab?.setAttribute('tabindex', selected ? '0' : '-1');
      if (candidate.panel) candidate.panel.hidden = !selected;
    }
    ensureMounted(entry);
    if (typeof onOpen === 'function') {
      try {
        onOpen(entry.id);
      } catch (error) {
        showError(entry, error);
      }
    }
    return entry.id;
  }

  function open(sectionId) {
    build();
    const wasOpen = openState;
    if (!openState) {
      opener = document.activeElement ?? null;
      openState = true;
      if (typeof dialog.showModal === 'function') dialog.showModal();
      else dialog.setAttribute('open', '');
    }
    const id = show(sectionId);
    if (!wasOpen && id) tabs.get(id)?.focus?.();
    return openState;
  }

  function close() {
    if (!dialog || !openState) return;
    openState = false;
    if (typeof dialog.close === 'function') dialog.close();
    else dialog.removeAttribute('open');
    cleanup();
  }

  return {
    open,
    close,
    isOpen: () => openState,
  };
}
