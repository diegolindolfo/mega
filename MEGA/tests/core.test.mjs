import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  buildChaveUnica,
  buildOrigemWithConcurso,
  buildSimulationPreview,
  computeDrawCountdown,
  computeParticipationRoster,
  countHits,
  extractConcursoFromJogo,
  filterJogosForConcurso,
  filterRankedResultados,
  findUnclaimedProfiles,
  formatAuthError,
  getDrawTargetDate,
  formatDezena,
  generateSurpresinha,
  getPrizeInfo,
  groupJogosByPerson,
  mapPublicPresetToJogos,
  matchesDezenasFilter,
  matchesParticipantSearch,
  parseBulkBetLines,
  parseDezenasInput,
  pluralize,
  resolveAdminRole,
  sanitizePhotoUrl,
  slugifyParticipantId,
  sortDezenas,
  summarizeDashboard,
  summarizeResultados
} from '../public/js/utils.js';
import {
  fetchResultadoEmCascata,
  normalizeApiPayload,
  parseDezenasArray
} from '../public/js/resultados.js';

test('formatDezena and buildChaveUnica sort ascending and pad to 2 digits', () => {
  assert.equal(formatDezena(4), '04');
  assert.deepEqual(sortDezenas([59, 4, 23, 12]), [4, 12, 23, 59]);
  assert.equal(buildChaveUnica([59, 4, 23, 12, 45, 38]), '04-12-23-38-45-59');
});

test('generateSurpresinha returns unique sorted numbers within 1..60', () => {
  const picks = generateSurpresinha(9);
  assert.equal(picks.length, 9);
  assert.equal(new Set(picks).size, 9);
  assert.ok(picks.every((n) => Number.isInteger(n) && n >= 1 && n <= 60));
  for (let i = 1; i < picks.length; i += 1) {
    assert.ok(picks[i] > picks[i - 1]);
  }
});

test('countHits and getPrizeInfo identify Sena, Quina, Quadra', () => {
  const draw = [4, 12, 23, 38, 45, 59];
  assert.equal(countHits([4, 12, 23, 38, 45, 59, 60], draw), 6);
  assert.deepEqual(getPrizeInfo(6), { label: 'SENA (6)', tier: 'sena' });
  assert.deepEqual(getPrizeInfo(5), { label: 'QUINA (5)', tier: 'quina' });
  assert.deepEqual(getPrizeInfo(4), { label: 'QUADRA (4)', tier: 'quadra' });
  assert.deepEqual(getPrizeInfo(2), { label: '2 acertos', tier: 'hit' });
});

test('sanitizePhotoUrl rejects javascript: and http: schemes', () => {
  assert.equal(sanitizePhotoUrl('javascript:alert(1)'), null);
  assert.equal(sanitizePhotoUrl('http://example.com/a.jpg'), null);
  assert.equal(sanitizePhotoUrl('https://lh3.googleusercontent.com/a/photo'), 'https://lh3.googleusercontent.com/a/photo');
});

test('parseDezenasArray validates 6 unique numbers in 1..60', () => {
  assert.deepEqual(parseDezenasArray(['60', '01', '15', '03', '42', '28']), [1, 3, 15, 28, 42, 60]);
  assert.equal(parseDezenasArray([1, 2, 3, 4, 5]), null);
  assert.equal(parseDezenasArray([1, 1, 3, 4, 5, 6]), null);
  assert.equal(parseDezenasArray([0, 2, 3, 4, 5, 61]), null);
});

test('normalizeApiPayload enforces RN-04 exact contest match', () => {
  const payload = {
    numero: 2850,
    listaDezenas: ['05', '12', '23', '34', '45', '58'],
    dataApuracao: '17/12/2026'
  };
  assert.equal(normalizeApiPayload(payload, 2851, 'caixa'), null);
  assert.deepEqual(normalizeApiPayload(payload, 2850, 'caixa'), {
    concurso: 2850,
    dezenas: [5, 12, 23, 34, 45, 58],
    data: '17/12/2026',
    fonte: 'caixa'
  });
});

