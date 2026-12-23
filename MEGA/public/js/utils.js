/**
 * Pure utility helpers and XSS-safe DOM builders for Bolão Mega-Sena.
 */

/**
 * Creates a DOM element safely using textContent (never innerHTML) to prevent XSS.
 * @param {string} tag
 * @param {object} [options]
 * @returns {HTMLElement}
 */
export function createEl(tag, options = {}) {
  const el = document.createElement(tag);
  if (options.className) el.className = options.className;
  if (options.text !== undefined && options.text !== null) el.textContent = String(options.text);
  if (options.id) el.id = options.id;
  if (options.type) el.type = options.type;
  if (options.attrs) {
    for (const [key, value] of Object.entries(options.attrs)) {
      if (value !== undefined && value !== null) {
        el.setAttribute(key, String(value));
      }
    }
  }
  if (options.dataset) {
    for (const [key, value] of Object.entries(options.dataset)) {
      if (value !== undefined && value !== null) {
        el.dataset[key] = String(value);
      }
    }
  }
  if (options.children) {
    for (const child of options.children) {
      if (child) el.appendChild(child);
    }
  }
  if (options.onClick) {
    el.addEventListener('click', options.onClick);
  }
  return el;
}

/**
 * Removes all child nodes from an element.
 * @param {HTMLElement} el
 */
export function clearChildren(el) {
  while (el.firstChild) {
    el.removeChild(el.firstChild);
  }
}

/**
 * Pads a Mega-Sena number to 2 digits (e.g., 4 -> "04").
 * @param {number|string} num
 * @returns {string}
 */
export function formatDezena(num) {
  return String(Number(num)).padStart(2, '0');
}

/**
 * Returns a new ascending-sorted array of integer numbers.
 * @param {Array<number|string>} dezenas
 * @returns {number[]}
 */
export function sortDezenas(dezenas) {
  return [...dezenas].map((n) => Number(n)).sort((a, b) => a - b);
}

/**
 * Builds canonical unique key for duplicate detection (e.g. "05-14-23-34-48-59").
 * @param {Array<number|string>} dezenas
 * @returns {string}
 */
export function buildChaveUnica(dezenas) {
  return sortDezenas(dezenas).map(formatDezena).join('-');
}

/**
 * Formats a numeric value in Brazilian Real (R$).
 * @param {number} value
 * @returns {string}
 */
export function formatCurrencyBRL(value) {
  const num = Number(value);
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL'
  }).format(Number.isFinite(num) ? num : 0);
}

/**
 * Formats a Date or Firestore Timestamp in pt-BR short date/time.
 * @param {Date|object|string|null} value
 * @returns {string}
 */
export function formatDateTimeBR(value) {
  if (!value) return 'Agora';
  const date = typeof value?.toDate === 'function' ? value.toDate() : new Date(value);
  if (Number.isNaN(date.getTime())) return 'Agora';
  return new Intl.DateTimeFormat('pt-BR', {
    dateStyle: 'short',
    timeStyle: 'short'
  }).format(date);
}

/**
 * Validates avatar photo URLs to permit only https:// origins.
 * @param {string|null|undefined} url
 * @returns {string|null}
 */
export function sanitizePhotoUrl(url) {
  if (typeof url !== 'string' || !url.trim()) return null;
  try {
    const parsed = new URL(url.trim());
    return parsed.protocol === 'https:' ? parsed.toString() : null;
  } catch {
    return null;
  }
}

/**
 * Copies text to clipboard with fallback for mobile browsers.
 * @param {string} text
 * @returns {Promise<boolean>}
 */
export async function copyToClipboard(text) {
  if (!text) return false;
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }

  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  textarea.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  document.body.removeChild(textarea);
  return ok;
}

/**
 * Generates `count` unique random numbers between 1 and 60 sorted ascending.
 * @param {number} count
 * @returns {number[]}
 */
