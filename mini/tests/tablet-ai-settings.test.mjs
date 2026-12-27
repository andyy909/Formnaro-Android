import test from 'node:test';
import assert from 'node:assert/strict';
import {mountTabletAiSettings} from '../src/tablet-ai-settings.js';
import {createTabletAiDesktop} from '../src/tablet-ai-provider.js';

const DEEPSEEK = 'https://api.deepseek.com';
const OPENAI = 'https://api.openai.com';
const NOTICE = 'Beim Senden gehen dein Auftrag, der Verlauf, der Modellkontext und angehängte Bilder an den gewählten Anbieter. Bei API-Schlüsseln können dort Kosten entstehen.';

class FakeElement {
  constructor(tag) {
    this.tagName = tag;
    this.children = [];
    this.parentNode = null;
    this.className = '';
    this.attributes = new Map();
    this.dataset = {};
    this.style = {};
    this.hidden = false;
    this.disabled = false;
    this.value = '';
    this.checked = false;
    this.type = '';
    this.title = '';
    this._text = '';
  }
  get textContent() {
    return this.children.length ? this.children.map(child => child.textContent).join(' ') : this._text;
  }
  set textContent(value) {
    this._text = String(value);
    this.children = [];
  }
  append(...nodes) {
    for (const node of nodes) {
      node.parentNode = this;
      this.children.push(node);
    }
  }
  replaceChildren(...nodes) {
    this.children = [];
    this.append(...nodes);
  }
  remove() {
    if (!this.parentNode) return;
    this.parentNode.children = this.parentNode.children.filter(child => child !== this);
    this.parentNode = null;
  }
  setAttribute(name, value) {
    this.attributes.set(name, String(value));
  }
  getAttribute(name) {
    return this.attributes.has(name) ? this.attributes.get(name) : null;
  }
  addEventListener() {}
}

function all(node, result = []) {
  result.push(node);
  for (const child of node.children) all(child, result);
  return result;
}

function findBy(root, predicate) {
  return all(root).find(predicate) ?? null;
}

function byAction(root, action) {
  return findBy(root, element => element.dataset?.action === action);
}

function buttonTexts(root) {
  return all(root).filter(element => element.tagName === 'button').map(element => element.textContent);
}

function status(chatgpt = {}, providers = {}) {
  return {
    ok: true,
    providers: {
      [DEEPSEEK]: {hasKey: false, ...providers[DEEPSEEK]},
      [OPENAI]: {hasKey: false, ...providers[OPENAI]},
    },
    chatgpt: {connected: false, pending: false, email: '', message: '', ...chatgpt},
  };
}

function settings(providerId, model = '', reasoningEffort = 'high') {
  return {
    providers: [
      {id: 'chatgpt', label: 'ChatGPT-Konto'},
      {id: DEEPSEEK, label: 'DeepSeek'},
      {id: OPENAI, label: 'OpenAI'},
    ],
    providerId,
    model,
    reasoningEffort,
  };
}

function mount({bridge, desktop}) {
  const document = {createElement: tag => new FakeElement(tag)};
  const root = new FakeElement('div');
  root.ownerDocument = document;
  const toasts = [];
  const dispose = mountTabletAiSettings(root, {bridge, desktop, toast: message => toasts.push(message)});
  return {root, toasts, dispose};
}

async function flush() {
  for (let index = 0; index < 12; index += 1) await new Promise(resolve => setImmediate(resolve));
}

function captureTimers() {
  const realSetInterval = globalThis.setInterval;
  const realClearInterval = globalThis.clearInterval;
  const timers = new Map();
  globalThis.setInterval = (callback, ms) => {
    const id = {callback, ms};
    timers.set(id, true);
    return id;
  };
  globalThis.clearInterval = id => timers.delete(id);
  return {
    timers,
    restore() {
      globalThis.setInterval = realSetInterval;
      globalThis.clearInterval = realClearInterval;
    },
  };
}

