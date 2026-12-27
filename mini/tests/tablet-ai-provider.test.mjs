import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {createTabletAiDesktop, TABLET_AI_SETTINGS_KEY} from '../src/tablet-ai-provider.js';

const CHATGPT = 'chatgpt';
const DEEPSEEK = 'https://api.deepseek.com';
const OPENAI = 'https://api.openai.com';

const prompt = 'Erstelle eine Platte.';
const context = {analysisContract: {}, resultChecks: {}};
const scene = {revision: 'rev-1', objects: []};

function memoryStorage(entries = {}) {
  const map = new Map(Object.entries(entries));
  return {
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      map.set(key, String(value));
    },
    removeItem(key) {
      map.delete(key);
    },
    dump() {
      return [...map.values()].join('\n');
    },
  };
}

function bridgeMock({status = {}, respond = () => ({status: 200, body: '{}'})} = {}) {
  const calls = [];
  const cancelled = [];
  const result = {
    calls,
    cancelled,
    status: {
      providers: {
        [DEEPSEEK]: {hasKey: true},
        [OPENAI]: {hasKey: false},
      },
      chatgpt: {connected: false, pending: false, email: '', message: ''},
      ...status,
    },
    async aiStatus() {
      return {ok: true, ...this.status};
    },
    async aiRequest(args) {
      calls.push(args);
      return {ok: true, ...(await respond(args))};
    },
    async aiCancel(requestId) {
      cancelled.push(requestId);
      return {ok: true};
    },
  };
  return result;
}

const text = value => JSON.stringify(value);
const sse = lines => lines.map(line => `data: ${text(line)}\r\n\r\n`).join('');
const commands = revision => ({revision, label: 'Platte', commands: []});

async function chatGptDesktop(bridge) {
  const storage = memoryStorage();
  const desktop = createTabletAiDesktop({bridge, storage});
  await desktop.selectAIProvider({providerId: CHATGPT});
  await desktop.selectAIModel({model: 'gpt-5.2'});
  return {desktop, storage};
}