export function generateSurpresinha(count) {
  const target = Math.max(6, Math.min(20, Number(count) || 6));
  const pool = Array.from({ length: 60 }, (_, idx) => idx + 1);
  for (let i = pool.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return sortDezenas(pool.slice(0, target));
}

/**
 * Counts matched numbers against official draw numbers.
 * @param {number[]} jogoDezenas
 * @param {number[]|null|undefined} resultadoDezenas
 * @returns {number}
 */
export function countHits(jogoDezenas, resultadoDezenas) {
  if (!Array.isArray(resultadoDezenas) || resultadoDezenas.length !== 6) return 0;
  const hitSet = new Set(resultadoDezenas.map(Number));
  return jogoDezenas.reduce((acc, n) => acc + (hitSet.has(Number(n)) ? 1 : 0), 0);
}

/**
 * Returns properly pluralized count phrase (e.g. "1 jogo" / "2 jogos").
 * @param {number} count
 * @param {string} singular
 * @param {string} [plural]
 * @returns {string}
 */
export function pluralize(count, singular, plural = `${singular}s`) {
  const n = Number(count) || 0;
  return `${n} ${n === 1 ? singular : plural}`;
}

/**
 * Returns semantic prize label and visual tier for a hit count.
 * @param {number} hits
 * @returns {{ label: string, tier: 'sena'|'quina'|'quadra'|'hit'|'none' }}
 */
export function getPrizeInfo(hits) {
  if (hits >= 6) return { label: 'SENA (6)', tier: 'sena' };
  if (hits === 5) return { label: 'QUINA (5)', tier: 'quina' };
  if (hits === 4) return { label: 'QUADRA (4)', tier: 'quadra' };
  if (hits > 0) return { label: pluralize(hits, 'acerto'), tier: 'hit' };
  return { label: '0 acertos', tier: 'none' };
}

/**
 * Extracts user initials when profile photo is absent.
 * @param {string} name
 * @returns {string}
 */
export function getInitials(name) {
  const parts = String(name || 'P').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'P';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

/**
 * Computes easy-to-read summary metrics and ranked list for the Resultados page.
 * @param {Array<object>} jogos
 * @param {number[]|null|undefined} resultadoDezenas
 * @param {string|null|undefined} currentUid
 * @returns {{
 *   totalJogos: number,
 *   senaCount: number,
 *   quinaCount: number,
 *   quadraCount: number,
 *   bestHits: number,
 *   myGamesCount: number,
 *   myBestHits: number,
 *   ranked: Array<object>
 * }}
 */
export function summarizeResultados(jogos, resultadoDezenas, currentUid) {
  const hasResult = Array.isArray(resultadoDezenas) && resultadoDezenas.length === 6;
  let senaCount = 0;
  let quinaCount = 0;
  let quadraCount = 0;
  let bestHits = 0;
  let myGamesCount = 0;
  let myBestHits = 0;

  const enriched = (jogos || []).map((jogo) => {
    const hits = hasResult ? countHits(jogo.dezenas || [], resultadoDezenas) : 0;
    const isMine = Boolean(currentUid && jogo.uid === currentUid);

    if (hasResult) {
      if (hits >= 6) senaCount += 1;
      else if (hits === 5) quinaCount += 1;
      else if (hits === 4) quadraCount += 1;
      if (hits > bestHits) bestHits = hits;
    }

    if (isMine) {
      myGamesCount += 1;
      if (hasResult && hits > myBestHits) myBestHits = hits;
    }

    return { ...jogo, hits, isMine };
  });

  const ranked = [...enriched].sort((a, b) => {
    if (b.hits !== a.hits) return b.hits - a.hits;
    if (Boolean(b.pago) !== Boolean(a.pago)) return Number(Boolean(b.pago)) - Number(Boolean(a.pago));
    return String(a.userName || '').localeCompare(String(b.userName || ''), 'pt-BR');
  });

  return {
    totalJogos: enriched.length,
    senaCount,
    quinaCount,
    quadraCount,
    bestHits,
    myGamesCount,
    myBestHits,
    ranked
  };
}

/**
 * Aggregates financial and participant metrics for the Admin Dashboard.
 * @param {Array<object>} jogos
 * @param {number} valorCota
 * @returns {{
 *   totalJogos: number,
 *   pagosCount: number,
 *   pendentesCount: number,
 *   valorArrecadado: number,
 *   valorPendente: number,
 *   valorTotal: number,
 *   participantesCount: number,
 *   repetidosCount: number,
 *   participantes: Array<object>
 * }}
 */
export function summarizeDashboard(jogos, valorCota) {
  const cota = Number(valorCota) || 0;
  const freqMap = new Map();
  const byUser = new Map();

  let pagosCount = 0;
  let pendentesCount = 0;

  for (const jogo of jogos || []) {
    const isPaid = Boolean(jogo.pago);
    if (isPaid) pagosCount += 1;
    else pendentesCount += 1;

    if (jogo.chaveUnica) {
      freqMap.set(jogo.chaveUnica, (freqMap.get(jogo.chaveUnica) || 0) + 1);
    }

    const uid = jogo.uid || 'sem-uid';
    if (!byUser.has(uid)) {
      byUser.set(uid, {
        uid,
        userName: jogo.userName || 'Participante',
        userEmail: jogo.userEmail || '',
        userPhoto: jogo.userPhoto || '',
        totalJogos: 0,
        pagosCount: 0,
        pendentesCount: 0,
        valorPago: 0,
        valorPendente: 0,
        pendingIds: [],
        jogos: []
      });
    }

    const entry = byUser.get(uid);
    entry.totalJogos += 1;
    entry.jogos.push(jogo);
    if (isPaid) {
      entry.pagosCount += 1;
      entry.valorPago += cota;
    } else {
      entry.pendentesCount += 1;
      entry.valorPendente += cota;
      if (jogo.id) entry.pendingIds.push(jogo.id);
    }
  }

  let repetidosCount = 0;
  for (const jogo of jogos || []) {
    if ((freqMap.get(jogo.chaveUnica) || 0) > 1) {
      repetidosCount += 1;
    }
  }

  const participantes = [...byUser.values()].sort((a, b) => {
    if (b.pendentesCount !== a.pendentesCount) return b.pendentesCount - a.pendentesCount;
    return String(a.userName).localeCompare(String(b.userName), 'pt-BR');
  });

  return {
    totalJogos: (jogos || []).length,
    pagosCount,
    pendentesCount,
    valorArrecadado: pagosCount * cota,
    valorPendente: pendentesCount * cota,
    valorTotal: ((jogos || []).length) * cota,
    participantesCount: participantes.length,
    repetidosCount,
    participantes
  };
}

/**
 * Generates a deterministic ASCII slug UID for imported external participants.
 * @param {string} name
 * @returns {string}
 */
export function slugifyParticipantId(name) {
  const clean = String(name || 'participante')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `ext-${clean || 'participante'}`.slice(0, 100);
}

/**
 * Parses a raw string of lottery numbers separated by spaces, pipes, dots, commas, or hyphens.
 * @param {string} raw
 * @param {number} [expectedCount=6]
 * @returns {{ dezenas: number[], valid: boolean, reason: string }}
 */
export function parseDezenasInput(raw, expectedCount = 6) {
  const tokens = String(raw || '').match(/\d+/g) || [];
  const nums = tokens.map(Number);
  const validRange = nums.filter((n) => Number.isInteger(n) && n >= 1 && n <= 60);

  if (validRange.length !== nums.length) {
    return { dezenas: [], valid: false, reason: 'Contém número fora de 01 a 60' };
  }
  const unique = new Set(validRange);
  if (unique.size !== validRange.length) {
    return { dezenas: sortDezenas([...unique]), valid: false, reason: 'Dezenas repetidas no mesmo jogo' };
  }
  if (unique.size !== expectedCount) {
    return {
      dezenas: sortDezenas([...unique]),
      valid: false,
      reason: `Esperado ${expectedCount} dezenas (encontrado ${unique.size})`
    };
  }
  return { dezenas: sortDezenas([...unique]), valid: true, reason: 'Válido' };
}

/**
 * Parses multi-line text / OCR output / CSV rows into structured bet drafts.
 * Supports formats like:
 *   "IVANA; 05 10 28 33 37 53; PG"
 *   "CECOM | ERANTEUMA | 03 12 13 58 59 60 | 04 06 12 34 38 57 | PG"
 * @param {string} rawText
 * @param {number} [expectedCount=6]
 * @returns {Array<{ userName: string, celula: string, pago: boolean, dezenasText: string }>}
 */
export function parseBulkBetLines(rawText, expectedCount = 6) {
  const rows = [];
  const lines = String(rawText || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  for (const line of lines) {
    const isPaid = /\b(pg|pago)\b/i.test(line);
    const cleaned = line.replace(/\b(pg|pago)\b/gi, ' ').trim();

    // If semicolon-separated (e.g. "IVANA; 05 10 28 33 37 53; PG" or "CEDEA; IVANA; ...")
    if (cleaned.includes(';')) {
      const parts = cleaned
        .split(';')
        .map((p) => p.trim())
        .filter(Boolean);
      const numericParts = parts.filter((p) => (p.match(/\d+/g) || []).length >= expectedCount);
      const textParts = parts.filter((p) => (p.match(/\d+/g) || []).length < expectedCount);
      const userName = textParts[textParts.length - 1] || 'Participante';
      const celula = textParts.length > 1 ? textParts[0] : '';
      for (const np of numericParts) {
        rows.push({
          userName,
          celula,
          pago: isPaid,
          dezenasText: np
        });
      }
      continue;
    }

    // Free-form or OCR line: leading text name followed by N*expectedCount numbers
    const firstDigitIdx = cleaned.search(/\d/);
    if (firstDigitIdx <= 0) continue;
    const labelPart = cleaned
      .slice(0, firstDigitIdx)
      .replace(/[|:,.-]+$/g, '')
      .trim();
    const numTokens = cleaned.slice(firstDigitIdx).match(/\d+/g) || [];
    if (!labelPart || numTokens.length < expectedCount) continue;

    // Split labelPart if it has cell + name separated by | or space
    const labelTokens = labelPart.split(/[|]+/).map((t) => t.trim()).filter(Boolean);
    const userName = labelTokens[labelTokens.length - 1] || labelPart;
    const celula = labelTokens.length > 1 ? labelTokens[0] : '';

    for (let i = 0; i + expectedCount <= numTokens.length; i += expectedCount) {
      const chunk = numTokens.slice(i, i + expectedCount).join(' ');
      rows.push({
        userName,
        celula,
        pago: isPaid,
        dezenasText: chunk
      });
    }
  }

  return rows;
}

/**
 * Resolves whether an email has root or dynamic admin permission.
 * @param {string|null|undefined} email
 * @param {string[]} rootEmails
 * @param {string[]|null|undefined} dynamicEmails
 * @returns {{ isAdmin: boolean, isRootAdmin: boolean }}
 */
export function resolveAdminRole(email, rootEmails, dynamicEmails) {
  if (!email) return { isAdmin: false, isRootAdmin: false };
  const normalized = String(email).trim().toLowerCase();
  const roots = (rootEmails || []).map((e) => String(e).trim().toLowerCase());
  const isRootAdmin = roots.includes(normalized);
  if (isRootAdmin) return { isAdmin: true, isRootAdmin: true };

  const extras = Array.isArray(dynamicEmails)
    ? dynamicEmails.map((e) => String(e).trim().toLowerCase())
    : [];
  return { isAdmin: extras.includes(normalized), isRootAdmin: false };
}

/**
 * Groups filtered bets by participant (person), computing counts, hits, and payment totals.
 * @param {Array<object>} jogos
 * @param {number} valorCota
 * @param {number[]|null|undefined} resultadoDezenas
 * @param {string|null|undefined} currentUid
 * @returns {Array<{
 *   uid: string,
 *   userName: string,
 *   userPhoto: string,
 *   celula: string,
 *   isOwner: boolean,
 *   totalJogos: number,
 *   pagosCount: number,
 *   pendentesCount: number,
 *   totalValor: number,
 *   bestHits: number,
 *   pendingIds: string[],
 *   jogos: Array<object>
 * }>}
 */
export function groupJogosByPerson(jogos, valorCota, resultadoDezenas, currentUid) {
  const cota = Number(valorCota) || 0;
  const hasResult = Array.isArray(resultadoDezenas) && resultadoDezenas.length === 6;
  const groupsMap = new Map();

  for (const jogo of jogos || []) {
    const uid = jogo.uid || `nome-${slugifyParticipantId(jogo.userName)}`;
    const hits = hasResult ? countHits(jogo.dezenas || [], resultadoDezenas) : 0;

    if (!groupsMap.has(uid)) {
      groupsMap.set(uid, {
        uid,
        userName: jogo.userName || 'Participante',
        userPhoto: jogo.userPhoto || '',
        celula: jogo.celula || '',
        isOwner: Boolean(currentUid && uid === currentUid),
        totalJogos: 0,
        pagosCount: 0,
        pendentesCount: 0,
        totalValor: 0,
        bestHits: 0,
        pendingIds: [],
        jogos: []
      });
    }

    const group = groupsMap.get(uid);
    if (!group.celula && jogo.celula) group.celula = jogo.celula;
    if (!group.userPhoto && jogo.userPhoto) group.userPhoto = jogo.userPhoto;

    group.totalJogos += 1;
    group.totalValor += cota;
    if (jogo.pago) {
      group.pagosCount += 1;
    } else {
      group.pendentesCount += 1;
      if (jogo.id) group.pendingIds.push(jogo.id);
    }
    if (hasResult && hits > group.bestHits) {
      group.bestHits = hits;
    }
    group.jogos.push({ ...jogo, hits });
  }

  const groups = [...groupsMap.values()];
  groups.sort((a, b) => {
    if (a.isOwner !== b.isOwner) return a.isOwner ? -1 : 1;
    if (hasResult && b.bestHits !== a.bestHits) return b.bestHits - a.bestHits;
    return String(a.userName).localeCompare(String(b.userName), 'pt-BR');
  });

  if (hasResult) {
    for (const group of groups) {
      group.jogos.sort((a, b) => b.hits - a.hits);
    }
  }

  return groups;
}

/**
 * Normalizes a name string for accent-insensitive comparison.
 * @param {string} str
 * @returns {string}
 */
export function normalizeNameToken(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, ' ')
    .trim();
}

/**
 * Collapses repeated letters so phonetic variants like Rayanne / Rayane match.
 * @param {string} str
 * @returns {string}
 */
export function normalizeFuzzyToken(str) {
  return normalizeNameToken(str).replace(/([a-z])\1+/g, '$1');
}

/**
 * Lists unclaimed imported participant profiles (`uid` starting with `ext-`)
 * and ranks any likely match against the signed-in user's Google name/email.
 * @param {Array<object>} jogos
 * @param {string|null|undefined} displayName
 * @param {string|null|undefined} email
 * @returns {{
 *   profiles: Array<{ uid: string, userName: string, celula: string, count: number, jogoIds: string[], isSuggested: boolean }>,
 *   suggested: { uid: string, userName: string, celula: string, count: number, jogoIds: string[], isSuggested: boolean }|null
 * }}
 */
export function findUnclaimedProfiles(jogos, displayName, email) {
  const byUid = new Map();

  for (const jogo of jogos || []) {
    if (typeof jogo.uid !== 'string' || !jogo.uid.startsWith('ext-')) continue;
    if (!byUid.has(jogo.uid)) {
      byUid.set(jogo.uid, {
        uid: jogo.uid,
        userName: jogo.userName || 'Participante',
        celula: jogo.celula || '',
        count: 0,
        jogoIds: [],
        isSuggested: false
      });
    }
    const entry = byUid.get(jogo.uid);
    entry.count += 1;
    if (jogo.id) entry.jogoIds.push(jogo.id);
    if (!entry.celula && jogo.celula) entry.celula = jogo.celula;
  }

  const nameTokens = normalizeFuzzyToken(displayName).split(/\s+/).filter((t) => t.length >= 3);
  const emailLocal = normalizeFuzzyToken(String(email || '').split('@')[0]);

  let suggested = null;
  const profiles = [...byUid.values()].map((profile) => {
    const target = normalizeFuzzyToken(profile.userName);
    const targetTokens = target.split(/\s+/).filter((t) => t.length >= 3);
    const matchesDisplay =
      nameTokens.length > 0 &&
      targetTokens.some((tt) => nameTokens.some((nt) => nt === tt || nt.startsWith(tt) || tt.startsWith(nt)));
    const matchesEmail =
      emailLocal.length >= 3 &&
      targetTokens.some((tt) => emailLocal.includes(tt));

    const isSuggested = matchesDisplay || matchesEmail;
    const item = { ...profile, isSuggested };
    if (isSuggested && !suggested) {
      suggested = item;
    }
    return item;
  });

  profiles.sort((a, b) => {
    if (a.isSuggested !== b.isSuggested) return a.isSuggested ? -1 : 1;
    return String(a.userName).localeCompare(String(b.userName), 'pt-BR');
  });

  return { profiles, suggested };
}

/**
 * Compares the confirmed participant roster against registered games.
 * Handles exact names (e.g. "Maria" vs "Maria Linhares") and phonetic variants ("Rayane" / "Rayanne").
 * @param {Array<object>} jogos
 * @param {string[]} confirmedNames
 * @returns {{
 *   totalConfirmados: number,
 *   jaApostaramCount: number,
 *   faltamCount: number,
 *   items: Array<{ name: string, slugUid: string, betCount: number, paidCount: number, hasBet: boolean }>
 * }}
 */
export function computeParticipationRoster(jogos, confirmedNames) {
  const byExact = new Map();
  const byFuzzy = new Map();

  for (const jogo of jogos || []) {
    const exact = normalizeNameToken(jogo.userName);
    const fuzzy = normalizeFuzzyToken(jogo.userName);
    if (!exact) continue;

    if (!byExact.has(exact)) byExact.set(exact, { betCount: 0, paidCount: 0 });
    const eStat = byExact.get(exact);
    eStat.betCount += 1;
    if (jogo.pago) eStat.paidCount += 1;

    if (fuzzy) {
      if (!byFuzzy.has(fuzzy)) byFuzzy.set(fuzzy, { betCount: 0, paidCount: 0 });
      const fStat = byFuzzy.get(fuzzy);
      fStat.betCount += 1;
      if (jogo.pago) fStat.paidCount += 1;
    }
  }

  const items = (confirmedNames || []).map((name) => {
    const exact = normalizeNameToken(name);
    const fuzzy = normalizeFuzzyToken(name);
    const match = byExact.get(exact) || byFuzzy.get(fuzzy) || { betCount: 0, paidCount: 0 };

    return {
      name,
      slugUid: slugifyParticipantId(name),
      betCount: match.betCount,
      paidCount: match.paidCount,
      hasBet: match.betCount > 0
    };
  });

  const jaApostaramCount = items.filter((i) => i.hasBet).length;
  return {
    totalConfirmados: items.length,
    jaApostaramCount,
    faltamCount: items.length - jaApostaramCount,
    items
  };
}

/**
 * Encodes the target contest number into the allowed `origem` field (<= 40 chars)
 * so new bets are isolated per contest while remaining 100% compatible with deployed rules.
 * @param {string} baseOrigem
 * @param {number|string} concurso
 * @returns {string}
 */
export function buildOrigemWithConcurso(baseOrigem, concurso) {
  const cleanBase = String(baseOrigem || 'app')
    .replace(/:c\d+$/i, '')
    .trim()
    .slice(0, 28) || 'app';
  const num = Number(concurso);
  if (!Number.isInteger(num) || num < 1 || num > 999999) {
    return cleanBase.slice(0, 40);
  }
  return `${cleanBase}:c${num}`.slice(0, 40);
}

/**
 * Extracts the contest number from a bet document (`jogo.concurso` or `origem` `:cNNNN` suffix).
 * Returns null for legacy documents created before contest tagging.
 * @param {object|null|undefined} jogo
 * @returns {number|null}
 */
export function extractConcursoFromJogo(jogo) {
  if (!jogo || typeof jogo !== 'object') return null;
  const direct = Number(jogo.concurso);
  if (Number.isInteger(direct) && direct >= 1 && direct <= 999999) {
    return direct;
  }
  if (typeof jogo.origem === 'string') {
    const match = jogo.origem.match(/:c(\d{1,6})$/i);
    if (match) {
      const parsed = Number(match[1]);
      if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 999999) {
        return parsed;
      }
    }
  }
  return null;
}

/**
 * Filters bets belonging to the active contest, keeping legacy untagged bets attached
 * to the initial bolão (3100) unless `includeLegacy` is explicitly toggled on.
 * @param {Array<object>} allJogos
 * @param {number} activeConcurso
 * @param {{ legacyConcurso?: number, includeLegacy?: boolean }} [options]
 * @returns {{ jogos: Array<object>, otherContestCount: number, legacyHiddenCount: number }}
 */
export function filterJogosForConcurso(
  allJogos,
  activeConcurso,
  { legacyConcurso = 3100, includeLegacy = false } = {}
) {
  const target = Number(activeConcurso);
  const list = Array.isArray(allJogos) ? allJogos : [];
  if (!Number.isInteger(target) || target < 1) {
    return { jogos: [...list], otherContestCount: 0, legacyHiddenCount: 0 };
  }

  const jogos = [];
  let otherContestCount = 0;
  let legacyHiddenCount = 0;

  for (const jogo of list) {
    const betConcurso = extractConcursoFromJogo(jogo);
    if (betConcurso !== null) {
      if (betConcurso === target) {
        jogos.push(jogo);
      } else {
        otherContestCount += 1;
      }
    } else if (target === Number(legacyConcurso) || includeLegacy) {
      jogos.push(jogo);
    } else {
      legacyHiddenCount += 1;
      otherContestCount += 1;
    }
  }

  return { jogos, otherContestCount, legacyHiddenCount };
}

/**
 * Checks whether a participant name matches a user search query
 * (accent-insensitive and tolerant to doubled-letter variants like Rayane / Rayanne).
 * @param {string} userName
 * @param {string} query
 * @returns {boolean}
 */
export function matchesParticipantSearch(userName, query) {
  const cleanQuery = normalizeNameToken(query);
  if (!cleanQuery) return true;
  const cleanName = normalizeNameToken(userName);
  if (cleanName.includes(cleanQuery)) return true;

  const fuzzyQuery = normalizeFuzzyToken(query);
  const fuzzyName = normalizeFuzzyToken(userName);
  return Boolean(fuzzyQuery && fuzzyName.includes(fuzzyQuery));
}

/**
 * Parses space/comma/hyphen-separated Mega-Sena numbers (1..60) from a filter query
 * and checks whether a bet contains every requested number.
 * Also supports exact game index lookup with "#" prefix (e.g., "#12").
 * @param {number[]} dezenas
 * @param {string} queryText
 * @param {number} [jogoNumero]
 * @returns {{ matched: boolean, queryNumbers: Set<number> }}
 */
export function matchesDezenasFilter(dezenas, queryText, jogoNumero) {
  const raw = String(queryText || '').trim();
  if (!raw) return { matched: true, queryNumbers: new Set() };

  const indexMatch = raw.match(/^#\s*(\d{1,4})$/);
  if (indexMatch && Number.isInteger(jogoNumero)) {
    return { matched: jogoNumero === Number(indexMatch[1]), queryNumbers: new Set() };
  }

  const tokens = raw.match(/\d+/g) || [];
  if (tokens.length === 0) return { matched: true, queryNumbers: new Set() };

  const nums = tokens
    .map(Number)
    .filter((n) => Number.isInteger(n) && n >= 1 && n <= 60);

  if (nums.length === 0) {
    return { matched: false, queryNumbers: new Set() };
  }

  const betSet = new Set((dezenas || []).map(Number));
  const queryNumbers = new Set(nums);
  const matched = [...queryNumbers].every((n) => betSet.has(n));
  return { matched, queryNumbers };
}

/**
 * Filters a pre-ranked results list by dezenas or #numero while preserving each game's real 1-based rank.
 * @param {Array<object>} ranked
 * @param {string} queryText
 * @returns {Array<{ jogo: object, rank: number }>}
 */
export function filterRankedResultados(ranked, queryText) {
  const list = Array.isArray(ranked) ? ranked : [];
  const raw = String(queryText || '').trim();
  const withRank = list.map((jogo, idx) => ({ jogo, rank: idx + 1 }));
  if (!raw) return withRank;

  return withRank.filter(({ jogo, rank }) => {
    const numero = Number(jogo.numero) || rank;
    return matchesDezenasFilter(jogo.dezenas, raw, numero).matched;
  });
}

/**
 * Maps public preset bet items ({ numero, dezenas } or { userName, dezenas, pago })
 * into standard app jogo objects without exposing any private fields.
 * @param {Array<{ numero?: number, userName?: string, celula?: string, pago?: boolean, dezenas: number[] }>} items
 * @param {number} concurso
 * @returns {Array<object>}
 */
export function mapPublicPresetToJogos(items, concurso) {
  if (!Array.isArray(items)) return [];
  const origem = buildOrigemWithConcurso('pdf-import', concurso);
  const result = [];

  items.forEach((item, idx) => {
    if (!item || !Array.isArray(item.dezenas) || item.dezenas.length < 6) return;
    const dezenas = sortDezenas(item.dezenas);
    const numero = Number.isInteger(Number(item.numero)) && Number(item.numero) > 0
      ? Number(item.numero)
      : idx + 1;
    const userName = typeof item.userName === 'string' ? item.userName.trim() : '';
    result.push({
      id: `pub-${numero}`,
      numero,
      uid: userName ? slugifyParticipantId(userName) : '',
      userName,
      userEmail: '',
      userPhoto: '',
      celula: String(item.celula || '').trim(),
      dezenas,
      chaveUnica: buildChaveUnica(dezenas),
      pago: item.pago === undefined ? true : Boolean(item.pago),
      origem
    });
  });

  return result;
}

/**
 * Formats Firebase Auth errors into clear pt-BR messages and structured recovery hints.
 * @param {unknown} err
 * @param {string} [hostname]
 * @param {string} [projectId]
 * @returns {{
 *   code: string,
 *   message: string,
 *   needsDomainAuth: boolean,
 *   canRetryRedirect: boolean,
 *   domainToAuthorize: string,
 *   consoleUrl: string
 * }}
 */
export function formatAuthError(err, hostname = '', projectId = 'bolao-megasena-dl') {
  const code = typeof err?.code === 'string' ? err.code : '';
  const cleanHost = String(hostname || '').trim();
  const cleanProject = String(projectId || 'bolao-megasena-dl').trim();
  const consoleUrl = `https://console.firebase.google.com/project/${encodeURIComponent(
    cleanProject
  )}/authentication/settings`;

  if (code === 'auth/unauthorized-domain') {
    const hostLabel = cleanHost || 'este endereço';
    return {
      code,
      message: `O domínio "${hostLabel}" ainda não está autorizado no Firebase Authentication.`,
      needsDomainAuth: true,
      canRetryRedirect: false,
      domainToAuthorize: cleanHost,
      consoleUrl
    };
  }

  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
    return {
      code,
      message: 'Login cancelado antes de concluir.',
      needsDomainAuth: false,
      canRetryRedirect: false,
      domainToAuthorize: '',
      consoleUrl
    };
  }

  if (code === 'auth/popup-blocked') {
    return {
      code,
      message: 'O navegador bloqueou a janela do Google. Permita popups ou use o login sem popup.',
      needsDomainAuth: false,
      canRetryRedirect: true,
      domainToAuthorize: '',
      consoleUrl
    };
  }

  if (code === 'auth/operation-not-supported-in-this-environment') {
    return {
      code,
      message: 'Este navegador não suporta login por popup neste modo. Tente entrar sem popup.',
      needsDomainAuth: false,
      canRetryRedirect: true,
      domainToAuthorize: '',
      consoleUrl
    };
  }

  if (code === 'auth/network-request-failed') {
    return {
      code,
      message: 'Sem conexão com o Google. Verifique sua internet e tente novamente.',
      needsDomainAuth: false,
      canRetryRedirect: false,
      domainToAuthorize: '',
      consoleUrl
    };
  }

  if (code === 'auth/operation-not-allowed') {
    return {
      code,
      message: 'Login com Google não está ativado no Firebase Authentication.',
      needsDomainAuth: false,
      canRetryRedirect: false,
      domainToAuthorize: '',
      consoleUrl
    };
  }

  return {
    code,
    message: code
      ? `Não foi possível entrar com o Google (${code}). Tente novamente.`
      : 'Não foi possível entrar com o Google. Tente novamente.',
    needsDomainAuth: false,
    canRetryRedirect: false,
    domainToAuthorize: '',
    consoleUrl
  };
}

/**
 * Known official draw schedule timestamps (America/Sao_Paulo, UTC-3) keyed by contest number.
 */
export const DRAW_SCHEDULE_BY_CONCURSO = Object.freeze({
  3100: '2027-01-01T11:00:00-03:00'
});

/**
 * Resolves the target draw timestamp (ms) for a given contest number.
 * @param {number|string} concurso
 * @param {object|null} [config]
 * @returns {number|null}
 */
export function getDrawTargetDate(concurso, config = null) {
  const customIso = config?.dataSorteioIso;
  if (typeof customIso === 'string' && customIso.trim()) {
    const parsed = Date.parse(customIso.trim());
    if (Number.isFinite(parsed)) return parsed;
  }
  const iso = DRAW_SCHEDULE_BY_CONCURSO[Number(concurso)];
  if (!iso) return null;
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Formats a serene, compact countdown for display in the hero strip and waiting card.
 * Switches to seconds only during the final 24 hours to keep reading calm and save battery.
 * @param {number|null} targetMs
 * @param {number} [nowMs=Date.now()]
 * @returns {{
 *   status: 'none'|'days'|'last24h'|'started',
 *   label: string,
 *   heroLabel: string,
 *   days: number,
 *   hours: number,
 *   minutes: number,
 *   seconds: number,
 *   tickMs: number
 * }}
 */
export function computeDrawCountdown(targetMs, nowMs = Date.now()) {
  if (!Number.isFinite(targetMs)) {
    return {
      status: 'none',
      label: '',
      heroLabel: '',
      days: 0,
      hours: 0,
      minutes: 0,
      seconds: 0,
      tickMs: 60000
    };
  }

  const diffMs = targetMs - nowMs;
  if (diffMs <= 0) {
    return {
      status: 'started',
      label: 'Sorteio em andamento ou aguardando divulgação',
      heroLabel: 'aguardando divulgação',
      days: 0,
      hours: 0,
      minutes: 0,
      seconds: 0,
      tickMs: 60000
    };
  }

  const totalSeconds = Math.floor(diffMs / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const pad2 = (v) => String(v).padStart(2, '0');

  if (days >= 1) {
    return {
      status: 'days',
      label: `Faltam ${days}d ${hours}h ${pad2(minutes)}min`,
      heroLabel: `faltam ${days}d ${hours}h`,
      days,
      hours,
      minutes,
      seconds,
      tickMs: 60000
    };
  }

  return {
    status: 'last24h',
    label: `Faltam ${pad2(hours)}h ${pad2(minutes)}min ${pad2(seconds)}s`,
    heroLabel: `faltam ${pad2(hours)}h ${pad2(minutes)}min`,
    days,
    hours,
    minutes,
    seconds,
    tickMs: 1000
  };
}

/**
 * Slices ranked simulated games so mobile stays light while never hiding any Quadra/Quina/Sena hit.
 * @param {Array<{ hits?: number }>} ranked
 * @param {boolean} showAll
 * @param {number} [minPreview=12]
 * @returns {{ items: Array<object>, hiddenCount: number, showingAll: boolean }}
 */
export function buildSimulationPreview(ranked, showAll, minPreview = 12) {
  const list = Array.isArray(ranked) ? ranked : [];
  if (showAll || list.length <= minPreview) {
    return { items: list, hiddenCount: 0, showingAll: true };
  }
  const prizeCount = list.filter((g) => Number(g?.hits) >= 4).length;
  const limit = Math.min(list.length, Math.max(minPreview, prizeCount));
  return {
    items: list.slice(0, limit),
    hiddenCount: Math.max(0, list.length - limit),
    showingAll: limit >= list.length
  };
}
