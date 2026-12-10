const CHATGPT = 'chatgpt';
const DEEPSEEK = 'https://api.deepseek.com';
const OPENAI = 'https://api.openai.com';

export const TABLET_AI_STATUS_POLL_MS = 2000;
export const TABLET_AI_NOTICE = 'Beim Senden gehen dein Auftrag, der Verlauf, der Modellkontext und angehängte Bilder an den gewählten Anbieter. Bei API-Schlüsseln können dort Kosten entstehen.';
export const TABLET_AI_PROVIDERS = Object.freeze([
  Object.freeze({id: CHATGPT, label: 'ChatGPT-Konto'}),
  Object.freeze({id: DEEPSEEK, label: 'DeepSeek'}),
  Object.freeze({id: OPENAI, label: 'OpenAI'}),
]);

const EFFORTS = Object.freeze([
  Object.freeze({value: 'low', label: 'low · Einfach'}),
  Object.freeze({value: 'high', label: 'high · Standard'}),
  Object.freeze({value: 'max', label: 'max · Gründlich'}),
]);

export function mountTabletAiSettings(root, {bridge, desktop, toast} = {}) {
  const doc = root.ownerDocument ?? globalThis.document;
  let disposed = false;
  let busy = false;
  let settings = null;
  let models = null;
  let status = null;
  let message = '';
  let messageError = false;
  let confirmRemove = false;
  let pollTimer = null;
  let polling = false;
  let statusGeneration = 0;

  function el(tag, className, text, attrs) {
    const element = doc.createElement(tag);
    if (className) element.className = className;
    if (text) element.textContent = text;
    if (attrs) for (const [name, value] of Object.entries(attrs)) element.setAttribute(name, value);
    return element;
  }

  function button(action, label, onClick, extraClass = '') {
    const element = el('button', `tablet-ai-button ${extraClass}`.trim(), label);
    element.type = 'button';
    element.dataset.action = action;
    element.onclick = onClick;
    return element;
  }

  function field(labelText, control) {
    const label = el('label', 'tablet-ai-field');
    label.append(el('span', 'tablet-ai-field-label', labelText), control);
    return label;
  }

  function providerLabel(provider) {
    return TABLET_AI_PROVIDERS.find(entry => entry.id === provider)?.label ?? 'Anbieter';
  }

  const section = el('section', 'tablet-ai-settings', '', {'aria-label': 'KI'});

  const providerSelect = el('select', 'tablet-ai-select', '', {'aria-label': 'KI-Anbieter'});
  providerSelect.dataset.role = 'provider';
  for (const entry of TABLET_AI_PROVIDERS) {
    const option = doc.createElement('option');
    option.value = entry.id;
    option.textContent = entry.label;
    providerSelect.append(option);
  }

  const modelSelect = el('select', 'tablet-ai-select', '', {'aria-label': 'KI-Modell'});
  modelSelect.dataset.role = 'model';
  const refresh = button('models-refresh', 'Aktualisieren', () => reloadModels(), 'tablet-ai-refresh');
  refresh.title = 'Modellliste aktualisieren';
  refresh.setAttribute('aria-label', 'Modellliste aktualisieren');
  const modelRow = el('div', 'tablet-ai-row');
  modelRow.append(modelSelect, refresh);

  const effortSelect = el('select', 'tablet-ai-select', '', {'aria-label': 'DeepSeek-Denkstufe'});
  effortSelect.dataset.role = 'effort-select';
  for (const entry of EFFORTS) {
    const option = doc.createElement('option');
    option.value = entry.value;
    option.textContent = entry.label;
    effortSelect.append(option);
  }
  const effortRow = field('Denkstufe', effortSelect);
  effortRow.dataset.role = 'effort';

  const account = el('div', 'tablet-ai-account');
  const statusLine = el('p', 'tablet-ai-message', '', {'role': 'status', 'aria-live': 'polite'});
  const testConnection = button('test-connection', 'Verbindung testen', () => testAi());
  const notice = el('p', 'tablet-ai-notice', TABLET_AI_NOTICE);

  section.append(
    field('Anbieter', providerSelect),
    field('Modell', modelRow),
    effortRow,
    account,
    statusLine,
    testConnection,
    notice,
  );
  root.append(section);

  providerSelect.onchange = () => chooseProvider();
  modelSelect.onchange = () => chooseModel();
  effortSelect.onchange = () => chooseEffort();

  function render() {
    if (disposed) return;
    const provider = settings?.providerId || CHATGPT;
    providerSelect.value = provider;
    providerSelect.disabled = busy || typeof desktop?.selectAIProvider !== 'function';

    const catalog = models && (!models.providerId || models.providerId === provider) ? models : null;
    const items = Array.isArray(catalog?.models) ? catalog.models : [];
    modelSelect.replaceChildren();
    if (!settings?.model) {
      const placeholder = doc.createElement('option');
      placeholder.value = '';
      placeholder.textContent = 'Modell wählen …';
      modelSelect.append(placeholder);
    }
    for (const item of items) {
      const option = doc.createElement('option');
      option.value = item.id;
      option.textContent = item.name || item.id;
      modelSelect.append(option);
    }
    modelSelect.value = settings?.model ?? '';
    modelSelect.disabled = busy || !items.length || typeof desktop?.selectAIModel !== 'function';
    refresh.disabled = busy || typeof desktop?.getAIModels !== 'function';

    effortRow.hidden = provider !== DEEPSEEK;
    effortSelect.value = settings?.reasoningEffort ?? 'high';
    effortSelect.disabled = busy || typeof desktop?.selectAIEffort !== 'function';

    renderAccount(provider);

    testConnection.disabled = busy || typeof desktop?.testAI !== 'function';
    statusLine.textContent = message;
    statusLine.className = `tablet-ai-message${messageError ? ' is-error' : ''}`;
  }

  function renderAccount(provider) {
    account.replaceChildren();
    if (provider === CHATGPT) renderChatGpt();
    else renderKey(provider);
  }

  function renderChatGpt() {
    const chatgpt = status?.chatgpt ?? {connected: false, pending: false, email: '', message: ''};
    if (chatgpt.pending) {
      account.append(el('p', 'tablet-ai-state', 'Warte auf Anmeldung im Browser …'));
      account.append(button('chatgpt-cancel', 'Abbrechen', () => chatGptAction('aiChatGptCancel')));
      return;
    }
    if (chatgpt.connected) {
      const email = typeof chatgpt.email === 'string' && chatgpt.email ? chatgpt.email : 'dein Konto';
      account.append(el('p', 'tablet-ai-state', `Angemeldet als ${email}.`));
      account.append(button('chatgpt-logout', 'Abmelden', () => chatGptAction('aiChatGptLogout')));
      return;
    }
    account.append(el('p', 'tablet-ai-state', chatgpt.message || 'Nicht angemeldet.'));
    account.append(button('chatgpt-login', 'Mit ChatGPT anmelden', () => chatGptAction('aiChatGptLogin')));
  }

  function renderKey(provider) {
    const hasKey = status?.providers?.[provider]?.hasKey === true;
    if (!hasKey) {
      account.append(el('p', 'tablet-ai-state', `${providerLabel(provider)}: Kein Schlüssel gespeichert.`));
      account.append(button('key-prompt', 'API-Schlüssel eingeben', () => promptKey(provider)));
      return;
    }
    account.append(el('p', 'tablet-ai-state', `${providerLabel(provider)}: Schlüssel gespeichert.`));
    if (!confirmRemove) {
      account.append(button('key-remove', 'Schlüssel entfernen', () => {
        confirmRemove = true;
        render();
      }));
      return;
    }
    account.append(el('p', 'tablet-ai-state', 'Schlüssel wirklich entfernen?'));
    const row = el('div', 'tablet-ai-row');
    row.append(
      button('key-remove-confirm', 'Wirklich entfernen?', () => clearKey(provider)),
      button('key-remove-cancel', 'Abbrechen', () => {
        confirmRemove = false;
        render();
      }),
    );
    account.append(row);
  }

  async function run(action) {
    if (disposed || busy) return;
    busy = true;
    message = '';
    messageError = false;
    render();
    try {
      await action();
    } catch (error) {
      if (!disposed) {
        message = error?.message || 'Aktion fehlgeschlagen.';
        messageError = true;
      }
    } finally {
      if (!disposed) {
        busy = false;
        render();
        schedulePoll();
      }
    }
  }

  async function loadModels(refreshList) {
    if (typeof desktop?.getAIModels !== 'function') {
      models = null;
      return;
    }
    models = await desktop.getAIModels({refresh: refreshList});
  }

  async function loadSettings() {
    if (typeof desktop?.getAISettings !== 'function') {
      render();
      return;
    }
    try {
      const next = await desktop.getAISettings();
      if (disposed) return;
      if (next && typeof next === 'object') settings = next;
      await loadModels(false);
    } catch (error) {
      if (!disposed) {
        message = error?.message || 'KI-Einstellungen konnten nicht geladen werden.';
        messageError = true;
      }
    }
    if (!disposed) render();
  }

  async function loadStatus() {
    if (typeof bridge?.aiStatus !== 'function') {
      if (!disposed) render();
      schedulePoll();
      return;
    }
    const generation = statusGeneration;
    try {
      const next = await bridge.aiStatus();
      if (disposed || generation !== statusGeneration) {
        if (!disposed) {
          render();
          schedulePoll();
        }
        return;
      }
      if (next?.ok === false) {
        message = next.error || 'KI-Status nicht verfügbar.';
        messageError = true;
      } else if (next && typeof next === 'object') {
        status = next;
      }
    } catch (error) {
      if (!disposed && generation === statusGeneration) {
        message = error?.message || 'KI-Status nicht verfügbar.';
        messageError = true;
      }
    }
    if (!disposed) {
      render();
      schedulePoll();
    }
  }

  function setKey(provider, hasKey) {
    statusGeneration += 1;
    if (!status || typeof status !== 'object') status = {ok: true, providers: {}, chatgpt: {}};
    status.providers = status.providers ?? {};
    status.providers[provider] = {...(status.providers[provider] ?? {}), hasKey};
  }

  function setChatGpt(next) {
    statusGeneration += 1;
    if (!status || typeof status !== 'object') status = {ok: true, providers: {}, chatgpt: {}};
    status.chatgpt = {...(status.chatgpt ?? {}), ...next};
  }

  function chooseProvider() {
    if (typeof desktop?.selectAIProvider !== 'function') return Promise.resolve();
    const providerId = providerSelect.value;
    confirmRemove = false;
    return run(async () => {
      const next = await desktop.selectAIProvider({providerId});
      settings = next?.providerId ? next : await desktop.getAISettings();
      await loadModels(false);
    });
  }

  function chooseModel() {
    const model = modelSelect.value;
    if (!model || typeof desktop?.selectAIModel !== 'function') return Promise.resolve();
    return run(async () => {
      const next = await desktop.selectAIModel({model});
      if (next?.providerId) settings = next;
    });
  }

  function chooseEffort() {
    if (typeof desktop?.selectAIEffort !== 'function') return Promise.resolve();
    const reasoningEffort = effortSelect.value;
    return run(async () => {
      const next = await desktop.selectAIEffort({reasoningEffort});
      if (next?.providerId) settings = next;
    });
  }

  function reloadModels() {
    return run(async () => {
      await loadModels(true);
    });
  }

  function chatGptAction(action) {
    return run(async () => {
      if (typeof bridge?.[action] !== 'function') throw Error('ChatGPT ist hier nicht verfügbar.');
      const result = await bridge[action]();
      if (result?.ok === false) throw Error(result.error || 'ChatGPT-Aktion fehlgeschlagen.');
      if (result?.chatgpt) setChatGpt(result.chatgpt);
      else await loadStatus();
    });
  }

  function promptKey(provider) {
    return run(async () => {
      if (typeof bridge?.aiKeyPrompt !== 'function') throw Error('Kein nativer Schlüsseldialog verfügbar.');
      const result = await bridge.aiKeyPrompt(provider);
      if (result?.ok === false) throw Error(result.error || 'Schlüssel konnte nicht gespeichert werden.');
      setKey(provider, result?.hasKey === true);
      confirmRemove = false;
      if (result?.hasKey === true) toast?.('API-Schlüssel gespeichert.');
    });
  }

  function clearKey(provider) {
    return run(async () => {
      if (typeof bridge?.aiKeyClear !== 'function') throw Error('Schlüssel kann hier nicht entfernt werden.');
      const result = await bridge.aiKeyClear(provider);
      if (result?.ok === false) throw Error(result.error || 'Schlüssel konnte nicht entfernt werden.');
      setKey(provider, result?.hasKey === true);
      confirmRemove = false;
      toast?.('API-Schlüssel entfernt.');
    });
  }

  function testAi() {
    return run(async () => {
      const result = await desktop.testAI();
      if (result?.ok === false) throw Error(result.error || 'Verbindung fehlgeschlagen.');
      const names = Array.isArray(result?.models) ? result.models : [];
      message = `Verbindung erfolgreich.${names.length ? ` Modelle: ${names.slice(0, 12).join(', ')}` : ''}`;
      messageError = false;
    });
  }

  function schedulePoll() {
    const pending = status?.chatgpt?.pending === true;
    if (disposed || !pending) {
      stopPoll();
      return;
    }
    if (pollTimer !== null) return;
    pollTimer = globalThis.setInterval(() => {
      void poll();
    }, TABLET_AI_STATUS_POLL_MS);
  }

  function stopPoll() {
    if (pollTimer === null) return;
    globalThis.clearInterval(pollTimer);
    pollTimer = null;
  }

  async function poll() {
    if (disposed || polling) return;
    polling = true;
    try {
      await loadStatus();
    } finally {
      polling = false;
    }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    busy = false;
    stopPoll();
    section.remove();
  }

  render();
  void Promise.all([loadSettings(), loadStatus()]);

  return dispose;
}
