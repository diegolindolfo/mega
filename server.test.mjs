import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createApp } from './server.js';

async function startTestServer() {
  const app = createApp();
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => server.close(resolve))
  };
}

test('server serves index.html, static assets with no-cache, JSON data, SPA fallback, and 404 for missing assets', async () => {
  const srv = await startTestServer();
  try {
    const home = await fetch(`${srv.baseUrl}/`);
    assert.equal(home.status, 200);
    const html = await home.text();
    assert.match(html, /Bolão Mega-Sena/);

    const jsRes = await fetch(`${srv.baseUrl}/js/app.js`);
    assert.equal(jsRes.status, 200);
    assert.equal(jsRes.headers.get('cache-control'), 'no-cache');

    const jsonRes = await fetch(`${srv.baseUrl}/data/lote-pdf-inicial.json`);
    assert.equal(jsonRes.status, 200);
    const items = await jsonRes.json();
    assert.equal(items.length, 46);

    const spaRes = await fetch(`${srv.baseUrl}/resultados`);
    assert.equal(spaRes.status, 200);
    assert.match(await spaRes.text(), /Bolão Mega-Sena/);

    const missingAsset = await fetch(`${srv.baseUrl}/js/does-not-exist.js`);
    assert.equal(missingAsset.status, 404);
  } finally {
    await srv.close();
  }
});
