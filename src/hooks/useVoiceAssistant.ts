import { useCallback, useEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import { getLanguageByCode } from '../config/languages';
import type { SpeechSpeed, VoiceLabel } from '../config/voices';
import {
  createConversationRecord,
  persistTranscriptMessage,
  updateConversationRecord,
  updateUserPreferences,
} from '../services/firestoreService';
import {
  base64ToBytes,
  bytesToBase64,
  computeRmsLevel,
  downsampleFloat32,
  float32ToPcm16Bytes,
  pcm16BytesToFloat32,
} from '../utils/audioPcm';
import {
  sanitizeReferencesForPersistence,
  type OfficialWebsiteReference,
} from '../utils/officialReferences';
import {
  attachReferencesToTranscript,
  deriveConversationTitle,
  sanitizeId,
  upsertStreamingTranscript,
  type TranscriptEntry,
} from '../utils/transcript';
import { detectControlCommand } from '../utils/voiceCommands';

export type OrbState = 'idle' | 'listening' | 'processing' | 'speaking';

export interface LanguageNotice {
  id: string;
  languageName: string;
  nativeName: string;
  timestamp: number;
}

export interface SearchQuotaNotice {
  id: string;
  query: string;
  message: string;
  isDailyQuota: boolean;
  retryAfterSeconds?: number;
  timestamp: number;
}

interface UseVoiceAssistantOptions {
  user: User | null;
  activeConversationId: string | null;
  setActiveConversationId: (id: string | null) => void;
  languageCode: string;
  setLanguageCode: (code: string) => void;
  voiceLabel: VoiceLabel;
  setVoiceLabel: (voice: VoiceLabel) => void;
  speechSpeed: SpeechSpeed;
  setSpeechSpeed: (speed: SpeechSpeed) => void;
  transcripts: TranscriptEntry[];
  setTranscripts: React.Dispatch<React.SetStateAction<TranscriptEntry[]>>;
}

export function useVoiceAssistant(options: UseVoiceAssistantOptions) {
  const {
    user,
    activeConversationId,
    setActiveConversationId,
    languageCode,
    setLanguageCode,
    voiceLabel,
    setVoiceLabel,
    speechSpeed,
    setSpeechSpeed,
    transcripts,
    setTranscripts,
  } = options;

  const [orbState, setOrbState] = useState<OrbState>('idle');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [languageNotice, setLanguageNotice] = useState<LanguageNotice | null>(null);
  const [searchNotice, setSearchNotice] = useState<SearchQuotaNotice | null>(null);
  const [isRetryingSearch, setIsRetryingSearch] = useState(false);
  const [isSubmittingText, setIsSubmittingText] = useState(false);
  const [isReconnecting, setIsReconnecting] = useState(false);

  // Refs to avoid stale closures inside audio & WebSocket callbacks
  const userRef = useRef(user);
  const conversationIdRef = useRef(activeConversationId);
  const languageRef = useRef(languageCode);
  const voiceRef = useRef(voiceLabel);
  const speedRef = useRef(speechSpeed);
  const transcriptsRef = useRef(transcripts);
  const orbStateRef = useRef<OrbState>('idle');

  userRef.current = user;
  conversationIdRef.current = activeConversationId;
  languageRef.current = languageCode;
  voiceRef.current = voiceLabel;
  speedRef.current = speechSpeed;
  transcriptsRef.current = transcripts;

  // Audio & WebSocket refs
  const wsRef = useRef<WebSocket | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const inputAudioCtxRef = useRef<AudioContext | null>(null);
  const outputAudioCtxRef = useRef<AudioContext | null>(null);
  const outputAnalyserRef = useRef<AnalyserNode | null>(null);
  const processorNodeRef = useRef<ScriptProcessorNode | null>(null);
  const activeSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const nextStartTimeRef = useRef<number>(0);

  // Real-time audio levels [0..1] for canvas orb rendering without React re-renders
  const inputLevelRef = useRef<number>(0);
  const outputLevelRef = useRef<number>(0);
  const outputFreqBinsRef = useRef<Uint8Array<ArrayBuffer>>(new Uint8Array(64));

  // Turn & reconnection tracking
  const isSessionWantedRef = useRef<boolean>(false);
  const reconnectAttemptsRef = useRef<number>(0);
  const reconnectTimerRef = useRef<number | null>(null);
  const userTurnIdRef = useRef<string | null>(null);
  const assistantTurnIdRef = useRef<string | null>(null);
  const persistedTurnIdsRef = useRef<Set<string>>(new Set());
  const turnCompletePendingRef = useRef<boolean>(false);
  const lastToolHandledAtRef = useRef<number>(0);
  const pendingReferencesRef = useRef<OfficialWebsiteReference[]>([]);
  const pendingRefsByTurnRef = useRef<Map<string, OfficialWebsiteReference[]>>(new Map());
  const voicePreviewAudioRef = useRef<HTMLAudioElement | null>(null);
  const voicePreviewCacheRef = useRef<Map<VoiceLabel, string>>(new Map());

  const updateOrbState = useCallback((next: OrbState) => {
    orbStateRef.current = next;
    setOrbState(next);
  }, []);

  const stopPlaybackQueue = useCallback(() => {
    for (const source of activeSourcesRef.current) {
      try {
        source.stop();
        source.disconnect();
      } catch {
        // Ignore already stopped buffer source
      }
    }
    activeSourcesRef.current.clear();
    nextStartTimeRef.current = 0;
    outputLevelRef.current = 0;
  }, []);

  const ensureConversationExists = useCallback(async (): Promise<string | null> => {
    const currentUser = userRef.current;
    if (!currentUser) return null;

    if (conversationIdRef.current) {
      return conversationIdRef.current;
    }

    const newId = sanitizeId(`conv_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);
    conversationIdRef.current = newId;
    setActiveConversationId(newId);

    try {
      await createConversationRecord(currentUser.uid, {
        id: newId,
        title: 'Voice Conversation',
        language: languageRef.current,
        voice: voiceRef.current,
      });
    } catch (err) {
      console.error('Failed to create conversation record:', err);
    }
    return newId;
  }, [setActiveConversationId]);

  const flushTranscriptTurnToFirestore = useCallback(
    async (turnId: string | null) => {
      if (!turnId || persistedTurnIdsRef.current.has(turnId)) return;
      const currentUser = userRef.current;
      if (!currentUser) return;

      const entry = transcriptsRef.current.find((t) => t.id === turnId);
      if (!entry || !entry.text.trim()) return;

      persistedTurnIdsRef.current.add(turnId);
      const cachedRefs = pendingRefsByTurnRef.current.get(turnId);
      pendingRefsByTurnRef.current.delete(turnId);
      const convId = await ensureConversationExists();
      if (!convId) return;

      const mergedRefs = entry.references?.length ? entry.references : cachedRefs;
      const finalized: TranscriptEntry = {
        ...entry,
        isPartial: false,
        ...(mergedRefs && mergedRefs.length > 0 ? { references: mergedRefs } : {}),
      };
      setTranscripts((prev) =>
        prev.map((item) =>
          item.id === turnId
            ? {
                ...item,
                isPartial: false,
                ...(mergedRefs && mergedRefs.length > 0 ? { references: mergedRefs } : {}),
              }
            : item
        )
      );

      try {
        await persistTranscriptMessage(currentUser.uid, convId, finalized);
        const nonSystemCount = transcriptsRef.current.filter((t) => t.role !== 'system').length;
        const firstUser = transcriptsRef.current.find((t) => t.role === 'user');
        await updateConversationRecord(currentUser.uid, convId, {
          title: firstUser ? deriveConversationTitle(firstUser.text) : 'Voice Conversation',
          language: languageRef.current,
          voice: voiceRef.current,
          messageCount: Math.max(1, nonSystemCount),
          lastMessagePreview: finalized.text,
        });
      } catch (err) {
        console.error('Failed to persist transcript message:', err);
      }
    },
    [ensureConversationExists, setTranscripts]
  );

  const showLanguageBanner = useCallback((langCode: string) => {
    const lang = getLanguageByCode(langCode);
    setLanguageNotice({
      id: `lang_${Date.now()}`,
      languageName: lang.name,
      nativeName: lang.nativeName,
      timestamp: Date.now(),
    });
  }, []);

  useEffect(() => {
    if (!languageNotice) return;
    const timer = window.setTimeout(() => {
      setLanguageNotice(null);
    }, 4500);
    return () => window.clearTimeout(timer);
  }, [languageNotice]);

  const releaseAudioAndSocket = useCallback(
    (keepWantedFlag = false) => {
      if (!keepWantedFlag) {
        isSessionWantedRef.current = false;
      }
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }

      stopPlaybackQueue();

      if (processorNodeRef.current) {
        try {
          processorNodeRef.current.disconnect();
          processorNodeRef.current.onaudioprocess = null;
        } catch {
          // Ignore
        }
        processorNodeRef.current = null;
      }

      if (mediaStreamRef.current) {
        mediaStreamRef.current.getTracks().forEach((track) => {
          try {
            track.stop();
          } catch {
            // Ignore
          }
        });
        mediaStreamRef.current = null;
      }

      if (inputAudioCtxRef.current) {
        inputAudioCtxRef.current.close().catch(() => undefined);
        inputAudioCtxRef.current = null;
      }

      if (outputAudioCtxRef.current) {
        outputAudioCtxRef.current.close().catch(() => undefined);
        outputAudioCtxRef.current = null;
        outputAnalyserRef.current = null;
      }

      if (wsRef.current) {
        try {
          if (wsRef.current.readyState === WebSocket.OPEN) {
            wsRef.current.send(JSON.stringify({ type: 'stop' }));
          }
          wsRef.current.onclose = null;
          wsRef.current.onerror = null;
          wsRef.current.onmessage = null;
          wsRef.current.close();
        } catch {
          // Ignore
        }
        wsRef.current = null;
      }

      inputLevelRef.current = 0;
      outputLevelRef.current = 0;
      if (!keepWantedFlag) {
        setIsReconnecting(false);
        setStatusMessage(null);
        updateOrbState('idle');
      }
    },
    [stopPlaybackQueue, updateOrbState]
  );

  const playPcmChunk = useCallback(
    (base64Audio: string) => {
      const ctx = outputAudioCtxRef.current;
      const analyser = outputAnalyserRef.current;
      if (!ctx || !analyser) return;

      if (ctx.state === 'suspended') {
        void ctx.resume();
      }

      const bytes = base64ToBytes(base64Audio);
      const float32 = pcm16BytesToFloat32(bytes);
      if (float32.length === 0) return;

      const audioBuffer = ctx.createBuffer(1, float32.length, 24000);
      audioBuffer.getChannelData(0).set(float32);

      const source = ctx.createBufferSource();
      source.buffer = audioBuffer;
      const rate = speedRef.current;
      source.playbackRate.value = rate;
      source.connect(analyser);

      const now = ctx.currentTime;
      const startTime = Math.max(now + 0.015, nextStartTimeRef.current);
      nextStartTimeRef.current = startTime + audioBuffer.duration / rate;

      activeSourcesRef.current.add(source);
      if (orbStateRef.current !== 'speaking') {
        updateOrbState('speaking');
      }

      source.onended = () => {
        activeSourcesRef.current.delete(source);
        if (activeSourcesRef.current.size === 0 && turnCompletePendingRef.current) {
          turnCompletePendingRef.current = false;
          if (isSessionWantedRef.current) {
            updateOrbState('listening');
          } else {
            updateOrbState('idle');
          }
        }
      };

      source.start(startTime);
    },
    [updateOrbState]
  );

  // Sample real Web Audio AnalyserNode energy while speaking
  useEffect(() => {
    let rafId = 0;
    const tick = () => {
      if (orbStateRef.current === 'speaking' && outputAnalyserRef.current) {
        const analyser = outputAnalyserRef.current;
        const bins = outputFreqBinsRef.current;
        analyser.getByteFrequencyData(bins);
        let sum = 0;
        const count = Math.min(32, bins.length);
        for (let i = 0; i < count; i++) {
          sum += bins[i];
        }
        outputLevelRef.current = Math.min(1, (sum / (count * 255)) * 2.2);
      } else {
        outputLevelRef.current *= 0.85;
      }
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, []);

  const connectSession = useCallback(
    async (opts?: { overrideLanguage?: string; overrideVoice?: VoiceLabel }) => {
      const currentUser = userRef.current;
      if (!currentUser) return;

      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setErrorMessage('This browser does not support live microphone access. Please use a modern browser.');
        updateOrbState('idle');
        return;
      }

      setErrorMessage(null);
      updateOrbState('processing');
      setStatusMessage('Connecting to KALAM AI...');

      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            channelCount: 1,
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
      } catch (err) {
        const name = err instanceof Error ? err.name : '';
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
          setErrorMessage('Please allow microphone access to start your conversation.');
        } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
          setErrorMessage('No microphone was detected on this device.');
        } else {
          setErrorMessage('Unable to access your microphone. Please check browser audio settings.');
        }
        isSessionWantedRef.current = false;
        setStatusMessage(null);
        updateOrbState('idle');
        return;
      }

      if (!isSessionWantedRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      mediaStreamRef.current = stream;

      try {
        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        const inputCtx = new AudioCtx({ sampleRate: 16000 });
        const outputCtx = new AudioCtx({ sampleRate: 24000 });
        if (inputCtx.state === 'suspended') await inputCtx.resume();
        if (outputCtx.state === 'suspended') await outputCtx.resume();

        const analyser = outputCtx.createAnalyser();
        analyser.fftSize = 128;
        analyser.smoothingTimeConstant = 0.72;
        analyser.connect(outputCtx.destination);

        inputAudioCtxRef.current = inputCtx;
        outputAudioCtxRef.current = outputCtx;
        outputAnalyserRef.current = analyser;
        outputFreqBinsRef.current = new Uint8Array(analyser.frequencyBinCount);

        const idToken = await currentUser.getIdToken();
        const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        const ws = new WebSocket(`${protocol}//${window.location.host}/api/live`);
        wsRef.current = ws;

        ws.onopen = () => {
          reconnectAttemptsRef.current = 0;
          setIsReconnecting(false);
          const historyPayload = transcriptsRef.current
            .filter((t) => t.role === 'user' || t.role === 'assistant')
            .slice(-16)
            .map((t) => ({
              role: t.role === 'user' ? ('user' as const) : ('model' as const),
              text: t.text,
            }));

          ws.send(
            JSON.stringify({
              type: 'start',
              token: idToken,
              languageCode: opts?.overrideLanguage ?? languageRef.current,
              voiceLabel: opts?.overrideVoice ?? voiceRef.current,
              speechSpeed: speedRef.current,
              history: historyPayload,
            })
          );
        };

        ws.onmessage = (event) => {
          let msg: Record<string, unknown>;
          try {
            msg = JSON.parse(String(event.data)) as Record<string, unknown>;
          } catch {
            return;
          }

          if (msg.type === 'ready') {
            setStatusMessage(null);
            setErrorMessage(null);
            updateOrbState('listening');

            // Wire microphone audio capture once session is ready
            if (inputAudioCtxRef.current && mediaStreamRef.current && !processorNodeRef.current) {
              const source = inputAudioCtxRef.current.createMediaStreamSource(mediaStreamRef.current);
              const processor = inputAudioCtxRef.current.createScriptProcessor(2048, 1, 1);
              processorNodeRef.current = processor;

              processor.onaudioprocess = (audioEvent) => {
                if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;
                const channelData = audioEvent.inputBuffer.getChannelData(0);
                inputLevelRef.current = computeRmsLevel(channelData);

                const resampled = downsampleFloat32(
                  channelData,
                  inputAudioCtxRef.current?.sampleRate ?? 16000,
                  16000
                );
                const pcmBytes = float32ToPcm16Bytes(resampled);
                const b64 = bytesToBase64(pcmBytes);
                wsRef.current.send(JSON.stringify({ type: 'audio', data: b64 }));
              };

              source.connect(processor);
              processor.connect(inputAudioCtxRef.current.destination);
            }
            return;
          }

          if (msg.type === 'audio' && typeof msg.data === 'string') {
            if (userTurnIdRef.current) {
              void flushTranscriptTurnToFirestore(userTurnIdRef.current);
              userTurnIdRef.current = null;
            }
            playPcmChunk(msg.data);
            return;
          }

          if (msg.type === 'interrupted') {
            stopPlaybackQueue();
            turnCompletePendingRef.current = false;
            if (assistantTurnIdRef.current) {
              void flushTranscriptTurnToFirestore(assistantTurnIdRef.current);
              assistantTurnIdRef.current = null;
            }
            if (isSessionWantedRef.current) {
              updateOrbState('listening');
            }
            return;
          }

          if (msg.type === 'input_transcript' && typeof msg.text === 'string') {
            const isPartial = Boolean(msg.isPartial);
            if (!userTurnIdRef.current) {
              userTurnIdRef.current = sanitizeId(`u_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
            }
            const turnId = userTurnIdRef.current;

            setTranscripts((prev) =>
              upsertStreamingTranscript(prev, {
                id: turnId,
                role: 'user',
                chunkText: String(msg.text),
                language: languageRef.current,
                isPartial,
              })
            );

            if (!isPartial) {
              void flushTranscriptTurnToFirestore(turnId);
              // Deterministic fallback check for spoken commands if tool call didn't fire
              if (Date.now() - lastToolHandledAtRef.current > 1500) {
                const cmd = detectControlCommand(String(msg.text));
                if (cmd?.type === 'stop_speaking') {
                  stopPlaybackQueue();
                  updateOrbState('listening');
                }
              }
            } else if (orbStateRef.current === 'listening') {
              // User is actively speaking; keep orb responsive in listening
              updateOrbState('listening');
            }
            return;
          }

          if (msg.type === 'research_status') {
            if (msg.status === 'searching') {
              setStatusMessage('Searching official portals...');
            } else if (msg.status === 'done') {
              setStatusMessage((prev) =>
                prev === 'Searching official portals...' ? null : prev
              );
            }
            return;
          }

          if (msg.type === 'official_references' && Array.isArray(msg.references)) {
            const sanitized = sanitizeReferencesForPersistence(
              msg.references as OfficialWebsiteReference[]
            );
            if (sanitized && sanitized.length > 0) {
              setSearchNotice(null);
              if (assistantTurnIdRef.current) {
                const tid = assistantTurnIdRef.current;
                pendingRefsByTurnRef.current.set(tid, sanitized);
                setTranscripts((prev) => attachReferencesToTranscript(prev, tid, sanitized));
              } else {
                pendingReferencesRef.current = sanitized;
              }
            }
            return;
          }

          if (msg.type === 'output_transcript' && typeof msg.text === 'string') {
            if (userTurnIdRef.current) {
              void flushTranscriptTurnToFirestore(userTurnIdRef.current);
              userTurnIdRef.current = null;
            }
            if (!assistantTurnIdRef.current) {
              assistantTurnIdRef.current = sanitizeId(
                `a_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
              );
            }
            const turnId = assistantTurnIdRef.current;
            const pendingRefs = pendingReferencesRef.current;
            if (pendingRefs.length > 0) {
              pendingRefsByTurnRef.current.set(turnId, pendingRefs);
              pendingReferencesRef.current = [];
            }
            const isPartial = Boolean(msg.isPartial);
            setTranscripts((prev) =>
              upsertStreamingTranscript(prev, {
                id: turnId,
                role: 'assistant',
                chunkText: String(msg.text),
                language: languageRef.current,
                isPartial,
                references: pendingRefs.length > 0 ? pendingRefs : undefined,
              })
            );
            return;
          }

          if (msg.type === 'turn_complete') {
            if (userTurnIdRef.current) {
              void flushTranscriptTurnToFirestore(userTurnIdRef.current);
              userTurnIdRef.current = null;
            }
            if (assistantTurnIdRef.current) {
              const tid = assistantTurnIdRef.current;
              if (pendingReferencesRef.current.length > 0) {
                const trailingRefs = pendingReferencesRef.current;
                pendingReferencesRef.current = [];
                pendingRefsByTurnRef.current.set(tid, trailingRefs);
                setTranscripts((prev) => attachReferencesToTranscript(prev, tid, trailingRefs));
              }
              void flushTranscriptTurnToFirestore(tid);
              assistantTurnIdRef.current = null;
            } else {
              pendingReferencesRef.current = [];
            }
            if (activeSourcesRef.current.size > 0) {
              turnCompletePendingRef.current = true;
            } else if (isSessionWantedRef.current) {
              updateOrbState('listening');
            } else {
              updateOrbState('idle');
            }
            return;
          }

          if (msg.type === 'language_changed' && typeof msg.languageCode === 'string') {
            lastToolHandledAtRef.current = Date.now();
            const nextLang = getLanguageByCode(msg.languageCode).code;
            languageRef.current = nextLang;
            setLanguageCode(nextLang);
            showLanguageBanner(nextLang);
            if (userRef.current) {
              void updateUserPreferences(userRef.current.uid, { preferredLanguage: nextLang });
            }
            if (conversationIdRef.current && userRef.current) {
              void updateConversationRecord(userRef.current.uid, conversationIdRef.current, {
                language: nextLang,
              });
            }
            return;
          }

          if (msg.type === 'voice_changed' && typeof msg.voiceLabel === 'string') {
            lastToolHandledAtRef.current = Date.now();
            const nextVoice = msg.voiceLabel as VoiceLabel;
            voiceRef.current = nextVoice;
            setVoiceLabel(nextVoice);
            if (userRef.current) {
              void updateUserPreferences(userRef.current.uid, { preferredVoice: nextVoice });
            }
            return;
          }

          if (msg.type === 'speed_changed' && typeof msg.speed === 'number') {
            lastToolHandledAtRef.current = Date.now();
            const nextSpeed = msg.speed as SpeechSpeed;
            speedRef.current = nextSpeed;
            setSpeechSpeed(nextSpeed);
            if (userRef.current) {
              void updateUserPreferences(userRef.current.uid, { speechSpeed: nextSpeed });
            }
            return;
          }

          if (msg.type === 'conversation_control') {
            lastToolHandledAtRef.current = Date.now();
            if (msg.action === 'stop_speaking') {
              stopPlaybackQueue();
              updateOrbState('listening');
            } else if (msg.action === 'new_conversation') {
              stopPlaybackQueue();
              conversationIdRef.current = null;
              setActiveConversationId(null);
              persistedTurnIdsRef.current.clear();
              pendingReferencesRef.current = [];
              pendingRefsByTurnRef.current.clear();
              setSearchNotice(null);
              setTranscripts([]);
            }
            return;
          }

          if (msg.type === 'quota_notice' && typeof msg.message === 'string') {
            setSearchNotice({
              id: `sq_${Date.now()}`,
              query: typeof msg.query === 'string' ? msg.query.trim() : '',
              message: msg.message,
              isDailyQuota: typeof msg.isDailyQuota === 'boolean' ? msg.isDailyQuota : true,
              retryAfterSeconds:
                typeof msg.retryAfterSeconds === 'number' ? msg.retryAfterSeconds : undefined,
              timestamp: Date.now(),
            });
            return;
          }

          if (msg.type === 'error' && typeof msg.message === 'string') {
            setErrorMessage(msg.message);
            if (msg.code === 'UNAUTHORIZED' || msg.code === 'LIVE_CONNECT_FAILED') {
              releaseAudioAndSocket(false);
            }
          }
        };

        ws.onclose = () => {
          if (!isSessionWantedRef.current) {
            updateOrbState('idle');
            return;
          }
          // Unexpected disconnect: attempt smooth reconnection with backoff
          if (reconnectAttemptsRef.current < 3) {
            const attempt = ++reconnectAttemptsRef.current;
            setIsReconnecting(true);
            setStatusMessage('Connection interrupted. Reconnecting...');
            releaseAudioAndSocket(true);
            reconnectTimerRef.current = window.setTimeout(() => {
              if (isSessionWantedRef.current) {
                void connectSession();
              }
            }, 1000 * attempt);
          } else {
            setErrorMessage('Connection lost. Tap the orb to resume your conversation.');
            releaseAudioAndSocket(false);
          }
        };

        ws.onerror = () => {
          if (isSessionWantedRef.current) {
            setStatusMessage('Connection interrupted. Reconnecting...');
          }
        };
      } catch (err) {
        console.error('Voice session startup error:', err);
        setErrorMessage('Unable to start voice audio in this browser.');
        releaseAudioAndSocket(false);
      }
    },
    [
      flushTranscriptTurnToFirestore,
      playPcmChunk,
      releaseAudioAndSocket,
      setActiveConversationId,
      setLanguageCode,
      setSpeechSpeed,
      setTranscripts,
      setVoiceLabel,
      showLanguageBanner,
      stopPlaybackQueue,
      updateOrbState,
    ]
  );

  const startConversation = useCallback(async () => {
    if (!userRef.current) return;
    if (isSessionWantedRef.current) return;
    isSessionWantedRef.current = true;
    reconnectAttemptsRef.current = 0;
    await connectSession();
  }, [connectSession]);

  const stopConversation = useCallback(() => {
    if (userTurnIdRef.current) {
      void flushTranscriptTurnToFirestore(userTurnIdRef.current);
      userTurnIdRef.current = null;
    }
    if (assistantTurnIdRef.current) {
      void flushTranscriptTurnToFirestore(assistantTurnIdRef.current);
      assistantTurnIdRef.current = null;
    }
    releaseAudioAndSocket(false);
  }, [flushTranscriptTurnToFirestore, releaseAudioAndSocket]);

  const toggleOrb = useCallback(() => {
    if (orbStateRef.current === 'idle') {
      void startConversation();
    } else if (orbStateRef.current === 'speaking') {
      // Interrupt assistant playback and resume listening
      stopPlaybackQueue();
      turnCompletePendingRef.current = false;
      updateOrbState('listening');
    } else {
      stopConversation();
    }
  }, [startConversation, stopConversation, stopPlaybackQueue, updateOrbState]);

  const stopSpeaking = useCallback(() => {
    stopPlaybackQueue();
    turnCompletePendingRef.current = false;
    if (assistantTurnIdRef.current) {
      void flushTranscriptTurnToFirestore(assistantTurnIdRef.current);
      assistantTurnIdRef.current = null;
    }
    if (isSessionWantedRef.current) {
      updateOrbState('listening');
    }
  }, [flushTranscriptTurnToFirestore, stopPlaybackQueue, updateOrbState]);

  const changeLanguage = useCallback(
    async (nextCode: string) => {
      const lang = getLanguageByCode(nextCode);
      if (lang.code === languageRef.current) return;
      languageRef.current = lang.code;
      setLanguageCode(lang.code);
      showLanguageBanner(lang.code);

      if (userRef.current) {
        void updateUserPreferences(userRef.current.uid, { preferredLanguage: lang.code });
      }
      if (conversationIdRef.current && userRef.current) {
        void updateConversationRecord(userRef.current.uid, conversationIdRef.current, {
          language: lang.code,
        });
      }

      if (isSessionWantedRef.current) {
        // Reconnect seamlessly with updated system instruction & full conversation history
        releaseAudioAndSocket(true);
        await connectSession({ overrideLanguage: lang.code });
      }
    },
    [connectSession, releaseAudioAndSocket, setLanguageCode, showLanguageBanner]
  );

  const changeVoice = useCallback(
    async (nextVoice: VoiceLabel) => {
      if (nextVoice === voiceRef.current) return;
      voiceRef.current = nextVoice;
      setVoiceLabel(nextVoice);

      if (userRef.current) {
        void updateUserPreferences(userRef.current.uid, { preferredVoice: nextVoice });
      }
      if (conversationIdRef.current && userRef.current) {
        void updateConversationRecord(userRef.current.uid, conversationIdRef.current, {
          voice: nextVoice,
        });
      }

      if (isSessionWantedRef.current) {
        releaseAudioAndSocket(true);
        await connectSession({ overrideVoice: nextVoice });
      }
    },
    [connectSession, releaseAudioAndSocket, setVoiceLabel]
  );

  const changeSpeechSpeed = useCallback(
    (nextSpeed: SpeechSpeed) => {
      speedRef.current = nextSpeed;
      setSpeechSpeed(nextSpeed);
      if (userRef.current) {
        void updateUserPreferences(userRef.current.uid, { speechSpeed: nextSpeed });
      }
    },
    [setSpeechSpeed]
  );

  const previewVoice = useCallback(async (label: VoiceLabel): Promise<void> => {
    const currentUser = userRef.current;
    if (!currentUser) return;

    if (voicePreviewAudioRef.current) {
      voicePreviewAudioRef.current.pause();
      voicePreviewAudioRef.current = null;
    }

    let dataUrl = voicePreviewCacheRef.current.get(label);
    if (!dataUrl) {
      const token = await currentUser.getIdToken();
      const res = await fetch('/api/voice-preview', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ voiceLabel: label }),
      });

      const data = (await res.json()) as { audioBase64?: string; mimeType?: string; error?: string };
      if (!res.ok || !data.audioBase64) {
        throw new Error(data.error || 'Unable to play voice preview.');
      }

      dataUrl = `data:${data.mimeType || 'audio/wav'};base64,${data.audioBase64}`;
      voicePreviewCacheRef.current.set(label, dataUrl);
    }

    const audio = new Audio(dataUrl);
    audio.playbackRate = speedRef.current;
    voicePreviewAudioRef.current = audio;
    await audio.play();
  }, []);

  const dismissSearchNotice = useCallback(() => {
    setSearchNotice(null);
  }, []);

  const retryOfficialSearch = useCallback(async () => {
    const currentUser = userRef.current;
    const notice = searchNotice;
    if (!currentUser || !notice || !notice.query.trim() || isRetryingSearch) {
      return;
    }

    setIsRetryingSearch(true);
    try {
      const token = await currentUser.getIdToken();
      const activeLang = getLanguageByCode(languageRef.current);
      const res = await fetch('/api/research', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          query: notice.query,
          languageName: activeLang.name,
          forceRetry: true,
        }),
      });

      const data = (await res.json()) as {
        code?: string;
        isDailyQuota?: boolean;
        retryAfterSeconds?: number;
        error?: string;
        summary?: string;
        references?: OfficialWebsiteReference[];
        unverifiedWarning?: string;
      };

      if (res.status === 429 || data.code === 'SEARCH_QUOTA_EXHAUSTED') {
        setSearchNotice({
          id: `sq_${Date.now()}`,
          query: notice.query,
          message:
            data.error ||
            'Live web verification is still temporarily unavailable due to search quota limits. Your voice conversation can continue normally, and you can retry later.',
          isDailyQuota: data.isDailyQuota ?? true,
          retryAfterSeconds: data.retryAfterSeconds,
          timestamp: Date.now(),
        });
        return;
      }

      if (!res.ok) {
        setSearchNotice({
          id: `sq_${Date.now()}`,
          query: notice.query,
          message:
            data.error ||
            'Live web verification is temporarily unavailable right now. Please try retrying again shortly.',
          isDailyQuota: false,
          timestamp: Date.now(),
        });
        return;
      }

      const sanitizedRefs = sanitizeReferencesForPersistence(data.references);
      setSearchNotice(null);

      const entryId = sanitizeId(
        `a_retry_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
      );
      const summaryText =
        typeof data.summary === 'string' && data.summary.trim()
          ? data.summary.trim()
          : sanitizedRefs && sanitizedRefs.length > 0
            ? `Verified official portal references for "${notice.query}":`
            : data.unverifiedWarning ||
              'Live search completed, but no verified official website could be confirmed right now.';

      const nextSequence =
        transcriptsRef.current.length > 0
          ? Math.max(...transcriptsRef.current.map((t) => t.sequence)) + 1
          : 0;

      const retryEntry: TranscriptEntry = {
        id: entryId,
        role: 'assistant',
        text: summaryText,
        language: languageRef.current,
        sequence: nextSequence,
        createdAtMs: Date.now(),
        isPartial: false,
        ...(sanitizedRefs && sanitizedRefs.length > 0 ? { references: sanitizedRefs } : {}),
      };

      persistedTurnIdsRef.current.add(entryId);
      setTranscripts((prev) =>
        upsertStreamingTranscript(prev, {
          id: entryId,
          role: 'assistant',
          chunkText: summaryText,
          language: languageRef.current,
          isPartial: false,
          references: sanitizedRefs,
        })
      );

      const convId = await ensureConversationExists();
      if (convId) {
        try {
          await persistTranscriptMessage(currentUser.uid, convId, retryEntry);
          const nonSystemCount = transcriptsRef.current.filter((t) => t.role !== 'system').length;
          const firstUser = transcriptsRef.current.find((t) => t.role === 'user');
          await updateConversationRecord(currentUser.uid, convId, {
            title: firstUser ? deriveConversationTitle(firstUser.text) : 'Voice Conversation',
            language: languageRef.current,
            voice: voiceRef.current,
            messageCount: Math.max(1, nonSystemCount + 1),
            lastMessagePreview: retryEntry.text,
          });
        } catch (persistErr) {
          console.error('Failed to persist retried research entry:', persistErr);
        }
      }
    } catch {
      setSearchNotice({
        id: `sq_${Date.now()}`,
        query: notice.query,
        message:
          'Unable to reach live search right now. Your voice conversation can continue normally, and you can retry again.',
        isDailyQuota: notice.isDailyQuota,
        timestamp: Date.now(),
      });
    } finally {
      setIsRetryingSearch(false);
    }
  }, [ensureConversationExists, isRetryingSearch, searchNotice, setTranscripts]);

  const submitTextProblem = useCallback(
    async (rawText: string): Promise<boolean> => {
      const currentUser = userRef.current;
      const query = rawText.trim().slice(0, 400);
      if (!currentUser || query.length < 3 || isSubmittingText) {
        return false;
      }

      setIsSubmittingText(true);
      setErrorMessage(null);
      setSearchNotice(null);

      const userEntryId = sanitizeId(
        `u_text_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
      );
      const baseSequence =
        transcriptsRef.current.length > 0
          ? Math.max(...transcriptsRef.current.map((t) => t.sequence)) + 1
          : 0;

      const userEntry: TranscriptEntry = {
        id: userEntryId,
        role: 'user',
        text: query,
        language: languageRef.current,
        sequence: baseSequence,
        createdAtMs: Date.now(),
        isPartial: false,
      };

      persistedTurnIdsRef.current.add(userEntryId);
      setTranscripts((prev) =>
        upsertStreamingTranscript(prev, {
          id: userEntryId,
          role: 'user',
          chunkText: query,
          language: languageRef.current,
          isPartial: false,
        })
      );

      const convId = await ensureConversationExists();
      if (convId) {
        try {
          await persistTranscriptMessage(currentUser.uid, convId, userEntry);
          const firstUser = transcriptsRef.current.find((t) => t.role === 'user') || userEntry;
          await updateConversationRecord(currentUser.uid, convId, {
            title: deriveConversationTitle(firstUser.text),
            language: languageRef.current,
            voice: voiceRef.current,
            messageCount: Math.max(1, transcriptsRef.current.filter((t) => t.role !== 'system').length + 1),
            lastMessagePreview: userEntry.text,
          });
        } catch (err) {
          console.error('Failed to persist typed problem:', err);
        }
      }

      try {
        const token = await currentUser.getIdToken();
        const activeLang = getLanguageByCode(languageRef.current);
        const res = await fetch('/api/research', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            query,
            languageName: activeLang.name,
          }),
        });

        const data = (await res.json()) as {
          code?: string;
          isDailyQuota?: boolean;
          retryAfterSeconds?: number;
          error?: string;
          summary?: string;
          references?: OfficialWebsiteReference[];
          nextSteps?: string[];
          unverifiedWarning?: string;
        };

        if (res.status === 429 || data.code === 'SEARCH_QUOTA_EXHAUSTED') {
          setSearchNotice({
            id: `sq_${Date.now()}`,
            query,
            message:
              data.error ||
              'Live web verification is temporarily unavailable due to search quota limits. You can keep speaking or retry shortly.',
            isDailyQuota: data.isDailyQuota ?? true,
            retryAfterSeconds: data.retryAfterSeconds,
            timestamp: Date.now(),
          });
          return true;
        }

        if (!res.ok) {
          setSearchNotice({
            id: `sq_${Date.now()}`,
            query,
            message:
              data.error ||
              'Live web verification could not complete right now. Please try retrying.',
            isDailyQuota: false,
            timestamp: Date.now(),
          });
          return true;
        }

        const sanitizedRefs = sanitizeReferencesForPersistence(data.references);
        const steps = Array.isArray(data.nextSteps)
          ? data.nextSteps.filter((s) => typeof s === 'string' && s.trim()).slice(0, 4)
          : [];
        const baseSummary =
          typeof data.summary === 'string' && data.summary.trim()
            ? data.summary.trim()
            : data.unverifiedWarning || 'Here is what I found for your request.';
        const responseText =
          steps.length > 0 ? `${baseSummary}\n\nNext steps:\n• ${steps.join('\n• ')}` : baseSummary;

        const assistantEntryId = sanitizeId(
          `a_text_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
        );
        const assistantEntry: TranscriptEntry = {
          id: assistantEntryId,
          role: 'assistant',
          text: responseText,
          language: languageRef.current,
          sequence: baseSequence + 1,
          createdAtMs: Date.now(),
          isPartial: false,
          ...(sanitizedRefs && sanitizedRefs.length > 0 ? { references: sanitizedRefs } : {}),
        };

        persistedTurnIdsRef.current.add(assistantEntryId);
        setTranscripts((prev) =>
          upsertStreamingTranscript(prev, {
            id: assistantEntryId,
            role: 'assistant',
            chunkText: responseText,
            language: languageRef.current,
            isPartial: false,
            references: sanitizedRefs,
          })
        );

        if (convId) {
          try {
            await persistTranscriptMessage(currentUser.uid, convId, assistantEntry);
            const firstUser = transcriptsRef.current.find((t) => t.role === 'user') || userEntry;
            await updateConversationRecord(currentUser.uid, convId, {
              title: deriveConversationTitle(firstUser.text),
              language: languageRef.current,
              voice: voiceRef.current,
              messageCount: Math.max(2, transcriptsRef.current.filter((t) => t.role !== 'system').length + 1),
              lastMessagePreview: assistantEntry.text,
            });
          } catch (persistErr) {
            console.error('Failed to persist text assistant response:', persistErr);
          }
        }
        return true;
      } catch {
        setSearchNotice({
          id: `sq_${Date.now()}`,
          query,
          message:
            'Unable to reach live search right now. Your voice assistant still works normally, and you can retry.',
          isDailyQuota: false,
          timestamp: Date.now(),
        });
        return true;
      } finally {
        setIsSubmittingText(false);
      }
    },
    [ensureConversationExists, isSubmittingText, setTranscripts]
  );

  const startNewConversation = useCallback(async () => {
    const wasActive = isSessionWantedRef.current;
    stopConversation();
    conversationIdRef.current = null;
    setActiveConversationId(null);
    persistedTurnIdsRef.current.clear();
    pendingReferencesRef.current = [];
    pendingRefsByTurnRef.current.clear();
    userTurnIdRef.current = null;
    assistantTurnIdRef.current = null;
    setTranscripts([]);
    setErrorMessage(null);
    setSearchNotice(null);
    if (wasActive) {
      isSessionWantedRef.current = true;
      await connectSession();
    }
  }, [connectSession, setActiveConversationId, setTranscripts, stopConversation]);

  // Ensure mic & audio resources are always released on unmount or user sign-out
  useEffect(() => {
    if (!user) {
      releaseAudioAndSocket(false);
    }
  }, [user, releaseAudioAndSocket]);

  useEffect(() => {
    return () => {
      releaseAudioAndSocket(false);
      if (voicePreviewAudioRef.current) {
        voicePreviewAudioRef.current.pause();
        voicePreviewAudioRef.current = null;
      }
    };
  }, [releaseAudioAndSocket]);

  return {
    orbState,
    errorMessage,
    clearError: () => setErrorMessage(null),
    statusMessage,
    languageNotice,
    searchNotice,
    isRetryingSearch,
    isSubmittingText,
    isReconnecting,
    inputLevelRef,
    outputLevelRef,
    outputFreqBinsRef,
    toggleOrb,
    stopConversation,
    stopSpeaking,
    changeLanguage,
    changeVoice,
    changeSpeechSpeed,
    previewVoice,
    submitTextProblem,
    retryOfficialSearch,
    dismissSearchNotice,
    startNewConversation,
  };
}