test('zeigt das angemeldete ChatGPT-Konto und meldet es ab', async () => {
  const clock = captureTimers();
  let current = status({connected: true, email: 'konto@example.test'});
  const calls = [];
  const bridge = {
    aiStatus: async () => current,
    aiChatGptLogout: async () => {
      calls.push('aiChatGptLogout');
      current = status({connected: false, message: 'Abgemeldet.'});
      return {ok: true, chatgpt: current.chatgpt};
    },
  };
  const desktop = {
    getAISettings: async () => settings('chatgpt'),
    getAIModels: async () => ({providerId: 'chatgpt', models: [], hasKey: true}),
  };
  const ui = mount({bridge, desktop});
  try {
    await flush();
    assert.match(ui.root.textContent, /Angemeldet als/);
    assert.match(ui.root.textContent, /konto@example\.test/);
    assert.ok(byAction(ui.root, 'chatgpt-logout'));
    assert.equal(byAction(ui.root, 'chatgpt-login'), null);

    await byAction(ui.root, 'chatgpt-logout').onclick();
    await flush();
    assert.deepEqual(calls, ['aiChatGptLogout']);
    assert.ok(byAction(ui.root, 'chatgpt-login'));
    assert.equal(byAction(ui.root, 'chatgpt-logout'), null);
  } finally {
    ui.dispose();
    clock.restore();
  }
});

test('zeigt den Wartezustand, fragt alle zwei Sekunden nach und bricht ab', async () => {
  const clock = captureTimers();
  let current = status({pending: true, message: 'Anmeldung im Browser abschließen …'});
  let statusCalls = 0;
  const calls = [];
  const bridge = {
    aiStatus: async () => {
      statusCalls += 1;
      return current;
    },
    aiChatGptCancel: async () => {
      calls.push('aiChatGptCancel');
      current = status({pending: false, message: 'Anmeldung abgebrochen.'});
      return {ok: true, chatgpt: current.chatgpt};
    },
  };
  const desktop = {
    getAISettings: async () => settings('chatgpt'),
    getAIModels: async () => ({providerId: 'chatgpt', models: [], hasKey: true}),
  };
  const ui = mount({bridge, desktop});
  try {
    await flush();
    assert.match(ui.root.textContent, /Warte auf Anmeldung/);
    assert.ok(byAction(ui.root, 'chatgpt-cancel'));
    assert.equal(clock.timers.size, 1);
    assert.equal([...clock.timers.keys()][0].ms, 2000);

    await byAction(ui.root, 'chatgpt-cancel').onclick();
    await flush();
    assert.deepEqual(calls, ['aiChatGptCancel']);
    assert.equal(clock.timers.size, 0);
    assert.ok(byAction(ui.root, 'chatgpt-login'));
  } finally {
    ui.dispose();
    clock.restore();
  }
});

test('ChatGPT-Modellwahl wird nach dem Abschluss der Browser-Anmeldung sofort verfügbar', async () => {
  const clock = captureTimers();
  const entries = new Map();
  let current = status();
  let rejectCatalog = false;
  const modelRequests = [];
  const bridge = {
    aiStatus: async () => current,
    aiChatGptLogin: async () => {
      current = status({pending: true});
      return {ok: true, chatgpt: current.chatgpt};
    },
    aiRequest: async request => {
      modelRequests.push([request.provider, request.path]);
      if (rejectCatalog) return {ok: true, status: 403, body: JSON.stringify({error: {message: 'Zugriff verweigert.'}})};
      return {ok: true, status: 200, body: JSON.stringify({models: [
        {slug: 'gpt-test-one', display_name: 'Erstes Modell', visibility: 'list'},
        {slug: 'gpt-test-two', display_name: 'Zweites Modell', visibility: 'list'},
      ]})};
    },
  };
  const desktop = createTabletAiDesktop({bridge, storage: {
    getItem: key => entries.get(key) ?? null,
    setItem: (key, value) => entries.set(key, value),
  }});
  await desktop.selectAIProvider({providerId: 'chatgpt'});
  const ui = mount({bridge, desktop});
  try {
    await flush();
    const model = findBy(ui.root, element => element.dataset.role === 'model');
    assert.equal(model.disabled, true);
    await byAction(ui.root, 'chatgpt-login').onclick();
    current = status({connected: true});
    await [...clock.timers.keys()][0].callback();
    await flush();
    assert.equal(model.disabled, false, 'Die Modellwahl bleibt trotz verbundener Anmeldung gesperrt');
    assert.deepEqual(model.children.map(option => option.value), ['', 'gpt-test-one', 'gpt-test-two']);
    assert.deepEqual(modelRequests, [['chatgpt', '/models']]);
    model.value = 'gpt-test-two';
    await model.onchange();
    assert.equal((await desktop.getAISettings()).model, 'gpt-test-two');
    rejectCatalog = true;
    await byAction(ui.root, 'models-refresh').onclick();
    assert.match(ui.root.textContent, /Modellliste konnte nicht geladen werden:.*Zugriff verweigert/);
    assert.equal(model.disabled, true);
  } finally {
    ui.dispose();
    clock.restore();
  }
});

