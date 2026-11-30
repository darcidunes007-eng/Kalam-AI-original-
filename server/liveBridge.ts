import fs from 'node:fs';
import path from 'node:path';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import {
  GoogleGenAI,
  Modality,
  Type,
  type FunctionDeclaration,
  type LiveServerMessage,
  type Session,
} from '@google/genai';
import type { WebSocket } from 'ws';
import { getLanguageByCode, findLanguageByNameOrAlias, SUPPORTED_LANGUAGES } from '../src/config/languages.ts';
import { getVoiceOption, normalizeSpeechSpeed, type SpeechSpeed, type VoiceLabel } from '../src/config/voices.ts';
import { buildKalamSystemInstruction } from '../src/utils/kalamPrompt.ts';
import { isWebResearchNeeded } from '../src/utils/officialReferences.ts';
import { mergeTranscriptChunk } from '../src/utils/transcript.ts';
import {
  isQuotaExhaustedError,
  parseQuotaMetadata,
  ResearchQuotaError,
  researchOfficialPortalsWithEnv,
  buildTamilNaduGrievanceFallback,
  SearchNotConfiguredError,
  type GroundingResearchResult,
} from './officialResearch.ts';

interface FirebaseConfigFile {
  projectId?: string;
}

function loadProjectId(): string | undefined {
  try {
    const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (!fs.existsSync(configPath)) return undefined;
    const raw = fs.readFileSync(configPath, 'utf-8');
    const parsed = JSON.parse(raw) as FirebaseConfigFile;
    if (parsed.projectId && parsed.projectId !== 'remixed-project-id') {
      return parsed.projectId;
    }
  } catch (err) {
    console.error('Failed to read firebase-applet-config.json:', err);
  }
  return undefined;
}

const projectId = loadProjectId();
const adminApp = getApps().length
  ? getApp()
  : initializeApp(projectId ? { projectId } : undefined);
const adminAuth = getAuth(adminApp);

export async function verifyFirebaseToken(token: unknown): Promise<{ uid: string; name?: string; email?: string } | null> {
  if (typeof token !== 'string' || token.length < 20 || token.length > 8192) {
    return null;
  }
  try {
    const decoded = await adminAuth.verifyIdToken(token);
    if (!decoded.uid) return null;
    return {
      uid: decoded.uid,
      name: typeof decoded.name === 'string' ? decoded.name : undefined,
      email: typeof decoded.email === 'string' ? decoded.email : undefined,
    };
  } catch {
    return null;
  }
}

export function createGeminiClient(apiVersion?: string): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured');
  }
  return new GoogleGenAI({
    apiKey,
    ...(apiVersion ? { apiVersion } : {}),
    httpOptions: {
      ...(apiVersion ? { apiVersion } : {}),
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

const switchLanguageDeclaration: FunctionDeclaration = {
  name: 'switch_language',
  description:
    'Switches the active conversation language when the user asks to speak or continue in another supported language.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      languageCode: {
        type: Type.STRING,
        description: 'BCP-47 or ISO code of the requested language (e.g. en, ta, hi, ml, te, kn, bn, mr, gu, pa, ur).',
      },
      languageName: {
        type: Type.STRING,
        description: 'Human-readable English name of the requested language.',
      },
    },
    required: ['languageCode', 'languageName'],
  },
};

const switchVoiceDeclaration: FunctionDeclaration = {
  name: 'switch_voice',
  description: 'Switches the assistant voice style when the user asks to change the voice.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      voiceLabel: {
        type: Type.STRING,
        description: 'One of: Clear, Calm, Friendly, Professional, Warm.',
      },
    },
    required: ['voiceLabel'],
  },
};

const adjustSpeakingSpeedDeclaration: FunctionDeclaration = {
  name: 'adjust_speaking_speed',
  description: 'Adjusts speaking playback speed when the user asks to speak slower, faster, or at normal speed.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      speed: {
        type: Type.NUMBER,
        description: 'Speed multiplier: 0.85 for slower, 1.0 for normal, 1.15 for faster.',
      },
    },
    required: ['speed'],
  },
};

const controlConversationDeclaration: FunctionDeclaration = {
  name: 'control_conversation',
  description: 'Handles voice commands to stop speaking or start a new conversation.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      action: {
        type: Type.STRING,
        description: 'Either "stop_speaking" or "new_conversation".',
      },
    },
    required: ['action'],
  },
};

