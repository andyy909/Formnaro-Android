const {mkdtempSync, realpathSync, rmSync} = require('node:fs');
const {tmpdir} = require('node:os');
const path = require('node:path');

if (!process.versions.electron) {
  const {spawnSync} = require('node:child_process');
  const profile = mkdtempSync(path.join(tmpdir(), 'formnaro-renderer-tests-'));
  try {
    const runner = spawnSync(require('electron'), [__filename], {
      stdio: 'inherit',
      env: {...process.env, FORMNARO_RENDERER_TEST_PROFILE: profile},
      timeout: 180_000,
      windowsHide: true,
    });
    if (runner.error) throw runner.error;
    process.exitCode = runner.status ?? 1;
  } finally {
    rmSync(profile, {recursive: true, force: true, maxRetries: 5, retryDelay: 200});
  }
  return;
}

const {app, BrowserWindow} = require('electron');
const profile = process.env.FORMNARO_RENDERER_TEST_PROFILE;
if (!profile) throw Error('Use node to launch the Android renderer tests.');
app.setPath('userData', profile);
app.setPath('sessionData', profile);
app.on('window-all-closed', () => {});
const page = '/__formnaro_renderer_test';
// Match Vite's resolved asset paths when a Windows junction points to another drive.
const root = realpathSync.native(path.resolve(__dirname, '../..'));

async function run() {
  const {createServer} = await import('vite');
  const server = await createServer({
    root,
    configFile: false,
    cacheDir: path.join(profile, 'vite'),
    optimizeDeps: {
      entries: ['mini/tests/tablet-sketch-browser.js', 'mini/tests/tablet-agent-chat-browser.js', 'mini/src/tablet-sketch-worker.js', 'mini/tests/tablet-hidden-edges-browser.js'],
    },
    server: {host: '127.0.0.1', port: 0, hmr: false, watch: null},
    plugins: [{
      name: 'android-renderer-test-page',
      configureServer({middlewares}) {
        middlewares.use(page, (_request, response) => {
          response.setHeader('Content-Type', 'text/html; charset=utf-8');
          response.end('<!doctype html><meta charset="utf-8"><div id="viewport"><canvas></canvas></div>');
        });
      },
    }],
  });
  let window;
  try {
    await server.listen();
    window = new BrowserWindow({show: false, width: 1280, height: 800, webPreferences: {backgroundThrottling: false}});
    const {port} = server.httpServer.address();
    await window.loadURL('http://127.0.0.1:' + port + page);
    // A hosted Windows desktop may clamp the hidden window to phone layout.
    // The toolbar drag tests require the full tablet grid.
    const protocol = window.webContents.debugger;
    protocol.attach();
    await protocol.sendCommand('Emulation.setDeviceMetricsOverride', {width: 1280, height: 744, deviceScaleFactor: 1, mobile: false});
    const results = await window.webContents.executeJavaScript(
      `(async () => {
        const {runSketchTests} = await import('/mini/tests/tablet-sketch-browser.js');
        const {runAgentChatTests} = await import('/mini/tests/tablet-agent-chat-browser.js');
        const {runTabletAlignMarkerTests} = await import('/mini/tests/tablet-align-markers-browser.js');
        return [...await runSketchTests(), ...await runAgentChatTests(), ...runTabletAlignMarkerTests()];
      })()`,
    );
    await window.loadURL('http://127.0.0.1:' + port + page);
    results.push(...await window.webContents.executeJavaScript(
      "import('/mini/tests/tablet-hidden-edges-browser.js').then(m => m.checkHiddenEdges())",
    ));
    for (const [width, height] of [[1318, 752], [1280, 744], [900, 700], [900, 440], [390, 820]]) {
      await window.loadURL('http://127.0.0.1:' + port + page);
      await protocol.sendCommand('Emulation.setDeviceMetricsOverride', {width, height, deviceScaleFactor: 1, mobile: false});
      results.push(await window.webContents.executeJavaScript(
        `import('/mini/tests/tablet-sketch-browser.js').then(({checkSketchToolbarPosition}) =>
          checkSketchToolbarPosition(${width}, ${height}))`,
      ));
    }
    for (const result of results) {
      console.log((result.error ? 'FAIL ' : 'PASS ') + result.name);
      if (result.error) console.error(result.error);
    }
    console.log(results.filter(result => !result.error).length + '/' + results.length + ' Chromium checks passed');
    return results.some(result => result.error) ? 1 : 0;
  } finally {
    window?.destroy();
    await server.close();
  }
}

const deadline = setTimeout(() => {
  console.error('Timed out running Android renderer tests');
  app.exit(1);
}, 120_000);

app.whenReady().then(run).then(code => {
  clearTimeout(deadline);
  app.exit(code);
}, error => {
  clearTimeout(deadline);
  console.error(error);
  app.exit(1);
});