test('ChatGPT bietet einen Browserwechsel nur vor Eintreffen der Rückmeldung an', async () => {
  const clock = captureTimers();
  let current = status({pending: true});
  const requests = [];
  const ui = mount({
    bridge: {
      aiStatus: async () => current,
      aiChatGptLogin: async options => {
        requests.push(options);
        return {ok: true, chatgpt: current.chatgpt};
      },
    },
    desktop: {
      getAISettings: async () => settings('chatgpt'),
      getAIModels: async () => ({providerId: 'chatgpt', models: [], hasKey: false}),
    },
  });
  try {
    await flush();
    await byAction(ui.root, 'chatgpt-retry-browser').onclick();
    assert.deepEqual(requests, [{chooseBrowser: true, restart: true}]);
    current = status({pending: true, callbackReceived: true});
    await [...clock.timers.keys()][0].callback();
    await flush();
    assert.match(ui.root.textContent, /Rückmeldung erhalten/);
    assert.equal(byAction(ui.root, 'chatgpt-retry-browser'), null);
  } finally {
    ui.dispose();
    clock.restore();
  }
});

test('dispose stoppt das Nachfragen beim KI-Status', async () => {
  const clock = captureTimers();
  let statusCalls = 0;
  const bridge = {
    aiStatus: async () => {
      statusCalls += 1;
      return status({pending: true});
    },
  };
  const desktop = {
    getAISettings: async () => settings('chatgpt'),
    getAIModels: async () => ({providerId: 'chatgpt', models: [], hasKey: true}),
  };
  const ui = mount({bridge, desktop});
  try {
    await flush();
    assert.equal(statusCalls, 1);
    const timer = [...clock.timers.keys()][0];
    assert.ok(timer);

    await timer.callback();
    await flush();
    assert.equal(statusCalls, 2);

    ui.dispose();
    assert.equal(clock.timers.size, 0);
    assert.equal(ui.root.children.length, 0);
    await timer.callback();
    await flush();
    assert.equal(statusCalls, 2);
  } finally {
    ui.dispose();
    clock.restore();
  }
});

test('zeigt Fehler aus der Statusabfrage und der ChatGPT-Anmeldung', async () => {
  const clock = captureTimers();
  const bridge = {aiStatus: async () => ({ok: false, error: 'Keine Verbindung zum Anbieter.'})};
  const desktop = {
    getAISettings: async () => settings('chatgpt'),
    getAIModels: async () => ({providerId: 'chatgpt', models: [], hasKey: false}),
  };
  const ui = mount({bridge, desktop});
  try {
    await flush();
    assert.match(ui.root.textContent, /Keine Verbindung zum Anbieter\./);
  } finally {
    ui.dispose();
    clock.restore();
  }

  const secondClock = captureTimers();
  const second = mount({
    bridge: {aiStatus: async () => status({message: 'Anmeldung fehlgeschlagen.'})},
    desktop,
  });
  try {
    await flush();
    assert.match(second.root.textContent, /Anmeldung fehlgeschlagen\./);
    assert.ok(byAction(second.root, 'chatgpt-login'));
  } finally {
    second.dispose();
    secondClock.restore();
  }
});