const lookupOfficialPortalDeclaration: FunctionDeclaration = {
  name: 'lookup_official_portal',
  description:
    'LIVE WEB SEARCH TOOL (Google Search Grounding). Always call this tool whenever the user asks about government services, civic problems (garbage, water, roads, sanitation), public grievances, scholarships, application status, certificates, ministries, or needs official website links. Returns real-time verified URLs, titles, and step-by-step official instructions.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      query: {
        type: Type.STRING,
        description:
          'The user question or search query describing the issue, scheme, department, or service (e.g. "Where can I complain about garbage accumulation in my locality?", "Tamil Nadu government grievance portal", "scholarship application status India").',
      },
      region: {
        type: Type.STRING,
        description:
          'Relevant state, city, or country jurisdiction if known (e.g. "Tamil Nadu, India" or "India").',
      },
    },
    required: ['query'],
  },
};

export interface HistoryTurn {
  role: 'user' | 'model';
  text: string;
}

interface ClientStartMessage {
  type: 'start';
  token: string;
  languageCode?: string;
  voiceLabel?: string;
  speechSpeed?: number;
  history?: HistoryTurn[];
}

interface ClientAudioMessage {
  type: 'audio';
  data: string;
}

interface ClientControlMessage {
  type: 'stop' | 'interrupt';
}

type ClientWsMessage = ClientStartMessage | ClientAudioMessage | ClientControlMessage;