test('browser module has no node, Buffer or fetch use', () => {
  const source = readFileSync(new URL('../src/tablet-ai-provider.js', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /from\s+['"]node:/);
  assert.doesNotMatch(source, /\bBuffer\b/);
  assert.doesNotMatch(source, /\bfetch\s*\(/);
  assert.match(source, /TABLET_AI_SETTINGS_KEY\s*=\s*['"]formnaro-tablet-ai-v1['"]/);
});

test('settings expose all providers, fixed protocols and an inert bridge', async () => {
  const storage = memoryStorage();
  const desktop = createTabletAiDesktop({bridge: bridgeMock(), storage});
  const settings = await desktop.getAISettings();

  assert.equal(settings.providerId, DEEPSEEK);
  assert.equal(settings.protocol, 'chat');
  assert.equal(settings.baseUrl, 'https://api.deepseek.com');
  assert.equal(settings.model, 'deepseek-flash');
  assert.equal(settings.reasoningEffort, 'high');
  assert.equal(settings.hasKey, true);
  assert.equal(settings.canRememberKey, false);
  assert.equal(settings.rememberKey, false);
  assert.equal(settings.bridgeEnabled, false);
  assert.deepEqual(settings.bridge, {enabled: false, url: null, connectionFile: ''});
  assert.deepEqual(settings.providers.map(provider => provider.id), [CHATGPT, DEEPSEEK, OPENAI]);
  assert.deepEqual(settings.providers.map(provider => provider.hasKey), [false, true, false]);
  assert.equal(settings.providers.find(provider => provider.id === CHATGPT).baseUrl, 'https://api.openai.com/v1');
  assert.equal(settings.providers.find(provider => provider.id === OPENAI).label, 'OpenAI / GPT');
});

test('the provider selection, model and thinking effort survive a reload', async () => {
  const storage = memoryStorage();
  const first = createTabletAiDesktop({bridge: bridgeMock(), storage});
  let settings = await first.selectAIModel({model: 'deepseek-v4-pro'});
  assert.equal(settings.model, 'deepseek-v4-pro');
  settings = await first.selectAIEffort({reasoningEffort: 'max'});
  assert.equal(settings.reasoningEffort, 'max');

  const second = createTabletAiDesktop({bridge: bridgeMock(), storage});
  settings = await second.getAISettings();
  assert.equal(settings.providerId, DEEPSEEK);
  assert.equal(settings.model, 'deepseek-v4-pro');
  assert.equal(settings.reasoningEffort, 'max');
  assert.deepEqual(JSON.parse(storage.getItem(TABLET_AI_SETTINGS_KEY)).providerId, DEEPSEEK);
});

test('a key in saveAISettings is refused and never reaches storage', async () => {
  const storage = memoryStorage();
  const desktop = createTabletAiDesktop({bridge: bridgeMock(), storage});
  const secret = 'sk-tablet-test-not-a-real-key';
  await assert.rejects(
    () => desktop.saveAISettings({config: {model: 'deepseek-flash'}, key: secret}),
    /nativen Dialog/,
  );
  assert.equal(storage.dump().includes(secret), false);

  await desktop.saveAISettings({config: {model: 'deepseek-v4-pro', reasoningEffort: 'low'}});
  assert.equal(storage.dump().includes(secret), false);
  assert.equal(storage.dump().includes('key'), false);
  assert.equal((await desktop.getAISettings()).model, 'deepseek-v4-pro');
});

test('ChatGPT uses /responses with stream and store, without max_output_tokens', async () => {
  const bridge = bridgeMock({
    status: {chatgpt: {connected: true, pending: false, email: 'a@example.test', message: ''}},
    respond: () => ({
      status: 200,
      body: sse([
        {type: 'response.output_item.done', output_index: 0, item: {
          type: 'message',
          content: [{type: 'output_text', text: text(commands('rev-1'))}],
        }},
        {type: 'response.completed', response: {
          status: 'completed',
          output: [],
          usage: {input_tokens: 12, output_tokens: 8},
        }},
      ]),
    }),
  });
  const {desktop} = await chatGptDesktop(bridge);
  const result = await desktop.generateAI({prompt, context, scene});

  assert.deepEqual(result.commands, []);
  assert.equal(result.revision, 'rev-1');
  assert.equal(result.usage.inputTokens, 12);
  assert.equal(result.usage.outputTokens, 8);
  const call = bridge.calls.at(-1);
  assert.equal(call.provider, CHATGPT);
  assert.equal(call.path, '/responses');
  assert.equal(call.body.stream, true);
  assert.equal(call.body.store, false);
  assert.equal('max_output_tokens' in call.body, false);
  assert.equal(call.body.model, 'gpt-5.2');
});

test('ChatGPT handles CRLF SSE and reconstructs a completed output from output_item.done', async () => {
  const bridge = bridgeMock({
    status: {chatgpt: {connected: true, pending: false, email: '', message: ''}},
    respond: () => ({
      status: 200,
      body: [
        'event: response.output_item.done\r\n',
        `data: ${text({type: 'response.output_item.done', output_index: 0, item: {
          type: 'message',
          content: [{type: 'output_text', text: text(commands('rev-1'))}],
        }})}\r\n`,
        '\r\n',
        'event: response.completed\r\n',
        `data: ${text({type: 'response.completed', response: {
          status: 'completed',
          output: [],
          usage: {input_tokens: 3, output_tokens: 4},
        }})}\r\n`,
        '\r\n',
      ].join(''),
    }),
  });
  const {desktop} = await chatGptDesktop(bridge);
  const result = await desktop.generateAI({prompt, context, scene});
  assert.equal(result.label, 'Platte');
  assert.deepEqual(result.commands, []);
});

test('DeepSeek uses the chat protocol with deepseek-flash and the selected effort', async () => {
  const bridge = bridgeMock({
    respond: () => ({
      status: 200,
      body: text({
        choices: [{message: {content: text(commands('rev-1'))}, finish_reason: 'stop'}],
        usage: {prompt_tokens: 20, completion_tokens: 10},
      }),
    }),
  });
  const storage = memoryStorage();
  const desktop = createTabletAiDesktop({bridge, storage});
  await desktop.selectAIEffort({reasoningEffort: 'low'});
  const result = await desktop.generateAI({prompt, context, scene});

  assert.equal(result.revision, 'rev-1');
  assert.equal(result.usage.inputTokens, 20);
  const call = bridge.calls.at(-1);
  assert.equal(call.provider, DEEPSEEK);
  assert.equal(call.path, '/chat/completions');
  assert.equal(call.body.model, 'deepseek-flash');
  assert.equal(call.body.reasoning_effort, 'low');
  assert.deepEqual(call.body.thinking, {type: 'enabled'});
  assert.equal('stream' in call.body, false);
});

test('OpenAI keys use /responses without the ChatGPT stream flags', async () => {
  const bridge = bridgeMock({
    status: {providers: {[DEEPSEEK]: {hasKey: false}, [OPENAI]: {hasKey: true}}},
    respond: () => ({
      status: 200,
      body: text({
        status: 'completed',
        output: [{type: 'message', content: [{type: 'output_text', text: text(commands('rev-1'))}]}],
        usage: {input_tokens: 7, output_tokens: 9},
      }),
    }),
  });
  const desktop = createTabletAiDesktop({bridge, storage: memoryStorage()});
  await desktop.selectAIProvider({providerId: OPENAI});
  await desktop.selectAIModel({model: 'gpt-5.2'});
  const result = await desktop.generateAI({prompt, context, scene});

  assert.equal(result.commands.length, 0);
  const call = bridge.calls.at(-1);
  assert.equal(call.provider, OPENAI);
  assert.equal(call.path, '/responses');
  assert.equal(call.body.model, 'gpt-5.2');
  assert.equal('stream' in call.body, false);
  assert.equal(call.body.max_output_tokens, 12000);
});

test('response.incomplete is retryable AI_OUTPUT_INVALID', async () => {
  const bridge = bridgeMock({
    status: {chatgpt: {connected: true, pending: false, email: '', message: ''}},
    respond: () => ({
      status: 200,
      body: sse([{type: 'response.incomplete', response: {status: 'incomplete'}}]),
    }),
  });
  const {desktop} = await chatGptDesktop(bridge);
  await assert.rejects(
    () => desktop.generateAI({prompt, context, scene}),
    error => error.code === 'AI_OUTPUT_INVALID' && error.aiRetryable === true,
  );
});

test('401 and 429 become readable provider errors, not output errors', async () => {
  const unauthorized = bridgeMock({
    respond: () => ({status: 401, body: text({error: {message: 'invalid api key'}})}),
  });
  const first = createTabletAiDesktop({bridge: unauthorized, storage: memoryStorage()});
  await assert.rejects(
    () => first.generateAI({prompt, context, scene}),
    error => error.code === 'AI_HTTP_ERROR' && /401/.test(error.message) && error.aiRetryable !== true,
  );

  const limited = bridgeMock({
    status: {chatgpt: {connected: true, pending: false, email: '', message: ''}},
    respond: () => ({status: 429, body: text({error: {code: 'subscription_sharing_usage_limit_exceeded'}})}),
  });
  const {desktop} = await chatGptDesktop(limited);
  await assert.rejects(
    () => desktop.generateAI({prompt, context, scene}),
    error => error.code === 'CHATGPT_REQUEST_FAILED' && /limit/i.test(error.message),
  );
});

test('finish_reason length, empty text, broken JSON and a foreign revision are refused', async () => {
  const cases = [
    {
      name: 'finish_reason length',
      body: {choices: [{message: {content: text(commands('rev-1'))}, finish_reason: 'length'}]},
    },
    {
      name: 'empty text',
      body: {choices: [{message: {content: '   '}, finish_reason: 'stop'}]},
    },
    {
      name: 'broken JSON',
      body: {choices: [{message: {content: 'kein JSON'}, finish_reason: 'stop'}]},
    },
    {
      name: 'foreign revision',
      body: {choices: [{message: {content: text(commands('rev-2'))}, finish_reason: 'stop'}]},
    },
  ];
  for (const item of cases) {
    const bridge = bridgeMock({respond: () => ({status: 200, body: text(item.body)})});
    const desktop = createTabletAiDesktop({bridge, storage: memoryStorage()});
    await assert.rejects(
      () => desktop.generateAI({prompt, context, scene}),
      error => error.code === 'AI_OUTPUT_INVALID' && error.aiRetryable === true,
      item.name,
    );
  }
});

test('cancelAI cancels the bridge request and discards the late answer', async () => {
  let release;
  const late = new Promise(resolve => {
    release = resolve;
  });
  const bridge = bridgeMock({respond: () => late});
  const desktop = createTabletAiDesktop({bridge, storage: memoryStorage()});
  const pending = desktop.generateAI({prompt, context, scene});
  while (!bridge.calls.length) await new Promise(resolve => setImmediate(resolve));

  assert.equal(await desktop.cancelAI(), true);
  assert.equal(bridge.cancelled.length, 1);
  assert.equal(bridge.cancelled[0], bridge.calls[0].requestId);
  await assert.rejects(
    () => pending,
    error => error.name === 'AbortError' && error.code === 'AI_CANCELLED',
  );

  release({status: 200, body: text({choices: [{message: {content: text(commands('rev-1'))}, finish_reason: 'stop'}]})});
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(await desktop.cancelAI(), false);
});

test('only one AI request runs at a time', async () => {
  const bridge = bridgeMock({respond: () => new Promise(() => {})});
  const desktop = createTabletAiDesktop({bridge, storage: memoryStorage()});
  const first = desktop.generateAI({prompt, context, scene});
  while (!bridge.calls.length) await new Promise(resolve => setImmediate(resolve));
  await assert.rejects(
    () => desktop.generateAI({prompt, context, scene}),
    error => error.code === 'AI_BUSY',
  );
  await desktop.cancelAI();
  await assert.rejects(() => first, error => error.name === 'AbortError');
});

test('getAIModels lists DeepSeek models and filters OpenAI additions', async () => {
  const bridge = bridgeMock({
    respond: () => ({
      status: 200,
      body: text({data: [{id: 'deepseek-v4-pro'}, {id: 'audio-model'}]}),
    }),
  });
  const desktop = createTabletAiDesktop({bridge, storage: memoryStorage()});
  const catalog = await desktop.getAIModels();

  assert.equal(catalog.providerId, DEEPSEEK);
  assert.equal(catalog.baseUrl, 'https://api.deepseek.com');
  assert.equal(catalog.hasKey, true);
  assert.equal(catalog.error, '');
  assert.equal(bridge.calls.at(-1).path, '/models');
  assert.equal(catalog.models.some(model => model.id === 'deepseek-flash'), true);
  assert.equal(catalog.models.some(model => model.id === 'deepseek-v4-pro'), true);
  assert.equal(catalog.models.some(model => model.id === 'audio-model'), false);
});

test('ChatGPT shows the account catalog in server order and keeps hidden models out of the picker', async () => {
  const bridge = bridgeMock({
    status: {chatgpt: {connected: true}},
    respond: () => ({status: 200, body: text({models: [
      {slug: 'gpt-test-z', display_name: 'Erstes Modell', visibility: 'list'},
      {slug: 'gpt-test-internal', display_name: 'Intern', visibility: 'hide'},
      {slug: 'account-model-a', display_name: 'Zweites Modell', visibility: 'list'},
    ]})}),
  });
  const desktop = createTabletAiDesktop({bridge, storage: memoryStorage()});
  await desktop.selectAIProvider({providerId: 'chatgpt'});
  const catalog = await desktop.getAIModels();
  assert.deepEqual(catalog.models.map(({id, name}) => [id, name]), [
    ['gpt-test-z', 'Erstes Modell'], ['account-model-a', 'Zweites Modell'],
  ]);
  assert.equal(bridge.calls.at(-1).path, '/models');
  assert.equal((await desktop.selectAIModel({model: 'account-model-a'})).model, 'account-model-a');
});

test('a ChatGPT stream without response.completed is rejected even after output_item.done', async () => {
  const bridge = bridgeMock({
    status: {chatgpt: {connected: true, pending: false, email: '', message: ''}},
    respond: () => ({
      status: 200,
      body: sse([{type: 'response.output_item.done', output_index: 0, item: {
        type: 'message',
        content: [{type: 'output_text', text: text(commands('rev-1'))}],
      }}]),
    }),
  });
  const {desktop} = await chatGptDesktop(bridge);
  await assert.rejects(
    () => desktop.generateAI({prompt, context, scene}),
    error => error.code === 'AI_OUTPUT_INVALID' && error.aiRetryable === true,
  );
});

test('testAI reads the model list through the bridge', async () => {
  const bridge = bridgeMock({
    respond: args => ({
      status: 200,
      body: args.path === '/models'
        ? text({data: [{id: 'deepseek-flash'}, {id: 'deepseek-v4-pro'}]})
        : text({choices: [{message: {content: '{}'}, finish_reason: 'stop'}]}),
    }),
  });
  const desktop = createTabletAiDesktop({bridge, storage: memoryStorage()});
  const result = await desktop.testAI();

  assert.equal(result.ok, true);
  assert.deepEqual(result.models, ['deepseek-flash', 'deepseek-v4-pro']);
  assert.deepEqual(result.details.map(model => model.id), ['deepseek-flash', 'deepseek-v4-pro']);
  assert.equal(bridge.calls.at(-1).path, '/models');
  assert.equal(bridge.calls.at(-1).provider, DEEPSEEK);
});
