import {
  extractJogosFromImage,
  validateImagePayload,
  verifyFirebaseIdToken
} from '../server-extract.js';

export const config = {
  api: {
    bodyParser: {
      sizeLimit: '8mb'
    }
  }
};

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Método não permitido.' });
  }

  const authHeader = req.headers?.authorization || '';
  const match = String(authHeader).match(/^Bearer\s+(.+)$/i);
  if (!match) {
    return res.status(401).json({ error: 'Faça login para enviar prints de jogos.' });
  }

  try {
    await verifyFirebaseIdToken(match[1]);
  } catch {
    return res.status(401).json({ error: 'Sessão expirada. Entre novamente para continuar.' });
  }

  const validation = validateImagePayload(req.body);
  if (!validation.ok) {
    return res.status(400).json({ error: validation.error });
  }

  try {
    const result = await extractJogosFromImage(validation);
    return res.status(200).json(result);
  } catch (err) {
    const status = Number(err?.statusCode || err?.status) || 502;
    if (status === 429) {
      return res.status(429).json({
        error: 'Muitas leituras seguidas. Aguarde alguns segundos e tente novamente.'
      });
    }
    if (status === 503) {
      return res.status(503).json({
        error: 'Leitura automática de print indisponível no momento.'
      });
    }
    return res.status(502).json({
      error: 'Não foi possível ler o print agora. Tente novamente ou marque na cartela.'
    });
  }
}
