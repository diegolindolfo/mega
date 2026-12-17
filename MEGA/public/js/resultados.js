/**
 * Client-side Mega-Sena draw lookup in cascade with strict contest validation (RN-04).
 */
import { sortDezenas } from './utils.js';

/**
 * Parses and validates an array of 6 unique Mega-Sena numbers (1..60).
 * @param {unknown} raw
 * @returns {number[]|null}
 */
export function parseDezenasArray(raw) {
  if (!Array.isArray(raw) || raw.length !== 6) return null;
  const parsed = raw.map((item) => Number(item));
  const unique = new Set(parsed);
  if (unique.size !== 6) return null;
  const allValid = parsed.every((n) => Number.isInteger(n) && n >= 1 && n <= 60);
  return allValid ? sortDezenas(parsed) : null;
}

/**
 * Normalizes payload from heterogeneous Mega-Sena APIs and verifies contest match (RN-04).
 * @param {unknown} payload
 * @param {number} expectedConcurso
 * @param {string} fonte
 * @returns {{ concurso: number, dezenas: number[], data: string, fonte: string }|null}
 */
export function normalizeApiPayload(payload, expectedConcurso, fonte) {
  const item = Array.isArray(payload) ? payload[0] : payload;
  if (!item || typeof item !== 'object') return null;

  const concurso = Number(item.concurso ?? item.numero ?? item.numeroConcurso);
  if (!Number.isInteger(concurso) || concurso !== Number(expectedConcurso)) {
    return null;
  }

  const rawDezenas = item.dezenas ?? item.listaDezenas ?? item.dezenasOrdemSorteio;
  const dezenas = parseDezenasArray(rawDezenas);
  if (!dezenas) return null;

  const data = String(item.data ?? item.dataApuracao ?? item.data_apuracao ?? '').trim() || 'Data não informada';
  return {
    concurso,
    dezenas,
    data,
    fonte
  };
}

/**
 * Fetches JSON with timeout to avoid hanging requests across fallback providers.
 * @param {string} url
 * @param {number} [timeoutMs]
 * @returns {Promise<unknown>}
 */
async function fetchJsonWithTimeout(url, timeoutMs = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Queries Mega-Sena APIs in exact PRD cascade order for the target contest.
 * @param {number} targetConcurso
 * @param {(sourceName: string) => void} [onAttempt]
 * @returns {Promise<{ concurso: number, dezenas: number[], data: string, fonte: string }>}
 */
export async function fetchResultadoEmCascata(targetConcurso, onAttempt) {
  const concurso = Number(targetConcurso);
  if (!Number.isInteger(concurso) || concurso < 1) {
    throw new Error('Número do concurso inválido.');
  }

  const sources = [
    {
      name: 'resultadomega.com.br',
      url: `https://resultadomega.com.br/api/?concurso=${concurso}`
    },
    {
      name: 'api.guidi.dev.br',
      url: `https://api.guidi.dev.br/loteria/megasena/${concurso}`
    },
    {
      name: 'servicebus2.caixa.gov.br',
      url: `https://servicebus2.caixa.gov.br/portaldeloterias/api/megasena/${concurso}`
    }
  ];

  const failures = [];

  for (const source of sources) {
    if (onAttempt) onAttempt(source.name);
    try {
      const payload = await fetchJsonWithTimeout(source.url);
      const normalized = normalizeApiPayload(payload, concurso, source.name);
      if (normalized) {
        return normalized;
      }
      failures.push(`${source.name}: concurso diferente de ${concurso} ou formato inválido`);
    } catch (err) {
      failures.push(`${source.name}: ${err?.message || 'erro de rede'}`);
    }
  }

  throw new Error(
    `Não foi possível obter o concurso ${concurso} automaticamente (${failures.join('; ')}). Use o lançamento manual.`
  );
}