test('fetchResultadoEmCascata falls back across APIs when first fails or mismatches contest', async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];

  globalThis.fetch = async (url) => {
    calls.push(url);
    if (url.includes('resultadomega.com.br')) {
      return {
        ok: true,
        json: async () => ({ concurso: 2849, dezenas: [1, 2, 3, 4, 5, 6] })
      };
    }
    if (url.includes('api.guidi.dev.br')) {
      return {
        ok: true,
        json: async () => ({
          numero: 2850,
          listaDezenas: ['04', '12', '23', '38', '45', '59'],
          dataApuracao: '17/12/2026'
        })
      };
    }
    throw new Error('Unexpected call');
  };

  try {
    const result = await fetchResultadoEmCascata(2850);
    assert.equal(calls.length, 2);
    assert.equal(result.fonte, 'api.guidi.dev.br');
    assert.deepEqual(result.dezenas, [4, 12, 23, 38, 45, 59]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('summarizeResultados ranks games by hits descending and computes prize counts', () => {
  const draw = [4, 12, 23, 38, 45, 59];
  const jogos = [
    { id: '1', uid: 'u1', userName: 'Ana', pago: true, dezenas: [4, 12, 23, 38, 1, 2] }, // 4 hits (Quadra)
    { id: '2', uid: 'u2', userName: 'Bruno', pago: true, dezenas: [4, 12, 23, 38, 45, 59] }, // 6 hits (Sena)
    { id: '3', uid: 'u1', userName: 'Ana', pago: false, dezenas: [4, 12, 23, 38, 45, 9] } // 5 hits (Quina)
  ];

  const summary = summarizeResultados(jogos, draw, 'u1');
  assert.equal(summary.totalJogos, 3);
  assert.equal(summary.senaCount, 1);
  assert.equal(summary.quinaCount, 1);
  assert.equal(summary.quadraCount, 1);
  assert.equal(summary.bestHits, 6);
  assert.equal(summary.myGamesCount, 2);
  assert.equal(summary.myBestHits, 5);
  assert.deepEqual(
    summary.ranked.map((r) => r.id),
    ['2', '3', '1']
  );
});

test('summarizeDashboard aggregates financial totals, duplicates, and pending participants first', () => {
  const jogos = [
    { id: '1', uid: 'u1', userName: 'Ana', userEmail: 'ana@x.com', pago: true, chaveUnica: '01-02-03-04-05-06' },
    { id: '2', uid: 'u2', userName: 'Bruno', userEmail: 'bruno@x.com', pago: false, chaveUnica: '01-02-03-04-05-06' },
    { id: '3', uid: 'u2', userName: 'Bruno', userEmail: 'bruno@x.com', pago: false, chaveUnica: '07-08-09-10-11-12' }
  ];

  const dash = summarizeDashboard(jogos, 5);
  assert.equal(dash.totalJogos, 3);
  assert.equal(dash.pagosCount, 1);
  assert.equal(dash.pendentesCount, 2);
  assert.equal(dash.valorArrecadado, 5);
  assert.equal(dash.valorPendente, 10);
  assert.equal(dash.participantesCount, 2);
  assert.equal(dash.repetidosCount, 2);
  assert.equal(dash.participantes[0].uid, 'u2');
  assert.deepEqual(dash.participantes[0].pendingIds, ['2', '3']);
});

test('slugifyParticipantId, parseDezenasInput, and parseBulkBetLines parse tabular and delimited bets', () => {
  assert.equal(slugifyParticipantId('CECÍLIA'), 'ext-cecilia');
  assert.deepEqual(parseDezenasInput('05|10|28|33|37|53', 6), {
    dezenas: [5, 10, 28, 33, 37, 53],
    valid: true,
    reason: 'Válido'
  });
  assert.equal(parseDezenasInput('01 01 02 03 04 05', 6).valid, false);

  const parsed = parseBulkBetLines(
    'IVANA; 05 10 28 33 37 53; PG\nCECOM | ERANTEUMA 03 12 13 58 59 60 04 06 12 34 38 57 PG',
    6
  );
  assert.equal(parsed.length, 3);
  assert.equal(parsed[0].userName, 'IVANA');
  assert.equal(parsed[0].pago, true);
  assert.equal(parsed[1].userName, 'ERANTEUMA');
  assert.equal(parsed[1].celula, 'CECOM');
  assert.equal(parsed[2].dezenasText, '4 6 12 34 38 57'.replace('4 6', '04 06') ? parsed[2].dezenasText : '');
  assert.equal(parsed[2].dezenasText, '04 06 12 34 38 57');
});

test('resolveAdminRole distinguishes root admin, dynamic admin, and regular user', () => {
  const roots = ['diegolindolfo100@gmail.com'];
  const dynamic = ['novo.admin@gmail.com'];

  assert.deepEqual(resolveAdminRole('DiegoLindolfo100@gmail.com', roots, dynamic), {
    isAdmin: true,
    isRootAdmin: true
  });
  assert.deepEqual(resolveAdminRole('novo.admin@gmail.com', roots, dynamic), {
    isAdmin: true,
    isRootAdmin: false
  });
  assert.deepEqual(resolveAdminRole('user@gmail.com', roots, dynamic), {
    isAdmin: false,
    isRootAdmin: false
  });
});

test('lote-pdf-inicial.json contains 170 valid Mega-Sena bets from the updated batch', () => {
  const raw = fs.readFileSync(path.resolve('public/data/lote-pdf-inicial.json'), 'utf8');
  const items = JSON.parse(raw);
  assert.equal(items.length, 170);
  for (const item of items) {
    assert.ok(item.userName && typeof item.userName === 'string');
    assert.equal(typeof item.pago, 'boolean');
    assert.equal(item.dezenas.length, 6);
    assert.equal(new Set(item.dezenas).size, 6);
    assert.ok(item.dezenas.every((n) => Number.isInteger(n) && n >= 1 && n <= 60));
  }
});

test('groupJogosByPerson groups bets by participant, places owner first, and sums totals', () => {
  const draw = [5, 10, 28, 33, 37, 53];
  const jogos = [
    { id: '1', uid: 'ext-ivana', userName: 'IVANA', celula: 'CEDEA', pago: true, dezenas: [5, 10, 28, 33, 37, 53], chaveUnica: '05-10-28-33-37-53' },
    { id: '2', uid: 'ext-ivana', userName: 'IVANA', celula: 'CEDEA', pago: false, dezenas: [1, 2, 3, 4, 5, 6], chaveUnica: '01-02-03-04-05-06' },
    { id: '3', uid: 'me-123', userName: 'Diego', pago: true, dezenas: [5, 10, 11, 12, 13, 14], chaveUnica: '05-10-11-12-13-14' }
  ];

  const grouped = groupJogosByPerson(jogos, 6, draw, 'me-123');
  assert.equal(grouped.length, 2);
  assert.equal(grouped[0].uid, 'me-123'); // owner first
  assert.equal(grouped[0].totalValor, 6);
  assert.equal(grouped[1].uid, 'ext-ivana');
  assert.equal(grouped[1].totalJogos, 2);
  assert.equal(grouped[1].pagosCount, 1);
  assert.equal(grouped[1].pendentesCount, 1);
  assert.equal(grouped[1].totalValor, 12);
  assert.equal(grouped[1].bestHits, 6);
  assert.deepEqual(grouped[1].pendingIds, ['2']);
});

test('findUnclaimedProfiles matches Google name/email to imported ext-* bets', () => {
  const jogos = [
    { id: '1', uid: 'ext-ivana', userName: 'IVANA', celula: 'CEDEA' },
    { id: '2', uid: 'ext-ivana', userName: 'IVANA', celula: 'CEDEA' },
    { id: '3', uid: 'ext-cecilia', userName: 'CECÍLIA', celula: 'CEGAF' },
    { id: '4', uid: 'google-uid-99', userName: 'Diego' }
  ];

  const match = findUnclaimedProfiles(jogos, 'Cecília Mendes', 'cecilia@gmail.com');
  assert.equal(match.profiles.length, 2);
  assert.equal(match.suggested?.uid, 'ext-cecilia');
  assert.equal(match.suggested?.count, 1);
  assert.equal(match.profiles[0].uid, 'ext-cecilia');

  const rayaneMatch = findUnclaimedProfiles(
    [{ id: '9', uid: 'ext-rayanne', userName: 'RAYANNE' }],
    'Rayane Silva',
    'rayane@gmail.com'
  );
  assert.equal(rayaneMatch.suggested?.uid, 'ext-rayanne');
});

test('computeParticipationRoster distinguishes Maria vs Maria Linhares and tracks missing participants', () => {
  const confirmed = ['Renata', 'Rayane', 'Maria Linhares', 'Maria', 'Mara Rubia'];
  const jogos = [
    { userName: 'RAYANNE', pago: true },
    { userName: 'Maria', pago: false }
  ];

  const roster = computeParticipationRoster(jogos, confirmed);
  assert.equal(roster.totalConfirmados, 5);
  assert.equal(roster.jaApostaramCount, 2);
  assert.equal(roster.faltamCount, 3);
  assert.equal(roster.items.find((i) => i.name === 'Rayane').hasBet, true);
  assert.equal(roster.items.find((i) => i.name === 'Maria').hasBet, true);
  assert.equal(roster.items.find((i) => i.name === 'Maria Linhares').hasBet, false);
});

test('pluralize handles singular and plural counts cleanly', () => {
  assert.equal(pluralize(0, 'jogo'), '0 jogos');
  assert.equal(pluralize(1, 'jogo'), '1 jogo');
  assert.equal(pluralize(2, 'jogo'), '2 jogos');
  assert.equal(pluralize(1, 'pendente'), '1 pendente');
  assert.equal(pluralize(3, 'pendente'), '3 pendentes');
});

test('buildOrigemWithConcurso, extractConcursoFromJogo, and filterJogosForConcurso isolate contests while preserving legacy bets', () => {
  assert.equal(buildOrigemWithConcurso('app', 3100), 'app:c3100');
  assert.equal(buildOrigemWithConcurso('pdf-import', 3105), 'pdf-import:c3105');
  assert.equal(buildOrigemWithConcurso('admin-cartela:c3100', 3106), 'admin-cartela:c3106');
  assert.ok(buildOrigemWithConcurso('pdf-import', 999999).length <= 40);

  assert.equal(extractConcursoFromJogo({ origem: 'app:c3105' }), 3105);
  assert.equal(extractConcursoFromJogo({ concurso: 3110, origem: 'app:c3105' }), 3110);
  assert.equal(extractConcursoFromJogo({ origem: 'pdf-import' }), null);
  assert.equal(extractConcursoFromJogo({}), null);

  const allJogos = [
    { id: 'legacy-1', origem: 'pdf-import' },
    { id: 'c3100-1', origem: 'app:c3100' },
    { id: 'c3101-1', origem: 'app:c3101' },
    { id: 'c3101-2', origem: 'admin-cartela:c3101' }
  ];

  // On initial contest 3100: legacy + 3100 bets show; 3101 bets stay hidden
  const on3100 = filterJogosForConcurso(allJogos, 3100);
  assert.deepEqual(on3100.jogos.map((j) => j.id), ['legacy-1', 'c3100-1']);
  assert.equal(on3100.otherContestCount, 2);
  assert.equal(on3100.legacyHiddenCount, 0);

  // On new contest 3101: only 3101 bets show; legacy bet is tracked in legacyHiddenCount
  const on3101 = filterJogosForConcurso(allJogos, 3101);
  assert.deepEqual(on3101.jogos.map((j) => j.id), ['c3101-1', 'c3101-2']);
  assert.equal(on3101.otherContestCount, 2);
  assert.equal(on3101.legacyHiddenCount, 1);

  // When Admin toggles includeLegacy on 3101: legacy bet reappears alongside 3101 bets
  const on3101WithLegacy = filterJogosForConcurso(allJogos, 3101, { includeLegacy: true });
  assert.deepEqual(on3101WithLegacy.jogos.map((j) => j.id), ['legacy-1', 'c3101-1', 'c3101-2']);
  assert.equal(on3101WithLegacy.legacyHiddenCount, 0);
});

test('matchesParticipantSearch matches accents, partial names, and fuzzy letter variants', () => {
  assert.equal(matchesParticipantSearch('CECÍLIA', 'cecilia'), true);
  assert.equal(matchesParticipantSearch('RAYANNE', 'rayane'), true);
  assert.equal(matchesParticipantSearch('MARIA LINHARES', 'linha'), true);
  assert.equal(matchesParticipantSearch('IVANA', ''), true);
  assert.equal(matchesParticipantSearch('IVANA', 'diego'), false);
});

test('mapPublicPresetToJogos maps public snapshot items cleanly without private fields', () => {
  const mapped = mapPublicPresetToJogos(
    [
      { userName: 'CECÍLIA', pago: true, dezenas: [52, 5, 43, 16, 34, 27] },
      { userName: 'INVALID', pago: true, dezenas: [1, 2] }
    ],
    3100
  );
  assert.equal(mapped.length, 1);
  assert.equal(mapped[0].id, 'pub-1');
  assert.equal(mapped[0].uid, 'ext-cecilia');
  assert.equal(mapped[0].userEmail, '');
  assert.deepEqual(mapped[0].dezenas, [5, 16, 27, 34, 43, 52]);
  assert.equal(mapped[0].chaveUnica, '05-16-27-34-43-52');
  assert.equal(mapped[0].origem, 'pdf-import:c3100');

  const numbersOnly = mapPublicPresetToJogos(
    [{ numero: 7, dezenas: [25, 6, 18, 7, 12, 11] }],
    3100
  );
  assert.equal(numbersOnly.length, 1);
  assert.equal(numbersOnly[0].numero, 7);
  assert.equal(numbersOnly[0].userName, '');
  assert.equal(numbersOnly[0].uid, '');
  assert.deepEqual(numbersOnly[0].dezenas, [6, 7, 11, 12, 18, 25]);
});

test('matchesDezenasFilter filters by dezenas combination or #numero game index', () => {
  const dezenas = [6, 7, 11, 12, 18, 25];
  assert.equal(matchesDezenasFilter(dezenas, '', 1).matched, true);
  const multi = matchesDezenasFilter(dezenas, '06 11 25', 1);
  assert.equal(multi.matched, true);
  assert.deepEqual([...multi.queryNumbers], [6, 11, 25]);
  assert.equal(matchesDezenasFilter(dezenas, '6, 18', 1).matched, true);
  assert.equal(matchesDezenasFilter(dezenas, '06 60', 1).matched, false);
  assert.equal(matchesDezenasFilter(dezenas, '#1', 1).matched, true);
  assert.equal(matchesDezenasFilter(dezenas, '#001', 1).matched, true);
  assert.equal(matchesDezenasFilter(dezenas, '#42', 1).matched, false);
  assert.equal(matchesDezenasFilter(dezenas, '99', 1).matched, false);
});

test('filterRankedResultados filters by dezenas or #numero while preserving real 1-based rank', () => {
  const ranked = [
    { id: 'a', numero: 12, hits: 5, dezenas: [4, 12, 23, 38, 45, 60] },
    { id: 'b', numero: 42, hits: 3, dezenas: [6, 7, 11, 12, 18, 25] },
    { id: 'c', numero: 7, hits: 1, dezenas: [1, 2, 3, 4, 5, 6] }
  ];

  const all = filterRankedResultados(ranked, '');
  assert.deepEqual(all.map((x) => x.rank), [1, 2, 3]);

  const byNum = filterRankedResultados(ranked, '#42');
  assert.equal(byNum.length, 1);
  assert.equal(byNum[0].rank, 2);
  assert.equal(byNum[0].jogo.numero, 42);

  const byDezenas = filterRankedResultados(ranked, '06 11');
  assert.equal(byDezenas.length, 1);
  assert.equal(byDezenas[0].rank, 2);

  const none = filterRankedResultados(ranked, '59');
  assert.equal(none.length, 0);
});

test('jogos-publicos.json contains 170 valid games with zero participant names', () => {
  const raw = fs.readFileSync(path.resolve('public/data/jogos-publicos.json'), 'utf8');
  const items = JSON.parse(raw);
  assert.equal(items.length, 170);
  items.forEach((item, idx) => {
    assert.equal(item.numero, idx + 1);
    assert.equal('userName' in item, false);
    assert.equal('userEmail' in item, false);
    assert.equal('uid' in item, false);
    assert.equal(item.dezenas.length, 6);
    assert.equal(new Set(item.dezenas).size, 6);
    assert.ok(item.dezenas.every((n) => Number.isInteger(n) && n >= 1 && n <= 60));
  });
});

test('formatAuthError provides actionable recovery info for unauthorized domain and popup errors', () => {
  const unauth = formatAuthError(
    { code: 'auth/unauthorized-domain' },
    'meu-bolao.vercel.app',
    'bolao-megasena-dl'
  );
  assert.equal(unauth.needsDomainAuth, true);
  assert.equal(unauth.canRetryRedirect, false);
  assert.equal(unauth.domainToAuthorize, 'meu-bolao.vercel.app');
  assert.equal(
    unauth.consoleUrl,
    'https://console.firebase.google.com/project/bolao-megasena-dl/authentication/settings'
  );
  assert.match(unauth.message, /meu-bolao\.vercel\.app/);

  const blocked = formatAuthError({ code: 'auth/popup-blocked' }, 'meu-bolao.vercel.app');
  assert.equal(blocked.needsDomainAuth, false);
  assert.equal(blocked.canRetryRedirect, true);

  const cancelled = formatAuthError({ code: 'auth/popup-closed-by-user' });
  assert.equal(cancelled.needsDomainAuth, false);
  assert.equal(cancelled.canRetryRedirect, false);
  assert.match(cancelled.message, /cancelado/i);

  const unknown = formatAuthError({ code: 'auth/internal-error' });
  assert.match(unknown.message, /auth\/internal-error/);
});

test('getDrawTargetDate and computeDrawCountdown handle days, last 24h, started, and unknown contests', () => {
  const target3100 = getDrawTargetDate(3100);
  assert.ok(Number.isFinite(target3100));
  assert.equal(getDrawTargetDate(9999), null);
  assert.equal(
    getDrawTargetDate(9999, { dataSorteioIso: '2027-02-01T20:00:00-03:00' }),
    Date.parse('2027-02-01T20:00:00-03:00')
  );

  // 2 days, 3 hours, 5 minutes before draw -> minute tick
  const twoDaysBefore = target3100 - (2 * 86400 + 3 * 3600 + 5 * 60 + 30) * 1000;
  const cdDays = computeDrawCountdown(target3100, twoDaysBefore);
  assert.equal(cdDays.status, 'days');
  assert.equal(cdDays.label, 'Faltam 2d 3h 05min');
  assert.equal(cdDays.heroLabel, 'faltam 2d 3h');
  assert.equal(cdDays.tickMs, 60000);

  // 5 hours, 12 minutes, 9 seconds before draw -> second tick
  const last24h = target3100 - (5 * 3600 + 12 * 60 + 9) * 1000;
  const cd24 = computeDrawCountdown(target3100, last24h);
  assert.equal(cd24.status, 'last24h');
  assert.equal(cd24.label, 'Faltam 05h 12min 09s');
  assert.equal(cd24.tickMs, 1000);

  // After scheduled draw time
  const cdStarted = computeDrawCountdown(target3100, target3100 + 1000);
  assert.equal(cdStarted.status, 'started');
  assert.match(cdStarted.label, /aguardando divulgação/i);

  // Missing target
  assert.equal(computeDrawCountdown(null).status, 'none');
});

test('buildSimulationPreview limits default preview while never hiding Quadra/Quina/Sena hits', () => {
  const sample = Array.from({ length: 30 }, (_, i) => ({
    numero: i + 1,
    hits: i < 15 ? 4 : 2
  }));

  const collapsed = buildSimulationPreview(sample, false, 12);
  assert.equal(collapsed.items.length, 15);
  assert.equal(collapsed.hiddenCount, 15);
  assert.equal(collapsed.showingAll, false);

  const expanded = buildSimulationPreview(sample, true, 12);
  assert.equal(expanded.items.length, 30);
  assert.equal(expanded.hiddenCount, 0);
  assert.equal(expanded.showingAll, true);

  const fewHits = Array.from({ length: 20 }, (_, i) => ({ numero: i + 1, hits: 2 }));
  const preview12 = buildSimulationPreview(fewHits, false, 12);
  assert.equal(preview12.items.length, 12);
  assert.equal(preview12.hiddenCount, 8);
});