function sendJson(ws: WebSocket, payload: Record<string, unknown>) {
  if (ws.readyState === ws.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

export function attachLiveWebSocketHandler(ws: WebSocket) {
  let session: Session | null = null;
  let authenticatedUid: string | null = null;
  let isClosed = false;
  let activeLanguage = 'en';
  let activeVoice: VoiceLabel = 'Clear';
  let activeSpeed: SpeechSpeed = 1.0;

  let currentTurnUserText = '';
  let lastCompletedUserText = '';
  let toolCalledThisTurn = false;
  let assistantSpokeRefusalThisTurn = false;
  let lastAutoCorrectedQuery = '';
  const researchPromiseCache = new Map<string, Promise<GroundingResearchResult>>();

  const runSharedResearch = (
    queryText: string,
    regionText?: string,
    bypassCooldown = false
  ): Promise<GroundingResearchResult> => {
    const activeLangName = getLanguageByCode(activeLanguage).name;
    const cacheKey = `${queryText.trim().toLowerCase()}|${(regionText || '').trim().toLowerCase()}|${activeLanguage}`;
    const existingPromise = !bypassCooldown ? researchPromiseCache.get(cacheKey) : undefined;
    if (existingPromise) {
      return existingPromise;
    }

    const promise = researchOfficialPortalsWithEnv({
      query: queryText,
      region: regionText,
      languageName: activeLangName,
      bypassCooldown,
    }).catch((err) => {
      researchPromiseCache.delete(cacheKey);
      throw err;
    });

    researchPromiseCache.set(cacheKey, promise);
    setTimeout(() => {
      researchPromiseCache.delete(cacheKey);
    }, 60_000);

    return promise;
  };

  const cleanup = () => {
    if (isClosed) return;
    isClosed = true;
    researchPromiseCache.clear();
    if (session) {
      try {
        session.close();
      } catch {
        // Ignore cleanup errors on closed sessions
      }
      session = null;
    }
  };

  ws.on('close', cleanup);
  ws.on('error', (err) => {
    console.error('Client WebSocket error:', err);
    cleanup();
  });

  ws.on('message', async (rawData) => {
    if (isClosed) return;

    let msg: ClientWsMessage;
    try {
      const text = typeof rawData === 'string' ? rawData : rawData.toString('utf-8');
      if (text.length > 512 * 1024) {
        sendJson(ws, { type: 'error', message: 'Audio packet exceeded size limit.' });
        return;
      }
      msg = JSON.parse(text) as ClientWsMessage;
    } catch {
      sendJson(ws, { type: 'error', message: 'Invalid voice stream message.' });
      return;
    }

    if (msg.type === 'start') {
      const user = await verifyFirebaseToken(msg.token);
      if (!user) {
        sendJson(ws, {
          type: 'error',
          code: 'UNAUTHORIZED',
          message: 'Please sign in again to continue your voice conversation.',
        });
        ws.close(4001, 'Unauthorized');
        cleanup();
        return;
      }

      authenticatedUid = user.uid;
      activeLanguage = getLanguageByCode(msg.languageCode || 'en').code;
      activeVoice = getVoiceOption(msg.voiceLabel || 'Clear').label;
      activeSpeed = normalizeSpeechSpeed(msg.speechSpeed);

      if (session) {
        try {
          session.close();
        } catch {
          // Ignore old session close error
        }
        session = null;
      }

      try {
        const ai = createGeminiClient('v1beta');
        const voiceOption = getVoiceOption(activeVoice);
        const systemInstruction = buildKalamSystemInstruction({
          languageCode: activeLanguage,
          voiceLabel: activeVoice,
          speechSpeed: activeSpeed,
          userName: user.name,
        });

        const liveSession = await ai.live.connect({
          model: 'gemini-3.8-live',
          config: {
            responseModalities: [Modality.AUDIO],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: {
                  voiceName: voiceOption.prebuiltName,
                },
              },
            },
            inputAudioTranscription: {},
            outputAudioTranscription: {},
            systemInstruction,
            tools: [
              {
                functionDeclarations: [
                  switchLanguageDeclaration,
                  switchVoiceDeclaration,
                  adjustSpeakingSpeedDeclaration,
                  controlConversationDeclaration,
                  lookupOfficialPortalDeclaration,
                ],
              },
            ],
          },
          callbacks: {
            onopen: () => {
              sendJson(ws, {
                type: 'ready',
                languageCode: activeLanguage,
                voiceLabel: activeVoice,
                speechSpeed: activeSpeed,
              });
            },
            onmessage: (message: LiveServerMessage) => {
              if (isClosed) return;
              const serverContent = message.serverContent;

              if (serverContent?.interrupted) {
                sendJson(ws, { type: 'interrupted' });
              }

              const interim = (serverContent as Record<string, unknown> | undefined)
                ?.interimInputTranscription as { text?: string } | undefined;
              if (interim?.text) {
                currentTurnUserText = mergeTranscriptChunk(currentTurnUserText, interim.text);
                sendJson(ws, {
                  type: 'input_transcript',
                  text: interim.text,
                  isPartial: true,
                });
              }

              if (serverContent?.inputTranscription?.text) {
                const finished = Boolean(
                  (serverContent.inputTranscription as { finished?: boolean }).finished
                );
                currentTurnUserText = mergeTranscriptChunk(
                  currentTurnUserText,
                  serverContent.inputTranscription.text
                );
                if (finished && currentTurnUserText.trim()) {
                  lastCompletedUserText = currentTurnUserText.trim();
                  const wordCount = lastCompletedUserText.split(/\s+/).length;
                  if (
                    !toolCalledThisTurn &&
                    wordCount >= 4 &&
                    isWebResearchNeeded(lastCompletedUserText)
                  ) {
                    void runSharedResearch(lastCompletedUserText).catch((err) => {
                      if (err instanceof ResearchQuotaError || isQuotaExhaustedError(err)) {
                        return;
                      }
                      console.warn('Proactive grounded search warning:', err instanceof Error ? err.message : err);
                    });
                  }
                }
                sendJson(ws, {
                  type: 'input_transcript',
                  text: serverContent.inputTranscription.text,
                  isPartial: !finished,
                });
              }

              if (serverContent?.outputTranscription?.text) {
                const finished = Boolean(
                  (serverContent.outputTranscription as { finished?: boolean }).finished
                );
                if (
                  /unable to access live web|cannot access live web|don't have access to (?:live )?(?:web|internet|real-time) search|no access to live web/i.test(
                    serverContent.outputTranscription.text
                  )
                ) {
                  assistantSpokeRefusalThisTurn = true;
                }
                sendJson(ws, {
                  type: 'output_transcript',
                  text: serverContent.outputTranscription.text,
                  isPartial: !finished,
                });
              }

              for (const part of serverContent?.modelTurn?.parts ?? []) {
                if (part.inlineData?.data) {
                  sendJson(ws, {
                    type: 'audio',
                    data: part.inlineData.data,
                  });
                }
              }

              if (serverContent?.turnComplete) {
                sendJson(ws, { type: 'turn_complete' });

                const userQueryForFallback = (lastCompletedUserText || currentTurnUserText).trim();
                const shouldAutoRecover =
                  !toolCalledThisTurn &&
                  Boolean(userQueryForFallback) &&
                  (assistantSpokeRefusalThisTurn || isWebResearchNeeded(userQueryForFallback)) &&
                  userQueryForFallback !== lastAutoCorrectedQuery;

                currentTurnUserText = '';
                lastCompletedUserText = '';
                toolCalledThisTurn = false;
                assistantSpokeRefusalThisTurn = false;

                if (shouldAutoRecover) {
                  lastAutoCorrectedQuery = userQueryForFallback;
                  sendJson(ws, { type: 'research_status', status: 'searching' });

                  void (async () => {
                    try {
                      const result = await runSharedResearch(userQueryForFallback);
                      if (isClosed) return;
                      if (result.references.length > 0) {
                        sendJson(ws, {
                          type: 'official_references',
                          references: result.references,
                        });
                      }
                      sendJson(ws, { type: 'research_status', status: 'done' });

                      if (result.references.length > 0) {
                        const activeLangName = getLanguageByCode(activeLanguage).name;
                        const linksDigest = result.references
                          .map(
                            (r, idx) =>
                              `${idx + 1}. ${r.title} (${r.url}) — ${r.purpose}. Steps: ${r.howToUse || ''}`
                          )
                          .join('\n');

                        liveSession.sendClientContent({
                          turns: [
                            {
                              role: 'user',
                              parts: [
                                {
                                  text: [
                                    `Live web search just retrieved these verified official sources for the user's question ("${userQueryForFallback}"):`,
                                    `Department: ${result.department}`,
                                    `Summary: ${result.summary}`,
                                    `Official portals:\n${linksDigest}`,
                                    result.requiredDocuments.length > 0
                                      ? `Required details/documents: ${result.requiredDocuments.join(', ')}`
                                      : '',
                                    `Respond now in ${activeLangName} covering: understanding of the problem, relevant department, recommended solution, official website name, confirm clickable links are now displayed in the transcript, step-by-step instructions aloud, and source information.`,
                                  ]
                                    .filter(Boolean)
                                    .join('\n'),
                                },
                              ],
                            },
                          ],
                          turnComplete: true,
                        });
                      }
                    } catch (err) {
                      if (!isClosed) {
                        sendJson(ws, { type: 'research_status', status: 'done' });
                        const isQuota =
                          err instanceof ResearchQuotaError || isQuotaExhaustedError(err);
                        const isUnconfigured = err instanceof SearchNotConfiguredError;
                        if (isQuota) {
                          const meta =
                            err instanceof ResearchQuotaError ? err : parseQuotaMetadata(err);
                          console.warn('Live web search free-tier quota exhausted.');
                          sendJson(ws, {
                            type: 'quota_notice',
                            query: userQueryForFallback,
                            isDailyQuota: meta.isDailyQuota,
                            ...(meta.retryAfterSeconds ? { retryAfterSeconds: meta.retryAfterSeconds } : {}),
                            message: meta.isDailyQuota
                              ? 'Live web verification is temporarily unavailable because today’s free-tier search quota has been reached. Your voice conversation can continue normally, and you can retry search anytime.'
                              : 'Live web verification is temporarily rate-limited. Your voice conversation can continue normally, and you can retry shortly.',
                          });
                        } else if (isUnconfigured) {
                          console.warn('Turn-complete search skipped: search API key not configured.');
                          sendJson(ws, {
                            type: 'quota_notice',
                            query: userQueryForFallback,
                            isDailyQuota: false,
                            message:
                              'Live web search API key is not configured yet. Your voice conversation can continue normally.',
                          });
                        } else {
                          console.error(
                            'Turn-complete research recovery failed:',
                            err instanceof Error ? err.message : err
                          );
                        }
                      }
                    }
                  })();
                }
              }

              for (const call of message.toolCall?.functionCalls ?? []) {
                if (!call.id || !call.name) continue;
                const args = (call.args ?? {}) as Record<string, unknown>;

                if (call.name === 'lookup_official_portal') {
                  toolCalledThisTurn = true;
                  const rawSpokenQuestion = (lastCompletedUserText || currentTurnUserText).trim();
                  const queryText =
                    typeof args.query === 'string' && args.query.trim()
                      ? args.query.trim().slice(0, 300)
                      : rawSpokenQuestion || 'official government portal India';
                  const preservedQuestion = rawSpokenQuestion || queryText;
                  const regionText =
                    typeof args.region === 'string' ? args.region.trim().slice(0, 100) : undefined;
                  const bypassCooldown = /\bretry\b|\btry again\b|\brecheck\b/i.test(rawSpokenQuestion);
                  const callId = call.id;
                  const callName = call.name;

                  sendJson(ws, { type: 'research_status', status: 'searching' });

                  void (async () => {
                    try {
                      const result = await runSharedResearch(queryText, regionText, bypassCooldown);
                      if (isClosed) return;

                      if (result.references.length > 0) {
                        sendJson(ws, {
                          type: 'official_references',
                          references: result.references,
                        });
                      }
                      sendJson(ws, { type: 'research_status', status: 'done' });

                      liveSession.sendToolResponse({
                        functionResponses: [
                          {
                            id: callId,
                            name: callName,
                            response: result as unknown as Record<string, unknown>,
                          },
                        ],
                      });
                    } catch (err) {
                      if (!isClosed) {
                        sendJson(ws, { type: 'research_status', status: 'done' });
                        const isQuota =
                          err instanceof ResearchQuotaError || isQuotaExhaustedError(err);
                        const isUnconfigured = err instanceof SearchNotConfiguredError;
                        if (isQuota) {
                          const meta =
                            err instanceof ResearchQuotaError ? err : parseQuotaMetadata(err);
                          console.warn('Official portal lookup hit API quota limit (429).');
                          sendJson(ws, {
                            type: 'quota_notice',
                            query: preservedQuestion,
                            isDailyQuota: meta.isDailyQuota,
                            ...(meta.retryAfterSeconds ? { retryAfterSeconds: meta.retryAfterSeconds } : {}),
                            message: meta.isDailyQuota
                              ? 'Live web verification is temporarily unavailable because today’s free-tier search quota has been reached. Your voice conversation can continue normally, and you can retry search anytime.'
                              : 'Live web verification is temporarily rate-limited. Your voice conversation can continue normally, and you can retry shortly.',
                          });
                        } else if (isUnconfigured) {
                          console.warn('Official portal lookup skipped: search API key not configured.');
                          sendJson(ws, {
                            type: 'quota_notice',
                            query: preservedQuestion,
                            isDailyQuota: false,
                            message:
                              'Live web search API key is not configured yet. Your voice conversation can continue normally.',
                          });
                        } else {
                          console.error('Official portal lookup failed:', err instanceof Error ? err.message : err);
                        }
                        const errMessage = err instanceof Error ? err.message : String(err);

const isTamilNaduRequest =
  !regionText ||
  /tamil\s*nadu|chennai|coimbatore|madurai|tiruchirappalli|salem|tirunelveli|erode|vellore|thoothukudi|tiruppur|kanchipuram|thanjavur/i.test(
    `${regionText} ${queryText} ${preservedQuestion}`,
  );

const isGrievanceRequest =
  /complaint|grievance|petition|public issue|civic|garbage|waste|streetlight|street light|water|drain|road|sanitation|sewage|pothole/i.test(
    `${queryText} ${preservedQuestion}`,
  );

const fallback =
  isQuota && isTamilNaduRequest && isGrievanceRequest
    ? buildTamilNaduGrievanceFallback()
    : null;

if (fallback) {
  sendJson(ws, {
    type: 'official_references',
    references: fallback.references,
  });
}

liveSession.sendToolResponse({
  functionResponses: [
    {
      id: callId,
      name: callName,
      response: fallback
        ? {
            ...fallback,
            originalQuery: preservedQuestion,
            quotaExceeded: true,
            summary:
              `${fallback.summary} Explain the complaint submission steps, mention helpline 1100, and clearly tell the user that these official links were not live-verified during this request.`,
            errorDetail: errMessage.slice(0, 200),
          }
        : {
            originalQuery: preservedQuestion,
            summary: isQuota
              ? `Live web verification is temporarily unavailable. Explain this honestly, provide general guidance about the relevant department, and do not invent government URLs.`
              : isUnconfigured
                ? 'Live web search API key is not configured. Explain the relevant department and do not invent URLs.'
                : 'Live web verification encountered a temporary error. Explain this honestly and do not invent URLs.',
            references: [],
            quotaExceeded: isQuota,
            errorDetail: errMessage.slice(0, 200),
            unverifiedWarning:
              'Live verification unavailable; do not fabricate government URLs.',
          },
    },
  ],
});
                      }
                    }
                  })();
                } else if (call.name === 'switch_language') {
                  const targetQuery =
                    (typeof args.languageCode === 'string' && args.languageCode) ||
                    (typeof args.languageName === 'string' && args.languageName) ||
                    '';
                  const matched =
                    findLanguageByNameOrAlias(targetQuery) ||
                    SUPPORTED_LANGUAGES.find(
                      (l) => l.code.toLowerCase() === targetQuery.toLowerCase()
                    );

                  if (matched) {
                    activeLanguage = matched.code;
                    sendJson(ws, {
                      type: 'language_changed',
                      languageCode: matched.code,
                      languageName: matched.name,
                      nativeName: matched.nativeName,
                    });
                    liveSession.sendToolResponse({
                      functionResponses: [
                        {
                          id: call.id,
                          name: call.name,
                          response: {
                            success: true,
                            languageCode: matched.code,
                            languageName: matched.name,
                          },
                        },
                      ],
                    });
                  } else {
                    liveSession.sendToolResponse({
                      functionResponses: [
                        {
                          id: call.id,
                          name: call.name,
                          response: {
                            success: false,
                            reason: 'Requested language does not have reliable live voice support.',
                          },
                        },
                      ],
                    });
                  }
                } else if (call.name === 'switch_voice') {
                  const requested = typeof args.voiceLabel === 'string' ? args.voiceLabel : 'Clear';
                  const matchedVoice = getVoiceOption(requested);
                  activeVoice = matchedVoice.label;
                  sendJson(ws, {
                    type: 'voice_changed',
                    voiceLabel: matchedVoice.label,
                  });
                  liveSession.sendToolResponse({
                    functionResponses: [
                      {
                        id: call.id,
                        name: call.name,
                        response: {
                          success: true,
                          voiceLabel: matchedVoice.label,
                        },
                      },
                    ],
                  });
                } else if (call.name === 'adjust_speaking_speed') {
                  const rawSpeed = Number(args.speed);
                  const speed: SpeechSpeed =
                    rawSpeed <= 0.9 ? 0.85 : rawSpeed >= 1.1 ? 1.15 : 1.0;
                  activeSpeed = speed;
                  sendJson(ws, {
                    type: 'speed_changed',
                    speed,
                  });
                  liveSession.sendToolResponse({
                    functionResponses: [
                      {
                        id: call.id,
                        name: call.name,
                        response: { success: true, speed },
                      },
                    ],
                  });
                } else if (call.name === 'control_conversation') {
                  const action = typeof args.action === 'string' ? args.action : '';
                  if (action === 'stop_speaking' || action === 'new_conversation') {
                    sendJson(ws, {
                      type: 'conversation_control',
                      action,
                    });
                  }
                  liveSession.sendToolResponse({
                    functionResponses: [
                      {
                        id: call.id,
                        name: call.name,
                        response: { success: true, action },
                      },
                    ],
                  });
                }
              }
            },
            onerror: (err) => {
              console.error('Gemini Live session error:', err);
              sendJson(ws, {
                type: 'error',
                code: 'LIVE_SESSION_ERROR',
                message: 'Connection interrupted. Reconnecting...',
              });
            },
            onclose: () => {
              if (!isClosed) {
                sendJson(ws, {
                  type: 'session_closed',
                  message: 'Voice session paused.',
                });
              }
            },
          },
        });

        session = liveSession;

        // Seed existing conversation context so language/voice switches or reconnects never lose context
        if (Array.isArray(msg.history) && msg.history.length > 0) {
          const validTurns = msg.history
            .filter(
              (turn): turn is HistoryTurn =>
                (turn.role === 'user' || turn.role === 'model') &&
                typeof turn.text === 'string' &&
                turn.text.trim().length > 0
            )
            .slice(-20)
            .map((turn) => ({
              role: turn.role,
              parts: [{ text: turn.text.slice(0, 2000) }],
            }));

          if (validTurns.length > 0) {
            liveSession.sendClientContent({
              turns: validTurns,
              turnComplete: false,
            });
          }
        }
      } catch (err) {
        console.error('Failed to connect Gemini Live session:', err);
        sendJson(ws, {
          type: 'error',
          code: 'LIVE_CONNECT_FAILED',
          message:
            err instanceof Error && err.message.includes('GEMINI_API_KEY')
              ? 'Voice service is not configured yet. Please set GEMINI_API_KEY in Settings > Secrets.'
              : 'Unable to reach the voice service right now. Please try again.',
        });
      }
      return;
    }

    if (!authenticatedUid || !session) {
      return;
    }

    if (msg.type === 'audio' && typeof msg.data === 'string') {
      try {
        session.sendRealtimeInput({
          audio: {
            data: msg.data,
            mimeType: 'audio/pcm;rate=16000',
          },
        });
      } catch (err) {
        console.error('Failed to send realtime audio chunk:', err);
      }
      return;
    }

    if (msg.type === 'stop') {
      cleanup();
    }
  });
}
