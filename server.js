import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  extractJogosFromImage,
  validateImagePayload,
  verifyFirebaseIdToken
} from './server-extract.js';
import { fetchResultadoEmCascata } from './MEGA/public/js/resultados.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PUBLIC_DIR = path.join(__dirname, 'MEGA', 'public');
const INDEX_FILE = path.join(PUBLIC_DIR, 'index.html');
const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';

export function createApp({
  aiClient,
  verifyToken = verifyFirebaseIdToken,
  lookupResultado = fetchResultadoEmCascata
} = {}) {
  const app = express();

  app.disable('x-powered-by');

  app.get('/api/resultado/:concurso', async (req, res) => {
    const concurso = Number(req.params.concurso);
    if (!Number.isInteger(concurso) || concurso < 1 || concurso > 999999) {
      return res.status(400).json({ found: false, error: 'Número do concurso inválido.' });
    }
    try {
      const resultado = await lookupResultado(concurso);
      return res.status(200).json({ found: true, resultado });
    } catch {
      return res.status(200).json({ found: false });
    }
  });

  app.post('/api/extrair-jogo', express.json({ limit: '8mb' }), async (req, res) => {
    const authHeader = req.get('authorization') || '';
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    if (!match) {
      return res.status(401).json({ error: 'Faça login para enviar prints de jogos.' });
    }

    try {
      await verifyToken(match[1]);
    } catch {
      return res.status(401).json({ error: 'Sessão expirada. Entre novamente para continuar.' });
    }

    const validation = validateImagePayload(req.body);
    if (!validation.ok) {
      return res.status(400).json({ error: validation.error });
    }

    try {
      const result = await extractJogosFromImage(validation, { aiClient });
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
  });

  app.use((err, req, res, next) => {
    if (err?.type === 'entity.too.large') {
      return res.status(413).json({
        error: 'A imagem é muito grande. Tente um print mais leve.'
      });
    }
    if (err instanceof SyntaxError && err.status === 400) {
      return res.status(400).json({ error: 'Requisição inválida.' });
    }
    return next(err);
  });

  app.use(
    express.static(PUBLIC_DIR, {
      extensions: ['html'],
      setHeaders(res, filePath) {
        if (filePath.endsWith('.webmanifest')) {
          res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
        }
        if (
          filePath.endsWith('.js') ||
          filePath.endsWith('.css') ||
          filePath.endsWith('sw.js')
        ) {
          res.setHeader('Cache-Control', 'no-cache');
        }
      }
    })
  );

  // SPA fallback matching MEGA/firebase.json hosting rewrites, while keeping 404 for missing asset files
  app.use((req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return next();
    }
    if (req.path.startsWith('/api/')) {
      return res.status(404).json({ error: 'Rota não encontrada.' });
    }
    if (path.extname(req.path)) {
      return res.status(404).end();
    }
    return res.sendFile(INDEX_FILE);
  });

  return app;
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === __filename;

if (isDirectRun) {
  const app = createApp();
  app.listen(PORT, HOST, () => {
    console.log(`Bolão Mega-Sena server running at http://${HOST}:${PORT}`);
  });
}