test('richtet API-Schlüssel nur über den nativen Dialog ein und entfernt sie mit Rückfrage', async () => {
  const clock = captureTimers();
  let current = status({}, {[DEEPSEEK]: {hasKey: false}});
  const calls = [];
  const bridge = {
    aiStatus: async () => current,
    aiKeyPrompt: async provider => {
      calls.push(['aiKeyPrompt', provider]);
      current = status({}, {[DEEPSEEK]: {hasKey: true}});
      return {ok: true, hasKey: true};
    },
    aiKeyClear: async provider => {
      calls.push(['aiKeyClear', provider]);
      current = status({}, {[DEEPSEEK]: {hasKey: false}});
      return {ok: true, hasKey: false};
    },
  };
  const desktop = {
    getAISettings: async () => settings(DEEPSEEK),
    getAIModels: async () => ({providerId: DEEPSEEK, models: [], hasKey: false}),
  };
  const ui = mount({bridge, desktop});
  try {
    await flush();
    assert.match(ui.root.textContent, /Kein Schlüssel gespeichert/);
    assert.ok(byAction(ui.root, 'key-prompt'));
    assert.equal(byAction(ui.root, 'key-remove'), null);
    assert.equal(byAction(ui.root, 'key-remove-confirm'), null);

    await byAction(ui.root, 'key-prompt').onclick();
    await flush();
    assert.deepEqual(calls, [['aiKeyPrompt', DEEPSEEK]]);
    assert.ok(byAction(ui.root, 'key-remove'));
    assert.equal(byAction(ui.root, 'key-prompt'), null);

    byAction(ui.root, 'key-remove').onclick();
    assert.ok(byAction(ui.root, 'key-remove-confirm'));
    assert.ok(byAction(ui.root, 'key-remove-cancel'));
    assert.equal(calls.length, 1);

    byAction(ui.root, 'key-remove-cancel').onclick();
    assert.equal(byAction(ui.root, 'key-remove-confirm'), null);
    assert.ok(byAction(ui.root, 'key-remove'));

    byAction(ui.root, 'key-remove').onclick();
    await byAction(ui.root, 'key-remove-confirm').onclick();
    await flush();
    assert.deepEqual(calls[1], ['aiKeyClear', DEEPSEEK]);
    assert.ok(byAction(ui.root, 'key-prompt'));

    assert.equal(findBy(ui.root, element => element.tagName === 'input'), null);
    assert.equal(findBy(ui.root, element => element.type === 'password'), null);
  } finally {
    ui.dispose();
    clock.restore();
  }
});

test('wählt Modell, aktualisiert die Liste, zeigt die Denkstufe nur bei DeepSeek und testet die Verbindung', async () => {
  const clock = captureTimers();
  let providerId = DEEPSEEK;
  let model = 'deepseek-chat';
  let effort = 'high';
  const calls = [];
  const desktop = {
    getAISettings: async () => {
      calls.push('getAISettings');
      return settings(providerId, model, effort);
    },
    getAIModels: async ({refresh = false} = {}) => {
      calls.push(['getAIModels', refresh]);
      return {
        providerId,
        hasKey: true,
        models: providerId === DEEPSEEK ? [
          {id: 'deepseek-chat', name: 'DeepSeek Chat'},
          {id: 'deepseek-reasoner', name: 'DeepSeek Reasoner'},
        ] : [],
      };
    },
    selectAIModel: async value => {
      calls.push(['selectAIModel', value]);
      model = value.model;
      return settings(providerId, model, effort);
    },
    selectAIEffort: async value => {
      calls.push(['selectAIEffort', value]);
      effort = value.reasoningEffort;
      return settings(providerId, model, effort);
    },
    selectAIProvider: async value => {
      calls.push(['selectAIProvider', value]);
      providerId = value.providerId;
      model = '';
      return settings(providerId, model, effort);
    },
    testAI: async () => {
      calls.push('testAI');
      return {ok: true, models: ['deepseek-chat', 'deepseek-reasoner']};
    },
  };
  const ui = mount({bridge: {aiStatus: async () => status()}, desktop});
  try {
    await flush();
    const modelSelect = findBy(ui.root, element => element.tagName === 'select' && element.dataset.role === 'model');
    const effortRow = findBy(ui.root, element => element.dataset?.role === 'effort');
    assert.equal(modelSelect.value, 'deepseek-chat');
    assert.equal(effortRow.hidden, false);
    assert.match(ui.root.textContent, /Denkstufe/);

    modelSelect.value = 'deepseek-reasoner';
    await modelSelect.onchange();
    await flush();
    assert.deepEqual(calls.find(call => Array.isArray(call) && call[0] === 'selectAIModel'), ['selectAIModel', {model: 'deepseek-reasoner'}]);

    await byAction(ui.root, 'models-refresh').onclick();
    await flush();
    assert.ok(calls.some(call => Array.isArray(call) && call[0] === 'getAIModels' && call[1] === true));

    const effortSelect = findBy(ui.root, element => element.tagName === 'select' && element.dataset.role === 'effort-select');
    effortSelect.value = 'max';
    await effortSelect.onchange();
    await flush();
    assert.deepEqual(calls.find(call => Array.isArray(call) && call[0] === 'selectAIEffort'), ['selectAIEffort', {reasoningEffort: 'max'}]);

    await byAction(ui.root, 'test-connection').onclick();
    await flush();
    assert.ok(calls.includes('testAI'));
    assert.match(ui.root.textContent, /Verbindung erfolgreich/);
    assert.match(ui.root.textContent, /deepseek-chat/);

    const providerSelect = findBy(ui.root, element => element.tagName === 'select' && element.dataset.role === 'provider');
    providerSelect.value = OPENAI;
    await providerSelect.onchange();
    await flush();
    assert.deepEqual(calls.find(call => Array.isArray(call) && call[0] === 'selectAIProvider'), ['selectAIProvider', {providerId: OPENAI}]);
    assert.equal(findBy(ui.root, element => element.dataset?.role === 'effort').hidden, true);
  } finally {
    ui.dispose();
    clock.restore();
  }
});

