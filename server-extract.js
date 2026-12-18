import crypto from 'node:crypto';
import { GoogleGenAI } from '@google/genai';

export const ALLOWED_IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const FIREBASE_PROJECT_ID = 'bolao-megasena-dl';

const GOOGLE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

let cachedCerts = null;
let cachedCertsExpiresAt = 0;

/**
 * Validates image base64 payload, MIME allowlist, size limit, and magic-byte signature.
 */
export function validateImagePayload(payload) {
  const { imageBase64, mimeType, dezenasPorJogo = 6 } =
    payload && typeof payload === 'object' ? payload : {};
  if (typeof mimeType !== 'string' || !ALLOWED_IMAGE_MIMES.has(mimeType)) {
    return {
      ok: false,
      error: 'Formato de imagem inválido. Envie PNG, JPG ou WEBP.'
    };
  }

  if (typeof imageBase64 !== 'string' || imageBase64.trim().length < 32) {
    return {
      ok: false,
      error: 'Imagem ausente ou corrompida.'
    };
  }

  const cleanBase64 = imageBase64.replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/]+=*$/.test(cleanBase64)) {
    return {
      ok: false,
      error: 'Codificação da imagem inválida.'
    };
  }

  const buffer = Buffer.from(cleanBase64, 'base64');
  if (buffer.length === 0 || buffer.length > MAX_IMAGE_BYTES) {
    return {
      ok: false,
      error: 'A imagem é muito grande. Envie um print de até 5 MB.'
    };
  }

  if (!matchesMagicBytes(buffer, mimeType)) {
    return {
      ok: false,
      error: 'O arquivo enviado não corresponde a uma imagem válida.'
    };
  }

  const required = Number(dezenasPorJogo);
  if (!Number.isInteger(required) || required < 6 || required > 15) {
    return {
      ok: false,
      error: 'Quantidade de dezenas por jogo inválida.'
    };
  }

  return {
    ok: true,
    cleanBase64,
    mimeType,
    dezenasPorJogo: required
  };
}

function matchesMagicBytes(buf, mimeType) {
  if (buf.length < 12) return false;
  if (mimeType === 'image/jpeg') {
    return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  if (mimeType === 'image/png') {
    return (
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47 &&
      buf[4] === 0x0d &&
      buf[5] === 0x0a &&
      buf[6] === 0x1a &&
      buf[7] === 0x0a
    );
  }
  if (mimeType === 'image/webp') {
    return (
      buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buf.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }
  return false;
}

/**
 * Normalizes and validates extracted Mega-Sena games returned by the vision model.
 */
export function sanitizeExtractedJogos(rawJogos, requiredCount = 6) {
  if (!Array.isArray(rawJogos)) return [];
  const seenKeys = new Set();
  const valid = [];

  for (const entry of rawJogos) {
    const rawNums = Array.isArray(entry) ? entry : entry?.dezenas;
    if (!Array.isArray(rawNums)) continue;

    const unique = new Set();
    for (const val of rawNums) {
      const n = Number(val);
      if (Number.isInteger(n) && n >= 1 && n <= 60) {
        unique.add(n);
      }
    }

    if (unique.size !== requiredCount) continue;

    const sorted = [...unique].sort((a, b) => a - b);
    const chaveUnica = sorted.map((n) => String(n).padStart(2, '0')).join('-');
    if (seenKeys.has(chaveUnica)) continue;

    seenKeys.add(chaveUnica);
    valid.push({ dezenas: sorted, chaveUnica });
  }

  return valid;
}

async function fetchGooglePublicCerts(fetchImpl = fetch) {
  const now = Date.now();
  if (cachedCerts && now < cachedCertsExpiresAt) {
    return cachedCerts;
  }

  const res = await fetchImpl(GOOGLE_CERTS_URL);
  if (!res.ok) {
    throw new Error('Falha ao obter chaves públicas do Firebase Auth.');
  }

  const certs = await res.json();
  const cacheControl = res.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const ttlSeconds = maxAgeMatch ? Math.max(60, Number(maxAgeMatch[1])) : 3600;

  cachedCerts = certs;
  cachedCertsExpiresAt = now + ttlSeconds * 1000;
  return certs;
}

/**
 * Verifies a Firebase Auth ID token (RS256 JWT) using Google's public X.509 certificates.
 */
export async function verifyFirebaseIdToken(idToken, { projectId = FIREBASE_PROJECT_ID, fetchImpl = fetch } = {}) {
  if (typeof idToken !== 'string' || !idToken.trim()) {
    throw new Error('Token ausente');
  }

  const parts = idToken.trim().split('.');
  if (parts.length !== 3) {
    throw new Error('Token malformado');
  }

  const [headerB64, payloadB64, sigB64] = parts;
  const header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8'));
  const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));

  if (header.alg !== 'RS256' || typeof header.kid !== 'string') {
    throw new Error('Cabeçalho de token inválido');
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const expectedIssuer = `https://securetoken.google.com/${projectId}`;

  if (payload.aud !== projectId) throw new Error('Audience inválido');
  if (payload.iss !== expectedIssuer) throw new Error('Issuer inválido');
  if (typeof payload.sub !== 'string' || !payload.sub) throw new Error('Subject inválido');
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) throw new Error('Token expirado');
  if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) throw new Error('iat inválido');

  const certs = await fetchGooglePublicCerts(fetchImpl);
  const certPem = certs[header.kid];
  if (!certPem) {
    throw new Error('Chave de assinatura desconhecida');
  }

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();

  const signatureBuf = Buffer.from(sigB64, 'base64url');
  if (!verifier.verify(certPem, signatureBuf)) {
    throw new Error('Assinatura inválida');
  }

  return {
    uid: payload.sub,
    email: typeof payload.email === 'string' ? payload.email : ''
  };
}

