import {createTabletAgentChat} from '../src/tablet-agent-chat.js';

function assert(condition, message) {
  if (!condition) throw Error(message);
}

async function until(predicate, message) {
  const deadline = performance.now() + 3000;
  while (performance.now() < deadline) {
    if (predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  throw Error(message);
}

function chatState(extra = {}) {
  return {ok: true, chat: {
    ready: true, project: 'Prüfplatte', provider: 'Provider', model: 'Modell', entries: [],
    ...extra,
  }};
}

function mount(bridge, actions = {}) {
  const opener = document.createElement('button');
  document.body.append(opener);
  const widget = createTabletAgentChat({
    bridge: {pcTransferConnection: async () => ({ok: true}), ...bridge},
    openConnection: async () => {},
    openWorkshop: async () => {},
    ...actions,
  });
  const open = () => widget.open(opener);
  open();
  const root = document.getElementById('tablet-agent-chat');
  const get = selector => root.querySelector(selector);
  const prompt = get('textarea');
  return {
    root, opener, open, prompt, get,
    log: get('[role=log]'), target: get('[data-target]'), status: get('[data-status]'),
    send: get('[type=submit]'), cancel: get('[data-cancel]'),
    write(text) {
      prompt.value = text;
      prompt.dispatchEvent(new Event('input', {bubbles: true}));
    },
    cleanup() {
      widget.closeIn();
      root.remove();
      opener.remove();
    },
  };
}

export async function runAgentChatTests() {
  const results = [];
  const test = async (name, run) => {
    let ui;
    try {
      await run((bridge, actions) => (ui = mount(bridge, actions)));
      results.push({name});
    } catch (error) {
      results.push({name, error: error.stack ?? error.message});
    } finally {
      ui?.cleanup();
    }
  };

  await test('Agent chat reconnects via PC settings and restores draft and remote transcript', async mountChat => {
    let connected = false;
    let connectionChecks = 0;
    const ui = mountChat({
      pcTransferConnection: async () => { connectionChecks++; return {ok: connected}; },
      pcTransferAgent: async () => connected
        ? chatState({entries: [{kind: 'assistant', text: 'Verlauf vom PC'}]})
        : {ok: false, error: 'PC getrennt'},
    }, {openConnection: async () => { connected = true; }});
    ui.write('Entwurf bleibt');
    await until(() => ui.status.textContent === 'PC getrennt', 'Connection failure was not reported');
    assert(ui.send.disabled && !ui.log.children.length, 'Disconnected chat still allows sending or shows a transcript');
    await ui.get('[data-connect]').onclick();
    assert(ui.root.hidden && ui.opener.getAttribute('aria-expanded') === 'false', 'PC settings did not close the chat');
    ui.open();
    await until(() => ui.log.textContent.includes('Verlauf vom PC'), 'Reconnect did not restore remote transcript');
    assert(connectionChecks === 2, 'PC connection was not checked on both opens');
    assert(!ui.send.disabled && ui.prompt.value === 'Entwurf bleibt' && !ui.status.textContent, 'Reconnect lost draft or retained error state');
  });

  await test('Agent chat keeps failed draft and reuses its request ID until accepted', async mountChat => {
    const commands = [];
    const ui = mountChat({
      pcTransferAgent: async input => {
        if (!input) return chatState();
        commands.push({...input});
        return commands.length === 1 ? {ok: false, error: 'Antwort wurde verloren'} : chatState({accepted: true});
      },
    });
    ui.write('  Bitte prüfen  ');
    await until(() => !ui.send.disabled, 'Send did not become available');
    ui.send.click();
    await until(() => ui.status.textContent === 'Antwort wurde verloren' && !ui.send.disabled, 'Failure did not allow retry');
    assert(ui.prompt.value === '  Bitte prüfen  ', 'Send failure changed the draft');
    ui.send.click();
    await until(() => !ui.prompt.value, 'Accepted retry did not clear the draft');
    assert(commands.length === 2 && commands[0].action === 'send' && commands[0].prompt === 'Bitte prüfen', 'Unexpected send payload');
    assert(commands[0].requestId && commands[0].requestId === commands[1].requestId, 'Retry changed the request ID');
  });

  await test('Agent chat preserves edits made while a send is in flight', async mountChat => {
    let accept;
    const pending = new Promise(resolve => { accept = resolve; });
    const ui = mountChat({pcTransferAgent: async input => input ? pending : chatState()});
    try {
      ui.write('Erste Nachricht');
      await until(() => !ui.send.disabled, 'Send did not become available');
      ui.send.click();
      assert(ui.send.disabled, 'A send in flight did not disable duplicate submission');
      ui.write('Nächster Entwurf');
      accept(chatState({accepted: true}));
      await until(() => !ui.send.disabled, 'Did not return to ready state after send');
      assert(ui.prompt.value === 'Nächster Entwurf', 'Accepted earlier send cleared a newer draft');
    } finally {
      accept(chatState({accepted: true}));
    }
  });

  await test('Agent chat discards a response from before the window was closed and reopened', async mountChat => {
    let completeOldRead, completeNewRead;
    let reads = 0;
    const oldRead = new Promise(resolve => { completeOldRead = resolve; });
    const newRead = new Promise(resolve => { completeNewRead = resolve; });
    const ui = mountChat({pcTransferAgent: async () => {
      reads++;
      return reads === 1 ? oldRead : newRead;
    }});
    try {
      await until(() => reads === 1, 'Initial poll did not start');
      ui.get('[data-close]').click();
      assert(ui.root.hidden && document.activeElement === ui.opener, 'Closing did not return focus to the opener');
      ui.open();
      completeOldRead(chatState({project: 'Altes Projekt', entries: [{kind: 'notice', text: 'Veralteter Verlauf'}]}));
      await until(() => reads >= 2, 'Reopened chat did not request current state');
      assert(ui.target.textContent === 'Formnaro am PC' && !ui.log.children.length, 'Old poll was rendered while the new poll was pending');
      completeNewRead(chatState({project: 'Neues Projekt', entries: [
        {kind: 'assistant', text: '<strong>Text vom neuen PC</strong>'},
      ]}));
      await until(() => ui.log.children.length, 'Current reply did not reach the transcript');
      assert(ui.target.textContent.startsWith('Neues Projekt'), 'Current response did not update the target');
      assert(ui.log.querySelector('p')?.textContent === '<strong>Text vom neuen PC</strong>', 'Reply was not rendered as text');
      assert(!ui.log.querySelector('p strong'), 'Reply content was inserted as markup');
    } finally {
      completeOldRead(chatState());
      completeNewRead(chatState());
    }
  });

  await test('Agent chat cancels the active PC request and enables the pending draft once ready', async mountChat => {
    let active = true;
    let cancelRequest;
    const ui = mountChat({pcTransferAgent: async input => {
      if (input) {
        cancelRequest = {...input};
        active = false;
        return chatState();
      }
      return chatState({busy: active, canCancel: active, requestId: 'active-on-pc'});
    }});
    ui.write('Entwurf nach Abbruch');
    await until(() => !ui.cancel.hidden, 'Cancel did not become available');
    assert(ui.send.disabled && ui.status.textContent.includes('arbeitet'), 'Busy state did not prevent sending');
    ui.cancel.click();
    await until(() => ui.cancel.hidden && !ui.send.disabled, 'Ready state did not return after cancellation');
    assert(cancelRequest?.action === 'cancel' && cancelRequest.requestId === 'active-on-pc', 'Wrong request was canceled');
    assert(ui.prompt.value === 'Entwurf nach Abbruch', 'Cancel cleared the draft');
  });

  return results;
}
