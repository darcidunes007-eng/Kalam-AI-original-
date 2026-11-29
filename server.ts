import 'dotenv/config';
import express from 'express';
import http from 'node:http';
import path from 'node:path';
import { Modality } from '@google/genai';
import { WebSocketServer } from 'ws';
import { getVoiceOption, VOICE_OPTIONS, type VoiceLabel } from './src/config/voices.ts';
import { bytesToBase64, wrapPcm16AsWav } from './src/utils/audioPcm.ts';
import {
  attachLiveWebSocketHandler,
  createGeminiClient,
  verifyFirebaseToken,
} from './server/liveBridge.ts';
import {
  parseQuotaMetadata,
  ResearchQuotaError,
  researchOfficialPortalsWithEnv,
  SearchNotConfiguredError,
} from './server/officialResearch.ts';
import { getSafeSearchDiagnostics } from './server/searchProviders.ts';

const PORT = Number(process.env.PORT) || 3000;
const isProduction = process.env.NODE_ENV === 'production';

// Cache static voice previews on the server so repeated clicks do not burn daily TTS quota
const voicePreviewCache = new Map<VoiceLabel, string>();

function isQuotaExhaustedError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  const status = (err as { status?: number })?.status;
  return status === 429 || msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED');
}

async function generatePreviewViaLiveFallback(
  prebuiltVoiceName: string,
  previewText: string
): Promise<string | null> {
  const ai = createGeminiClient('v1beta');
  const pcmChunks: Buffer[] = [];

  await new Promise<void>((resolve, reject) => {
    let settled = false;
    let sessionRef: { close: () => void } | null = null;
    const finish = (err?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        sessionRef?.close();
      } catch {
        // Ignore close errors
      }
      if (err) reject(err);
      else resolve();
    };

    const timer = setTimeout(() => finish(), 9000);

    ai.live
      .connect({
        model: 'gemini-3.8-live',
        config: {
          responseModalities: [Modality.AUDIO],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: {
                voiceName: prebuiltVoiceName,
              },
            },
          },
          systemInstruction:
            'Read the exact sentence the user gives you aloud clearly, with no extra words.',
        },
        callbacks: {
          onmessage: (message) => {
            for (const part of message.serverContent?.modelTurn?.parts ?? []) {
              if (part.inlineData?.data) {
                pcmChunks.push(Buffer.from(part.inlineData.data, 'base64'));
              }
            }
            if (message.serverContent?.turnComplete) {
              finish();
            }
          },
          onerror: (err) => {
            finish(err instanceof Error ? err : new Error(String(err)));
          },
        },
      })
      .then((session) => {
        sessionRef = session;
        session.sendClientContent({
          turns: [{ role: 'user', parts: [{ text: previewText }] }],
          turnComplete: true,
        });
      })
      .catch((err) => finish(err instanceof Error ? err : new Error(String(err))));
  });

  if (pcmChunks.length === 0) return null;
  const combined = Buffer.concat(pcmChunks);
  const wavBytes = wrapPcm16AsWav(new Uint8Array(combined), 24000);
  return bytesToBase64(wavBytes);
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '64kb' }));

  app.get('/api/health', (_req, res) => {
    const searchDiag = getSafeSearchDiagnostics();
    res.json({
      ok: true,
      service: 'kalam-ai',
      ...searchDiag,
    });
  });

  app.post('/api/research', async (req, res) => {
    const authHeader = req.headers.authorization;
    const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const user = await verifyFirebaseToken(token);
    if (!user) {
      res.status(401).json({ error: 'Authentication required to perform live web search.' });
      return;
    }

    const queryText = typeof req.body?.query === 'string' ? req.body.query.trim() : '';
    if (queryText.length < 3 || queryText.length > 400) {
      res.status(400).json({ error: 'Please provide a search query between 3 and 400 characters.' });
      return;
    }

    const regionText = typeof req.body?.region === 'string' ? req.body.region.trim().slice(0, 100) : undefined;
    const languageName =
      typeof req.body?.languageName === 'string' ? req.body.languageName.trim().slice(0, 40) : 'English';
    const forceRetry = Boolean(req.body?.forceRetry);

    try {
      const result = await researchOfficialPortalsWithEnv({
        query: queryText,
        region: regionText,
        languageName,
        bypassCooldown: forceRetry,
      });
      res.json(result);
    } catch (err) {
      if (err instanceof SearchNotConfiguredError) {
        res.status(503).json({
          code: 'SEARCH_NOT_CONFIGURED',
          error: err.message,
        });
        return;
      }
      if (err instanceof ResearchQuotaError || isQuotaExhaustedError(err)) {
        const meta = err instanceof ResearchQuotaError ? err : parseQuotaMetadata(err);
        console.warn('Research endpoint hit API quota limit (429).');
        res.status(429).json({
          code: 'SEARCH_QUOTA_EXHAUSTED',
          isDailyQuota: meta.isDailyQuota,
          ...(meta.retryAfterSeconds ? { retryAfterSeconds: meta.retryAfterSeconds } : {}),
          error: meta.isDailyQuota
            ? 'Live web verification is temporarily unavailable because today’s free-tier search quota has been reached. You can retry later or select a billing-enabled API key in Settings > Secrets.'
            : 'Live web verification is temporarily rate-limited. Please retry in a moment.',
        });
        return;
      }
      console.error('Official portal research endpoint failed:', err instanceof Error ? err.message : err);
      res.status(502).json({
        error: 'Unable to complete live web search right now. Please try again.',
      });
    }
  });

  app.post('/api/voice-preview', async (req, res) => {
    const authHeader = req.headers.authorization;
    const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const user = await verifyFirebaseToken(token);
    if (!user) {
      res.status(401).json({ error: 'Authentication required to preview voices.' });
      return;
    }

    const requestedLabel = typeof req.body?.voiceLabel === 'string' ? req.body.voiceLabel : 'Clear';
    const validVoice = VOICE_OPTIONS.find(
      (v) => v.label.toLowerCase() === requestedLabel.trim().toLowerCase()
    );
    if (!validVoice) {
      res.status(400).json({ error: 'Invalid voice preset.' });
      return;
    }

    const voiceOption = getVoiceOption(validVoice.label);

    const cached = voicePreviewCache.get(voiceOption.label);
    if (cached) {
      res.json({
        audioBase64: cached,
        mimeType: 'audio/wav',
        voiceLabel: voiceOption.label,
      });
      return;
    }

    try {
      const ai = createGeminiClient('v1beta');
      const response = await ai.models.generateContent({
        model: 'gemini-3.8-flash-lite-tts',
        contents: [
          {
            role: 'user',
            parts: [
              {
                text: voiceOption.previewText,
              },
            ],
          },
        ],
        config: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: {
                voiceName: voiceOption.prebuiltName,
              },
            },
          },
        },
      });

      const base64Audio =
        response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data ?? null;

      if (!base64Audio) {
        res.status(502).json({ error: 'Voice preview could not be generated right now.' });
        return;
      }

      voicePreviewCache.set(voiceOption.label, base64Audio);
      res.json({
        audioBase64: base64Audio,
        mimeType: 'audio/wav',
        voiceLabel: voiceOption.label,
      });
    } catch (err) {
      if (isQuotaExhaustedError(err)) {
        try {
          const fallbackWav = await generatePreviewViaLiveFallback(
            voiceOption.prebuiltName,
            voiceOption.previewText
          );
          if (fallbackWav) {
            voicePreviewCache.set(voiceOption.label, fallbackWav);
            res.json({
              audioBase64: fallbackWav,
              mimeType: 'audio/wav',
              voiceLabel: voiceOption.label,
            });
            return;
          }
        } catch (fallbackErr) {
          if (isQuotaExhaustedError(fallbackErr)) {
            res.status(429).json({
              error:
                'Daily free-tier voice preview quota reached. You can still select any voice and speak with the orb, or use a billing-enabled API key in Settings > Secrets.',
            });
            return;
          }
          console.error('Voice preview fallback error:', fallbackErr);
        }

        res.status(429).json({
          error:
            'Daily free-tier voice preview quota reached. You can still select any voice and speak with the orb, or use a billing-enabled API key in Settings > Secrets.',
        });
        return;
      }

      console.error('Voice preview generation error:', err);
      res.status(500).json({
        error: 'Unable to generate voice preview right now. Please try again.',
      });
    }
  });

  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (request, socket, head) => {
    const reqPath = (request.url || '').split('?')[0];
    if (reqPath === '/api/live') {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request);
      });
      return;
    }

    // In development, allow Vite's attached WebSocket server to handle HMR/ping upgrades.
    if (!isProduction && reqPath === '/vite-hmr') {
      return;
    }

    socket.destroy();
  });

  wss.on('connection', (ws) => {
    attachLiveWebSocketHandler(ws);
  });

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        hmr: true,
        ws: {
          server,
          path: '/vite-hmr',
        },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`KALAM AI server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
