import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PUBLIC_DIR = path.join(__dirname, 'MEGA', 'public');
const INDEX_FILE = path.join(PUBLIC_DIR, 'index.html');
const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';

export function createApp() {
  const app = express();

  app.disable('x-powered-by');

  app.use(
    express.static(PUBLIC_DIR, {
      extensions: ['html'],
      setHeaders(res, filePath) {
        if (filePath.endsWith('.js') || filePath.endsWith('.css')) {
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
