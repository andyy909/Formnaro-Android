import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isAppPage, settleReply } from '../scripts/android-webview-qa.mjs';
import { createCadCommandRouter } from '../../src/cad-command-router.js';
import { createCadProject } from '../../src/cad-project.js';

test('WebView checks match the local app origin and entry page', () => {
  const app = 'https://appassets.androidplatform.net/assets/index.html';
  assert.ok(isAppPage({url:app}));
  assert.ok(isAppPage({url:app + '?test=1#sketch'}));
  for (const url of [null, '', 'about:blank', app.replace('https:', 'http:'),
    app.replace('.net/', '.net.invalid/'), app.replace('.net/', '.net:1234/'),
    'https://example.invalid/?url=' + app, app.replace('index.html', 'other.html')])
    assert.equal(isAppPage({url}), false);
});

test('WebView replies settle each matching numeric request only once', () => {
  const seen = [];
  const request = {resolve: value => seen.push(value), reject: error => seen.push(error.message)};
  const pending = new Map([[1,request], [2,request]]);
  for (const id of ['1', null, 3, 0, 1.5]) settleReply(pending, {id});
  assert.equal(pending.size, 2);
  settleReply(pending, {id:1, result:42});
  settleReply(pending, {id:1, result:99});
  settleReply(pending, {id:2, error:{message:'unavailable'}});
  assert.deepEqual(seen, [42, '{"message":"unavailable"}']);
  assert.equal(pending.size, 0);
});

test('CAD tool dispatch accepts only the native preview operations', async () => {
  const router = createCadCommandRouter({oc:{}, service:{worldShape(){}}});
  const run = name => router.run(createCadProject(), {kind:'tool', name, options:{}});
  for (const name of ['bounds', 'toString', 'unknown', null])
    await assert.rejects(run(name), {code:'INVALID_COMMAND'});
  await assert.rejects(run('previewWorkplane'), {code:'NO_CAD_HIT'});
});
