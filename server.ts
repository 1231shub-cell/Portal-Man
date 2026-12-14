import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  handleWhiteboardExplainer,
  handleDailyGk,
  handleTts,
  handleScanChapterHomework,
  handleDailyQuiz,
} from './server/gemini-handlers.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '20mb' }));

  app.post('/api/gemini/whiteboard-explainer', (req, res) => {
    void handleWhiteboardExplainer(req, res);
  });

  app.post('/api/gemini/daily-gk', (req, res) => {
    void handleDailyGk(req, res);
  });

  app.post('/api/gemini/tts', (req, res) => {
    void handleTts(req, res);
  });

  app.post('/api/gemini/scan-chapter-homework', (req, res) => {
    void handleScanChapterHomework(req, res);
  });

  app.post('/api/gemini/daily-quiz', (req, res) => {
    void handleDailyQuiz(req, res);
  });

  // Mount Vite middleware in development, or serve built dist/ in production
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`SVIS Portal server running at http://0.0.0.0:${PORT}`);
  });
}

void startServer();
