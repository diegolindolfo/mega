import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createApp } from './server.js';
import { sanitizeExtractedJogos, validateImagePayload } from './server-extract.js';

// Minimal valid 1x1 PNG buffer (67 bytes)
const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aRX0AAAAASUVORK5CYII=';

async function startTestServer(options = {}) {
  const app = createApp(options);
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
    assert.equal(items.length, 164);

    const spaRes = await fetch(`${srv.baseUrl}/resultados`);
    assert.equal(spaRes.status, 200);
    assert.match(await spaRes.text(), /Bolão Mega-Sena/);

    const missingAsset = await fetch(`${srv.baseUrl}/js/does-not-exist.js`);
    assert.equal(missingAsset.status, 404);

    const manifestRes = await fetch(`${srv.baseUrl}/manifest.webmanifest`);
    assert.equal(manifestRes.status, 200);
    assert.match(manifestRes.headers.get('content-type') || '', /application\/manifest\+json/);
    const manifest = await manifestRes.json();
    assert.equal(manifest.display, 'standalone');
    assert.ok(Array.isArray(manifest.icons) && manifest.icons.length >= 3);

    const swRes = await fetch(`${srv.baseUrl}/sw.js`);
    assert.equal(swRes.status, 200);
    assert.equal(swRes.headers.get('cache-control'), 'no-cache');

    const iconRes = await fetch(`${srv.baseUrl}/pwa-192x192.png`);
    assert.equal(iconRes.status, 200);
    assert.match(iconRes.headers.get('content-type') || '', /image\/png/);

    const pubJogosRes = await fetch(`${srv.baseUrl}/data/jogos-publicos.json`);
    assert.equal(pubJogosRes.status, 200);
    const pubJogos = await pubJogosRes.json();
    assert.equal(pubJogos.length, 164);
    assert.equal('userName' in pubJogos[0], false);

    const badContestRes = await fetch(`${srv.baseUrl}/api/resultado/abc`);
    assert.equal(badContestRes.status, 400);
  } finally {
    await srv.close();
  }
});

test('validateImagePayload accepts valid PNG and rejects bad MIME, null body, or spoofed magic bytes', () => {
  const ok = validateImagePayload({
    imageBase64: TINY_PNG_BASE64,
    mimeType: 'image/png',
    dezenasPorJogo: 6
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.dezenasPorJogo, 6);

  assert.equal(validateImagePayload(null).ok, false);
  assert.equal(
    validateImagePayload({ imageBase64: TINY_PNG_BASE64, mimeType: 'image/gif' }).ok,
    false
  );
  // PNG bytes pretending to be JPEG must fail magic-byte check
  assert.equal(
    validateImagePayload({ imageBase64: TINY_PNG_BASE64, mimeType: 'image/jpeg' }).ok,
    false
  );
  // Invalid dezenasPorJogo range
  assert.equal(
    validateImagePayload({
      imageBase64: TINY_PNG_BASE64,
      mimeType: 'image/png',
      dezenasPorJogo: 4
    }).ok,
    false
  );
});

test('sanitizeExtractedJogos sorts, deduplicates, and filters invalid Mega-Sena games', () => {
  const cleaned = sanitizeExtractedJogos(
    [
      { dezenas: [58, 4, 23, 12, 44, 35] },
      { dezenas: [4, 12, 23, 35, 44, 58] }, // duplicate of first
      { dezenas: [1, 2, 3, 4, 5] }, // too few
      { dezenas: [1, 2, 3, 4, 5, 61] }, // 61 out of range -> only 5 valid
      { dezenas: [7, 15, 22, 31, 48, 59] }
    ],
    6
  );

  assert.deepEqual(cleaned, [
    { dezenas: [4, 12, 23, 35, 44, 58], chaveUnica: '04-12-23-35-44-58' },
    { dezenas: [7, 15, 22, 31, 48, 59], chaveUnica: '07-15-22-31-48-59' }
  ]);
});

test('POST /api/extrair-jogo enforces auth, validates payload, and returns extracted games from Gemini', async () => {
  let receivedArgs = null;
  const mockAi = {
    interactions: {
      async create(args) {
        receivedArgs = args;
        return {
          output_text: JSON.stringify({
            jogos: [
              { dezenas: [33, 5, 28, 10, 53, 37] },
              { dezenas: [1, 8, 19, 27, 42, 60] }
            ],
            observacao: ''
          })
        };
      }
    }
  };

  const srv = await startTestServer({
    aiClient: mockAi,
    verifyToken: async (token) => {
      if (token !== 'valid-test-token') throw new Error('invalid');
      return { uid: 'u-1', email: 'teste@gmail.com' };
    }
  });

  try {
    // 1. Missing Authorization header -> 401
    const unauth = await fetch(`${srv.baseUrl}/api/extrair-jogo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ imageBase64: TINY_PNG_BASE64, mimeType: 'image/png' })
    });
    assert.equal(unauth.status, 401);

    // 2. Invalid token -> 401
    const badToken = await fetch(`${srv.baseUrl}/api/extrair-jogo`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer wrong-token'
      },
      body: JSON.stringify({ imageBase64: TINY_PNG_BASE64, mimeType: 'image/png' })
    });
    assert.equal(badToken.status, 401);

    // 3. Invalid image -> 400
    const badImg = await fetch(`${srv.baseUrl}/api/extrair-jogo`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid-test-token'
      },
      body: JSON.stringify({ imageBase64: 'not-an-image', mimeType: 'image/png' })
    });
    assert.equal(badImg.status, 400);

    // 4. Valid authenticated PNG -> 200 with sorted games
    const okRes = await fetch(`${srv.baseUrl}/api/extrair-jogo`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid-test-token'
      },
      body: JSON.stringify({
        imageBase64: TINY_PNG_BASE64,
        mimeType: 'image/png',
        dezenasPorJogo: 6
      })
    });
    assert.equal(okRes.status, 200);
    const body = await okRes.json();
    assert.deepEqual(body.jogos, [
      { dezenas: [5, 10, 28, 33, 37, 53], chaveUnica: '05-10-28-33-37-53' },
      { dezenas: [1, 8, 19, 27, 42, 60], chaveUnica: '01-08-19-27-42-60' }
    ]);
    assert.equal(receivedArgs.model, 'gemini-4-hydrogen');
    assert.equal(receivedArgs.store, false);
  } finally {
    await srv.close();
  }
});