let sharedAiClient = null;

function getAiClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return null;
  }
  if (!sharedAiClient) {
    sharedAiClient = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } }
    });
  }
  return sharedAiClient;
}

/**
 * Extracts Mega-Sena bet numbers from a screenshot/photo using Gemini vision.
 */
export async function extractJogosFromImage(
  { cleanBase64, mimeType, dezenasPorJogo },
  { aiClient } = {}
) {
  const ai = aiClient || getAiClient();
  if (!ai) {
    const err = new Error('Serviço de leitura de imagem indisponível no momento.');
    err.statusCode = 503;
    throw err;
  }

  const systemInstruction =
    'Você é um leitor preciso de comprovantes, prints do app Loterias Caixa, bilhetes impressos e volantes marcados da Mega-Sena. ' +
    'Extraia SOMENTE os jogos efetivamente apostados ou marcados (números inteiros de 1 a 60). ' +
    'Ignore datas, horários, número do concurso, códigos de barras, valores em reais, CPF, telefones e dezenas não marcadas de um volante. ' +
    'Se a imagem tiver vários jogos (várias linhas de aposta ou bilhetes), retorne cada jogo separadamente no array "jogos". ' +
    'Se não houver nenhum jogo da Mega-Sena legível, retorne "jogos": [].';

  const prompt =
    `Leia todos os jogos da Mega-Sena visíveis nesta imagem. Cada jogo válido deve ter exatamente ${dezenasPorJogo} dezenas únicas entre 1 e 60. ` +
    'Retorne apenas o JSON conforme o schema.';

  const interaction = await ai.interactions.create({
    model: 'gemini-4-hydrogen',
    system_instruction: systemInstruction,
    input: [
      {
        type: 'image',
        mime_type: mimeType,
        data: cleanBase64
      },
      {
        type: 'text',
        text: prompt
      }
    ],
    generation_config: {
      thinking_level: 'low'
    },
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          jogos: {
            type: 'array',
            description: 'Lista de jogos da Mega-Sena encontrados na imagem.',
            items: {
              type: 'object',
              properties: {
                dezenas: {
                  type: 'array',
                  items: { type: 'integer' },
                  description: 'Dezenas do jogo (números inteiros entre 1 e 60).'
                }
              },
              required: ['dezenas']
            }
          },
          observacao: {
            type: 'string',
            description: 'Nota curta em português caso algum número esteja cortado ou ilegível.'
          }
        },
        required: ['jogos']
      }
    },
    store: false
  });

  const rawText = interaction.output_text?.trim() || '{}';
  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    parsed = { jogos: [] };
  }

  const jogos = sanitizeExtractedJogos(parsed.jogos, dezenasPorJogo);
  const observacao = typeof parsed.observacao === 'string' ? parsed.observacao.trim().slice(0, 200) : '';

  return { jogos, observacao };
}