test('beendet das Nachfragen, sobald die Anmeldung abgeschlossen ist', async () => {
  const clock = captureTimers();
  let current = status({pending: true});
  const ui = mount({
    bridge: {aiStatus: async () => current},
    desktop: {
      getAISettings: async () => settings('chatgpt'),
      getAIModels: async () => ({providerId: 'chatgpt', models: [], hasKey: true}),
    },
  });
  try {
    await flush();
    assert.match(ui.root.textContent, /Warte auf Anmeldung/);
    assert.equal(clock.timers.size, 1);

    current = status({connected: true, email: 'konto@example.test'});
    await [...clock.timers.keys()][0].callback();
    await flush();
    assert.match(ui.root.textContent, /Angemeldet als/);
    assert.match(ui.root.textContent, /konto@example\.test/);
    assert.equal(clock.timers.size, 0);
  } finally {
    ui.dispose();
    clock.restore();
  }
});

test('meldet einen fehlgeschlagenen Verbindungstest als Fehler', async () => {
  const clock = captureTimers();
  const ui = mount({
    bridge: {aiStatus: async () => status()},
    desktop: {
      getAISettings: async () => settings(DEEPSEEK),
      getAIModels: async () => ({providerId: DEEPSEEK, models: [], hasKey: true}),
      testAI: async () => ({ok: false, error: 'Schlüssel ungültig.'}),
    },
  });
  try {
    await flush();
    await byAction(ui.root, 'test-connection').onclick();
    await flush();
    assert.match(ui.root.textContent, /Schlüssel ungültig\./);
    assert.doesNotMatch(ui.root.textContent, /Verbindung erfolgreich/);
    assert.ok(findBy(ui.root, element => element.className.includes('is-error')));
  } finally {
    ui.dispose();
    clock.restore();
  }
});

test('meldet beim abgebrochenen Schlüsseldialog keinen Erfolg', async () => {
  const clock = captureTimers();
  const ui = mount({
    bridge: {
      aiStatus: async () => status({}, {[DEEPSEEK]: {hasKey: false}}),
      aiKeyPrompt: async () => ({ok: true, hasKey: false}),
    },
    desktop: {
      getAISettings: async () => settings(DEEPSEEK),
      getAIModels: async () => ({providerId: DEEPSEEK, models: [], hasKey: false}),
    },
  });
  try {
    await flush();
    await byAction(ui.root, 'key-prompt').onclick();
    await flush();
    assert.deepEqual(ui.toasts, []);
    assert.ok(byAction(ui.root, 'key-prompt'));
    assert.equal(byAction(ui.root, 'key-remove'), null);
  } finally {
    ui.dispose();
    clock.restore();
  }
});

test('zeigt den festen Hinweis zu Anbieter, Verlauf und Kosten', async () => {
  const clock = captureTimers();
  const ui = mount({
    bridge: {aiStatus: async () => status()},
    desktop: {
      getAISettings: async () => settings(DEEPSEEK),
      getAIModels: async () => ({providerId: DEEPSEEK, models: [], hasKey: false}),
    },
  });
  try {
    await flush();
    assert.match(ui.root.textContent, new RegExp(NOTICE.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    assert.deepEqual(buttonTexts(ui.root).filter(text => text === 'Verbindung testen'), ['Verbindung testen']);
  } finally {
    ui.dispose();
    clock.restore();
  }
});
