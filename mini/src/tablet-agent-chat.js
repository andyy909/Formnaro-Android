import './tablet-agent-chat.css';

export function createTabletAgentChat({
  bridge,
  allowPcAgent = true,
  openConnection,
  openWorkshop,
  openAiSettings,
  getLocalSettings,
  mountLocalAi,
}) {
  const root = document.createElement('section');
  root.id = 'tablet-agent-chat';
  root.setAttribute('aria-labelledby', 'tablet-agent-title');
  root.hidden = true;
  root.innerHTML = `
    <div class="tablet-agent-heading">
      <div class="tablet-agent-grip" title="Fenster an dieser Leiste verschieben">
        <h2 id="tablet-agent-title" tabindex="-1">KI-Chat</h2>
      </div>
      <button type="button" data-view aria-pressed="false">Vollbild</button>
      <button type="button" data-close aria-label="KI-Chat schließen">×</button>
    </div>
    <div class="tablet-agent-modes" role="group" aria-label="KI-Modus">
      <button type="button" data-mode="pc" aria-pressed="true">Formnaro am PC</button>
      <button type="button" data-mode="tablet" aria-pressed="false">Auf diesem Tablet</button>
    </div>
    <div class="tablet-agent-body" data-panel="pc">
      <div class="tablet-agent-connection">
        <span data-target>Formnaro am PC</span>
        <button type="button" data-connect>PC-Verbindung</button>
        <button type="button" data-workshop title="Lokale JSON-Werkzeuge">Werkstatt</button>
      </div>
      <div class="tablet-agent-log" role="log" aria-label="Gemeinsamer Chatverlauf" aria-live="off"></div>
      <form class="tablet-agent-compose">
        <p data-status role="status"></p>
        <textarea aria-label="Nachricht an den Formnaro-Agenten" rows="3" maxlength="10000"
          placeholder="Nachricht an den Agenten am PC …"></textarea>
        <div class="tablet-agent-actions">
          <button type="button" data-cancel hidden>Abbrechen</button>
          <button type="submit" class="primary" disabled>Senden</button>
        </div>
      </form>
    </div>
    <div class="tablet-agent-body tablet-agent-local" data-panel="tablet" hidden>
      <div class="tablet-agent-local-setup" data-local-setup hidden>
        <p data-local-setup-text role="status"></p>
        <button type="button" class="primary" data-ai-settings>KI-Einstellungen</button>
      </div>
      <div class="tablet-agent-local-host" data-local-host></div>
    </div>`;
  const find = selector => root.querySelector(selector);
  const title = find('h2'), head = find('.tablet-agent-grip'), view = find('[data-view]');
  const pcModeButton = find('[data-mode="pc"]'), tabletModeButton = find('[data-mode="tablet"]');
  const pcPanel = find('[data-panel="pc"]'), localPanel = find('[data-panel="tablet"]');
  const localSetup = find('[data-local-setup]'), localSetupText = find('[data-local-setup-text]');
  const localHost = find('[data-local-host]'), aiSettingsButton = find('[data-ai-settings]');
  const log = pcPanel.querySelector('[role=log]'), target = pcPanel.querySelector('[data-target]'), status = pcPanel.querySelector('[data-status]');
  const form = pcPanel.querySelector('form'), prompt = pcPanel.querySelector('textarea'), send = pcPanel.querySelector('[type=submit]'), cancel = pcPanel.querySelector('[data-cancel]');
  const labels = {user: 'Du', assistant: 'Formnaro-Agent', tool: 'Werkzeug', notice: 'Formnaro', error: 'Fehler'};
  let expanded = false, position, drag, opener, host, state, timer, operation, version = 0;
  let loadedLog = '', retry, errorMessage = '', commandError = '', reading = false;
  pcModeButton.hidden = !allowPcAgent;
  let mode = allowPcAgent ? 'pc' : 'tablet', localVersion = 0, localAi = null, localAiLoading = null;

  function place() {
    if (root.hidden) return;
    const viewport = window.visualViewport;
    const width = viewport?.width ?? innerWidth, height = viewport?.height ?? innerHeight;
    const left = viewport?.offsetLeft ?? 0, top = viewport?.offsetTop ?? 0;
    root.style.setProperty('--agent-width', width + 'px');
    root.style.setProperty('--agent-height', height + 'px');
    root.style.setProperty('--agent-screen-left', left + 'px');
    root.style.setProperty('--agent-screen-top', top + 'px');
    if (expanded) return;
    const box = root.getBoundingClientRect();
    const x = Math.max(8, Math.min(position?.x ?? width - box.width - 16, width - box.width - 8));
    const y = Math.max(8, Math.min(position?.y ?? height - box.height - 44, height - box.height - 8));
    root.style.setProperty('--agent-x', left + x + 'px');
    root.style.setProperty('--agent-y', top + y + 'px');
  }

  head.onpointerdown = event => {
    if (expanded || !event.isPrimary || event.button !== 0) return;
    const {left, top} = root.getBoundingClientRect();
    drag = {id: event.pointerId, x: event.clientX, y: event.clientY, left, top};
    head.setPointerCapture(event.pointerId);
  };
  head.onpointermove = event => {
    if (drag?.id !== event.pointerId) return;
    position = {
      x: drag.left + event.clientX - drag.x - (window.visualViewport?.offsetLeft ?? 0),
      y: drag.top + event.clientY - drag.y - (window.visualViewport?.offsetTop ?? 0),
    };
    place();
    const {left, top} = root.getBoundingClientRect();
    position.x = left - (window.visualViewport?.offsetLeft ?? 0);
    position.y = top - (window.visualViewport?.offsetTop ?? 0);
  };
  head.onlostpointercapture = () => { drag = undefined; };
  view.onclick = () => {
    expanded = !expanded;
    root.classList.toggle('is-expanded', expanded);
    view.setAttribute('aria-pressed', String(expanded));
    view.textContent = expanded ? 'Fenster' : 'Vollbild';
    place();
  };

  function controls() {
    send.disabled = !state?.ready || state.busy || !!operation || !prompt.value.trim();
    cancel.hidden = !state?.canCancel;
    cancel.disabled = !!operation;
    target.textContent = state
      ? [state.project, state.provider, state.model].filter(Boolean).join(' · ')
      : 'Formnaro am PC';
    status.textContent = errorMessage || commandError || (!state
      ? 'PC verbinden und dort den gemeinsamen Agenten freigeben.'
      : !state.ready ? state.status || 'Am PC Anmeldung und lokale KI-Schnittstelle prüfen.'
        : state.busy ? 'Agent arbeitet am PC …' : '');
  }

  function renderLog(entries) {
    const content = JSON.stringify(entries);
    if (content === loadedLog) return;
    const follow = log.scrollHeight - log.clientHeight - log.scrollTop < 40;
    loadedLog = content;
    log.replaceChildren(...entries.map(({kind, text}) => {
      const row = document.createElement('article');
      row.className = kind === 'user' ? 'tablet-agent-user' : kind === 'error' ? 'tablet-agent-error' : '';
      const label = document.createElement('strong'), body = document.createElement('p');
      label.textContent = labels[kind] ?? 'Formnaro';
      body.textContent = text;
      row.append(label, body);
      return row;
    }));
    if (follow) log.scrollTop = log.scrollHeight;
  }

  function schedule(delay = 1200) {
    clearTimeout(timer);
    if (!root.hidden && !document.hidden && mode === 'pc' && !operation && !reading) timer = setTimeout(refresh, delay);
  }
  async function request(input) {
    const result = await bridge.pcTransferAgent(input);
    if (!result.ok) throw Error(result.error);
    return result.chat;
  }
  async function refresh() {
    if (root.hidden || document.hidden || mode !== 'pc' || operation || reading) return;
    const ticket = version;
    reading = true;
    try {
      if (!state) await bridge.pcTransferConnection();
      const next = await request();
      if (ticket !== version) return;
      state = next;
      errorMessage = '';
      renderLog(next.entries);
    } catch (error) {
      if (ticket !== version) return;
      state = undefined;
      errorMessage = error.message;
      renderLog([]);
    } finally {
      reading = false;
      controls();
      schedule(ticket === version ? (state ? 1200 : 3000) : 0);
    }
  }
  async function command(input) {
    clearTimeout(timer);
    version++;
    operation = input.action;
    commandError = '';
    controls();
    try {
      const result = await request(input);
      if (result.accepted) {
        if (prompt.value.trim() === input.prompt) prompt.value = '';
        retry = undefined;
        if (state) state.busy = true;
      }
    } catch (error) {
      commandError = error.message;
    } finally {
      operation = undefined;
      controls();
      schedule(0);
    }
  }

  prompt.oninput = () => {
    commandError = '';
    controls();
  };
  prompt.onkeydown = event => {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.isComposing) {
      event.preventDefault();
      form.requestSubmit();
    }
  };
  form.onsubmit = event => {
    event.preventDefault();
    if (send.disabled || operation) return;
    const text = prompt.value.trim();
    if (retry?.prompt !== text) retry = {action: 'send', requestId: crypto.randomUUID(), prompt: text};
    void command(retry);
  };
  cancel.onclick = () => {
    if (!operation && state?.canCancel) void command({action: 'cancel', requestId: state.requestId});
  };

  async function readLocalAuth() {
    let settings = null;
    if (typeof getLocalSettings === 'function') {
      settings = await getLocalSettings();
    }
    if (settings && typeof settings === 'object') {
      const anyAuth = Array.isArray(settings.providers)
        ? settings.providers.some(provider => provider?.hasKey === true)
        : settings.hasKey === true;
      const selectedHasKey = settings.hasKey === true;
      let pending = false;
      if (!anyAuth && typeof bridge?.aiStatus === 'function') {
        const raw = await bridge.aiStatus();
        if (raw?.ok === false) throw Error(raw.error || 'KI-Status nicht verfügbar.');
        pending = raw?.chatgpt?.pending === true;
      }
      return {anyAuth, selectedHasKey, pending};
    }
    if (typeof bridge?.aiStatus === 'function') {
      const raw = await bridge.aiStatus();
      if (raw?.ok === false) throw Error(raw.error || 'KI-Status nicht verfügbar.');
      const chatgptConnected = raw?.chatgpt?.connected === true;
      const providerKey = Object.values(raw?.providers ?? {}).some(entry => entry?.hasKey === true);
      const anyAuth = chatgptConnected || providerKey;
      return {anyAuth, selectedHasKey: anyAuth, pending: raw?.chatgpt?.pending === true};
    }
    return {anyAuth: false, selectedHasKey: false, pending: false};
  }

  async function refreshLocal({refreshModels = false} = {}) {
    if (root.hidden || mode !== 'tablet') return;
    const ticket = ++localVersion;
    try {
      const auth = await readLocalAuth();
      if (ticket !== localVersion || mode !== 'tablet' || root.hidden) return;
      if (!auth.anyAuth) {
        localSetup.classList.add('is-empty');
        localSetupText.textContent = auth.pending
          ? 'Anmeldung bei ChatGPT läuft noch. Prüfe den Stand in den KI-Einstellungen.'
          : 'Auf diesem Tablet ist noch kein KI-Zugang angemeldet.';
        localSetup.hidden = false;
        localHost.hidden = true;
        return;
      }
      localSetup.classList.remove('is-empty');
      localSetupText.textContent = auth.selectedHasKey
        ? ''
        : 'Für den gewählten Anbieter ist noch kein Zugang eingerichtet.';
      localSetup.hidden = auth.selectedHasKey;
      localHost.hidden = false;
      const wasMounted = !!localAi;
      if (!localAi && typeof mountLocalAi === 'function') {
        localAiLoading ??= Promise.resolve(mountLocalAi(localHost)).then(value => {
          localAi = value;
          return value;
        }).finally(() => {
          localAiLoading = null;
        });
        await localAiLoading;
        if (ticket !== localVersion || mode !== 'tablet' || root.hidden) return;
      }
      const chatRoot = localHost.querySelector('#ai-chat');
      const chatBody = localHost.querySelector('#ai-chat-body');
      if (chatRoot) chatRoot.classList.remove('collapsed');
      if (chatBody) chatBody.hidden = false;
      localHost.querySelector('#ai-chat-toggle')?.setAttribute('aria-expanded', 'true');
      if (wasMounted && refreshModels && typeof localAi?.ui?.chat?.refreshModels === 'function') {
        await localAi.ui.chat.refreshModels();
      }
    } catch (error) {
      if (ticket !== localVersion || mode !== 'tablet' || root.hidden) return;
      localSetup.classList.toggle('is-empty', !localAi);
      localSetupText.textContent = error?.message || 'KI auf diesem Tablet konnte nicht geladen werden.';
      localSetup.hidden = false;
      localHost.hidden = !localAi;
    }
  }

  function applyMode() {
    pcModeButton.setAttribute('aria-pressed', String(mode === 'pc'));
    tabletModeButton.setAttribute('aria-pressed', String(mode === 'tablet'));
    pcPanel.hidden = mode !== 'pc';
    localPanel.hidden = mode !== 'tablet';
  }

  function setMode(nextMode) {
    if (nextMode !== 'tablet' && (nextMode !== 'pc' || !allowPcAgent)) return;
    if (mode === nextMode) return;
    mode = nextMode;
    applyMode();
    if (root.hidden) return;
    if (mode === 'tablet') {
      clearTimeout(timer);
      version++;
      void refreshLocal({refreshModels: true});
    } else {
      localVersion++;
      controls();
      schedule(0);
    }
  }

  pcModeButton.onclick = () => setMode('pc');
  tabletModeButton.onclick = () => setMode('tablet');
  aiSettingsButton.onclick = async () => {
    if (typeof openAiSettings !== 'function') return;
    try {
      await openAiSettings();
    } catch (error) {
      localSetupText.textContent = error?.message || 'KI-Einstellungen konnten nicht geöffnet werden.';
      localSetup.hidden = false;
    }
  };
  localHost.addEventListener('change', event => {
    if (event.target?.id === 'ai-chat-provider' && mode === 'tablet' && !root.hidden) {
      setTimeout(() => { void refreshLocal({refreshModels: false}); }, 0);
    }
  });

  function close() {
    if (root.hidden) return false;
    root.hidden = true;
    version++;
    localVersion++;
    clearTimeout(timer);
    host?.removeEventListener('close', close);
    opener?.setAttribute('aria-expanded', 'false');
    if (opener?.isConnected && (!host || host.open)) opener.focus({preventScroll: true});
    return true;
  }
  find('[data-close]').onclick = close;
  find('[data-connect]').onclick = async () => {
    close();
    try { await openConnection(); }
    catch (error) {
      open(opener, host);
      commandError = error.message;
      controls();
    }
  };
  find('[data-workshop]').onclick = async () => {
    try { await openWorkshop(); }
    catch (error) {
      commandError = error.message;
      controls();
    }
  };
  root.addEventListener('keydown', event => {
    event.stopPropagation();
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
    }
    if (event.key === 'Tab' && expanded) {
      const focusable = [...root.querySelectorAll('button:not(:disabled),textarea:not(:disabled),select:not(:disabled),input:not([type=hidden]):not(:disabled)')]
        .filter(element => !element.closest('[hidden]'));
      const end = event.shiftKey ? focusable.at(-1) : focusable[0];
      if (event.target === title || event.target === (event.shiftKey ? focusable[0] : focusable.at(-1))) {
        event.preventDefault();
        end?.focus();
      }
    }
  });
  window.addEventListener('resize', place);
  window.visualViewport?.addEventListener('resize', place);
  window.visualViewport?.addEventListener('scroll', place);
  document.addEventListener('visibilitychange', () => {
    if (root.hidden || document.hidden) return;
    if (mode === 'tablet') void refreshLocal({refreshModels: true});
    else schedule(0);
  });

  function open(button, dialog) {
    if (!root.hidden) close();
    opener = button;
    host = dialog;
    opener?.setAttribute('aria-expanded', 'true');
    opener?.setAttribute('aria-controls', root.id);
    (dialog ?? document.body).append(root);
    host?.addEventListener('close', close, {once: true});
    root.hidden = false;
    applyMode();
    state = undefined;
    errorMessage = commandError = '';
    renderLog([]);
    controls();
    place();
    title.focus({preventScroll: true});
    if (mode === 'tablet') void refreshLocal({refreshModels: true});
    else schedule(0);
  }
  return {
    open,
    chatHost: localHost,
    refreshLocal,
    closeIn(dialog) {
      return (dialog ?? null) === (host ?? null) && close();
    },
  };
}
