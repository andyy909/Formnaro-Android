import './tablet-agent-chat.css';

export function createTabletAgentChat({bridge, openConnection, openWorkshop}) {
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
    <div class="tablet-agent-body">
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
    </div>`;
  const find = selector => root.querySelector(selector);
  const title = find('h2'), head = find('.tablet-agent-grip'), view = find('[data-view]');
  const log = find('[role=log]'), target = find('[data-target]'), status = find('[data-status]');
  const form = find('form'), prompt = find('textarea'), send = find('[type=submit]'), cancel = find('[data-cancel]');
  const labels = {user: 'Du', assistant: 'Formnaro-Agent', tool: 'Werkzeug', notice: 'Formnaro', error: 'Fehler'};
  let expanded = false, position, drag, opener, host, state, timer, operation, version = 0;
  let loadedLog = '', retry, errorMessage = '', commandError = '', reading = false;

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
    if (!root.hidden && !document.hidden && !operation && !reading) timer = setTimeout(refresh, delay);
  }
  async function request(input) {
    const result = await bridge.pcTransferAgent(input);
    if (!result.ok) throw Error(result.error);
    return result.chat;
  }
  async function refresh() {
    if (root.hidden || document.hidden || operation || reading) return;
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

  function close() {
    if (root.hidden) return false;
    root.hidden = true;
    version++;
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
      const focusable = [...root.querySelectorAll('button:not([hidden],:disabled),textarea')];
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
  document.addEventListener('visibilitychange', () => schedule(0));

  function open(button, dialog) {
    if (!root.hidden) close();
    opener = button;
    host = dialog;
    opener?.setAttribute('aria-expanded', 'true');
    opener?.setAttribute('aria-controls', root.id);
    (dialog ?? document.body).append(root);
    host?.addEventListener('close', close, {once: true});
    root.hidden = false;
    state = undefined;
    errorMessage = commandError = '';
    renderLog([]);
    controls();
    place();
    title.focus({preventScroll: true});
    schedule(0);
  }
  return {
    open,
    closeIn(dialog) {
      return (dialog ?? null) === (host ?? null) && close();
    },
  };
}
