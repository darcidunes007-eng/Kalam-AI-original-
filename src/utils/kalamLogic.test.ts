import test from 'node:test';
import assert from 'node:assert/strict';
import { getLanguageByCode, findLanguageByNameOrAlias, SUPPORTED_LANGUAGES } from '../config/languages';
import { getVoiceOption, normalizeSpeechSpeed, VOICE_OPTIONS } from '../config/voices';
import { detectControlCommand, detectLanguageSwitchCommand, detectVoiceSwitchCommand } from './voiceCommands';
import {
  attachReferencesToTranscript,
  deriveConversationTitle,
  mergeTranscriptChunk,
  sanitizeId,
  truncateText,
  upsertStreamingTranscript,
  type TranscriptEntry,
} from './transcript';
import {
  base64ToBytes,
  bytesToBase64,
  computeRmsLevel,
  downsampleFloat32,
  float32ToPcm16Bytes,
  pcm16BytesToFloat32,
  wrapPcm16AsWav,
} from './audioPcm';
import { buildKalamSystemInstruction } from './kalamPrompt';
import {
  isOfficialGovernmentHost,
  isSafeHttpUrl,
  isWebResearchNeeded,
  sanitizeReferencesForPersistence,
  splitTextWithUrls,
} from './officialReferences';
import {
  parseGroundedGuidance,
  parseQuotaMetadata,
  researchOfficialPortals,
  researchOfficialPortalsWithEnv,
  ResearchQuotaError,
  resetResearchCaches,
  SearchNotConfiguredError,
} from '../../server/officialResearch';
import { getSafeSearchDiagnostics, resolveSearchConfig } from '../../server/searchProviders';

test('language registry prioritizes Indian languages and resolves aliases', () => {
  assert.equal(getLanguageByCode('ta').name, 'Tamil');
  assert.equal(getLanguageByCode('ta').nativeName, 'தமிழ்');
  assert.equal(findLanguageByNameOrAlias('tamil')?.code, 'ta');
  assert.equal(findLanguageByNameOrAlias('தமிழ்')?.code, 'ta');
  assert.equal(findLanguageByNameOrAlias('Malayalam')?.code, 'ml');
  assert.equal(findLanguageByNameOrAlias('हिन्दी')?.code, 'hi');
  // Unsupported languages are not falsely listed
  assert.equal(SUPPORTED_LANGUAGES.some((l) => l.name === 'Santali'), false);
  assert.equal(SUPPORTED_LANGUAGES.some((l) => l.name === 'Bodo'), false);
});

test('voice registry maps descriptive labels cleanly and stays independent of language', () => {
  assert.equal(VOICE_OPTIONS.length, 5);
  assert.equal(getVoiceOption('Clear').prebuiltName, 'Kore');
  assert.equal(getVoiceOption('Calm').prebuiltName, 'Zephyr');
  assert.equal(getVoiceOption('Friendly').prebuiltName, 'Puck');
  assert.equal(getVoiceOption('Professional').prebuiltName, 'Charon');
  assert.equal(getVoiceOption('Warm').prebuiltName, 'Fenrir');
  assert.equal(normalizeSpeechSpeed(0.85), 0.85);
  assert.equal(normalizeSpeechSpeed(99), 1.0);
});

test('voice command detection identifies language switching and assistant controls', () => {
  assert.equal(detectLanguageSwitchCommand('Switch to Tamil.')?.code, 'ta');
  assert.equal(detectLanguageSwitchCommand('Please speak in Hindi.')?.code, 'hi');
  assert.equal(detectLanguageSwitchCommand('Change my language to Malayalam')?.code, 'ml');
  assert.equal(detectLanguageSwitchCommand("Let's continue in English.")?.code, 'en');
  assert.equal(detectLanguageSwitchCommand('What is the weather today?'), null);

  assert.equal(detectVoiceSwitchCommand('Switch your voice to Calm'), 'Calm');
  assert.equal(detectVoiceSwitchCommand('Use a warm voice please'), 'Warm');

  assert.deepEqual(detectControlCommand('Stop speaking.'), { type: 'stop_speaking' });
  assert.deepEqual(detectControlCommand('Speak slower please'), { type: 'set_speed', speed: 0.85 });
  assert.deepEqual(detectControlCommand('Start a new conversation'), { type: 'new_conversation' });
});

test('transcript merging deduplicates overlapping chunks and preserves monotonic order', () => {
  assert.equal(mergeTranscriptChunk('Hello', 'Hello world'), 'Hello world');
  assert.equal(mergeTranscriptChunk('Hello world', 'world'), 'Hello world');
  assert.equal(mergeTranscriptChunk('Hello', 'world'), 'Hello world');
  assert.equal(mergeTranscriptChunk('வணக்கம்', ' நண்பரே'), 'வணக்கம் நண்பரே');

  let list: TranscriptEntry[] = [];
  list = upsertStreamingTranscript(list, {
    id: 'u1',
    role: 'user',
    chunkText: 'Switch to',
    language: 'en',
    isPartial: true,
    nowMs: 1000,
  });
  list = upsertStreamingTranscript(list, {
    id: 'u1',
    role: 'user',
    chunkText: 'Switch to Tamil',
    language: 'en',
    isPartial: false,
    nowMs: 1010,
  });
  assert.equal(list.length, 1);
  assert.equal(list[0].text, 'Switch to Tamil');
  assert.equal(list[0].isPartial, false);
  assert.equal(list[0].sequence, 0);

  list = upsertStreamingTranscript(list, {
    id: 'a1',
    role: 'assistant',
    chunkText: 'நிச்சயமாக, இனி தமிழில் பேசலாம்.',
    language: 'ta',
    isPartial: false,
    nowMs: 1020,
  });
  assert.equal(list.length, 2);
  assert.equal(list[1].sequence, 1);
});

test('id and payload boundary helpers match blueprint limits', () => {
  assert.equal(sanitizeId('conv 123/abc!'), 'conv_123_abc_');
  assert.equal(truncateText('abcdef', 4), 'abc…');
  assert.equal(deriveConversationTitle('   Hello   there  '), 'Hello there');
});

test('PCM16 audio encoding, decoding, resampling, and RMS computation round-trip cleanly', () => {
  const original = new Float32Array([0, 0.5, -0.5, 0.25, -0.25]);
  const bytes = float32ToPcm16Bytes(original);
  const b64 = bytesToBase64(bytes);
  const decodedBytes = base64ToBytes(b64);
  const restored = pcm16BytesToFloat32(decodedBytes);

  assert.equal(restored.length, original.length);
  for (let i = 0; i < original.length; i++) {
    assert.ok(Math.abs(restored[i] - original[i]) < 0.001);
  }

  const downsampled = downsampleFloat32(new Float32Array(480).fill(0.5), 48000, 16000);
  assert.equal(downsampled.length, 160);
  assert.ok(Math.abs(downsampled[0] - 0.5) < 0.0001);

  assert.equal(computeRmsLevel(new Float32Array([0, 0, 0])), 0);
  assert.ok(computeRmsLevel(new Float32Array([0.2, -0.2])) > 0.5);

  const wav = wrapPcm16AsWav(new Uint8Array([1, 2, 3, 4]), 24000);
  assert.equal(wav.length, 48);
  assert.equal(String.fromCharCode(wav[0], wav[1], wav[2], wav[3]), 'RIFF');
  assert.equal(String.fromCharCode(wav[8], wav[9], wav[10], wav[11]), 'WAVE');
});

test('system instruction includes selected language, voice style, and rules', () => {
  const prompt = buildKalamSystemInstruction({
    languageCode: 'ta',
    voiceLabel: 'Calm',
    speechSpeed: 0.85,
    userName: 'Aarav',
  });
  assert.ok(prompt.includes('Tamil (தமிழ், code: ta)'));
  assert.ok(prompt.includes('Calm'));
  assert.ok(prompt.includes('slower'));
  assert.ok(prompt.includes('Aarav'));
  assert.ok(prompt.includes('lookup_official_portal'));
});

test('official references validate URLs, detect government domains, and split transcript links safely', () => {
  assert.equal(isSafeHttpUrl('https://www.tnesevai.tn.gov.in/'), true);
  assert.equal(isSafeHttpUrl('javascript:alert(1)'), false);
  assert.equal(isSafeHttpUrl('data:text/html,hi'), false);
  assert.equal(isSafeHttpUrl('http://127.0.0.1:3000'), false);
  assert.equal(isSafeHttpUrl('http://169.254.169.254/latest'), false);

  assert.equal(isOfficialGovernmentHost('www.tnesevai.tn.gov.in'), true);
  assert.equal(isOfficialGovernmentHost('pgportal.gov.in'), true);
  assert.equal(isOfficialGovernmentHost('scholarships.gov.in'), true);
  assert.equal(isOfficialGovernmentHost('tnpds.gov.in'), true);
  assert.equal(isOfficialGovernmentHost('example.com'), false);

  const segments = splitTextWithUrls('தமிழ்நாடு போர்டல் https://www.tn.gov.in/. மேலும் அறியவும்.');
  assert.deepEqual(segments, [
    { type: 'text', value: 'தமிழ்நாடு போர்டல் ' },
    { type: 'url', value: 'https://www.tn.gov.in/' },
    { type: 'text', value: '.' },
    { type: 'text', value: ' மேலும் அறியவும்.' },
  ]);

  const persisted = sanitizeReferencesForPersistence([
    {
      title: 'A'.repeat(300),
      url: 'https://pgportal.gov.in/',
      purpose: 'CPGRAMS grievance portal',
      domain: '',
      isOfficialGov: true,
      verified: true,
    },
    {
      title: 'Blocked',
      url: 'javascript:alert(1)',
      purpose: 'Should be filtered',
      domain: 'bad',
      isOfficialGov: false,
      verified: false,
    },
  ]);
  assert.equal(persisted?.length, 1);
  assert.equal(persisted?.[0].title.length, 200);
  assert.equal(persisted?.[0].domain, 'pgportal.gov.in');
});

test('transcript reference attachment preserves references across streaming merges', () => {
  const sampleRef = {
    title: 'Tamil Nadu e-Sevai',
    url: 'https://www.tnesevai.tn.gov.in/',
    purpose: 'Apply for certificates',
    domain: 'www.tnesevai.tn.gov.in',
    isOfficialGov: true,
    verified: true,
  };

  let list = upsertStreamingTranscript([], {
    id: 'a_turn_1',
    role: 'assistant',
    chunkText: 'You can apply through e-Sevai.',
    language: 'en',
    isPartial: true,
    references: [sampleRef],
  });

  list = upsertStreamingTranscript(list, {
    id: 'a_turn_1',
    role: 'assistant',
    chunkText: ' You can apply through e-Sevai. Here is the official link.',
    language: 'en',
    isPartial: false,
  });

  assert.equal(list[0].references?.length, 1);
  list = attachReferencesToTranscript(list, 'a_turn_1', [sampleRef]);
  assert.equal(list[0].references?.length, 1);
});

test('isWebResearchNeeded detects substantive citizen queries and filters casual greetings', () => {
  assert.equal(isWebResearchNeeded('Where can I complain about garbage accumulation in my locality?'), true);
  assert.equal(isWebResearchNeeded('How can I check my scholarship application status?'), true);
  assert.equal(isWebResearchNeeded('How can I submit a grievance to the Tamil Nadu government?'), true);
  assert.equal(isWebResearchNeeded('Where can I apply for government scholarships?'), true);
  assert.equal(isWebResearchNeeded('குப்பை புகார் எங்கே பதிவு செய்வது?'), true);
  assert.equal(isWebResearchNeeded('Good morning'), false);
  assert.equal(isWebResearchNeeded('Hello'), false);
});

test('parseGroundedGuidance extracts structured sections and researchOfficialPortals preserves grounded official links', async () => {
  const sampleGroundedText = [
    '[UNDERSTANDING]',
    'You want to file a civic complaint regarding garbage accumulation in your locality.',
    '[DEPARTMENT]',
    'Municipal Corporation / Swachh Bharat Mission (Urban)',
    '[SOLUTION]',
    'Submit a sanitation complaint through your municipal portal or the Swachhata citizen portal.',
    '[PORTALS]',
    '- Swachh Bharat Mission Urban | https://swachhbharatmission.ddws.gov.in/ | Official national sanitation portal | Open the citizen corner and choose your local urban body complaint option.',
    '- Greater Chennai Corporation | https://chennaicorporation.gov.in/ | Official civic body for Chennai | Open Public Grievance / Solid Waste Management and enter ward details.',
    '[DOCUMENTS]',
    '- Exact street address and ward number',
    '- Photo of garbage accumulation (optional)',
    '[NEXT_STEPS]',
    '- Open the municipal portal and select Solid Waste / Garbage complaint.',
    '- Note your complaint reference number to track resolution.',
    '[LANGUAGE_NOTE]',
    'Use the language selector in the top header to switch between English and regional languages.',
  ].join('\n');

  const parsed = parseGroundedGuidance(sampleGroundedText);
  assert.ok(parsed.understanding.includes('garbage accumulation'));
  assert.ok(parsed.department.includes('Municipal Corporation'));
  assert.equal(parsed.portals.length, 2);
  assert.equal(parsed.portals[0].url, 'https://swachhbharatmission.ddws.gov.in/');
  assert.equal(parsed.documents.length, 2);

  const mockAi = {
    models: {
      generateContent: async () => ({
        text: sampleGroundedText,
        candidates: [
          {
            groundingMetadata: {
              webSearchQueries: ['garbage accumulation complaint official portal India'],
              groundingChunks: [
                { web: { uri: 'https://swachhbharatmission.ddws.gov.in/', title: 'Swachh Bharat Mission' } },
                { web: { uri: 'https://chennaicorporation.gov.in/', title: 'Greater Chennai Corporation' } },
              ],
            },
          },
        ],
      }),
    },
  };

  const result = await researchOfficialPortals(mockAi as never, {
    query: 'Where can I complain about garbage accumulation in my locality?',
    languageName: 'English',
  });

  assert.ok(result.references.length >= 1);
  assert.equal(result.references[0].isOfficialGov, true);
  assert.ok(result.references[0].url.startsWith('https://'));
  assert.equal(result.searchQueries.length, 1);
});

test('researchOfficialPortals falls back to gemini-3.1-flash-lite on 429 and caches verified results', async () => {
  resetResearchCaches();
  const calledModels: string[] = [];

  const fallbackMockAi = {
    models: {
      generateContent: async (params: { model: string }) => {
        calledModels.push(params.model);
        if (params.model === 'gemini-4-hydrogen') {
          const err = new Error('RESOURCE_EXHAUSTED 429') as Error & { status?: number };
          err.status = 429;
          throw err;
        }
        return {
          text: [
            '[UNDERSTANDING]',
            'Check scholarship application status in India.',
            '[DEPARTMENT]',
            'National Scholarship Portal (Ministry of Electronics & IT)',
            '[SOLUTION]',
            'Track your status on scholarships.gov.in.',
            '[PORTALS]',
            '- National Scholarship Portal | https://scholarships.gov.in/ | Official scholarship application and status portal | Log in under Applicants Corner with your Application ID.',
          ].join('\n'),
          candidates: [
            {
              groundingMetadata: {
                webSearchQueries: ['scholarship application status India'],
                groundingChunks: [
                  { web: { uri: 'https://scholarships.gov.in/', title: 'National Scholarship Portal' } },
                ],
              },
            },
          ],
        };
      },
    },
  };

  const first = await researchOfficialPortals(fallbackMockAi as never, {
    query: 'How can I check my scholarship application status?',
    languageName: 'English',
  });
  assert.deepEqual(calledModels, ['gemini-4-hydrogen', 'gemini-3.1-flash-lite']);
  assert.equal(first.references[0].domain, 'scholarships.gov.in');

  // Second identical query should return from cache with zero additional API calls
  const second = await researchOfficialPortals(fallbackMockAi as never, {
    query: 'How can I check my scholarship application status?',
    languageName: 'English',
  });
  assert.equal(calledModels.length, 2);
  assert.equal(second.references[0].url, first.references[0].url);
  resetResearchCaches();
});

test('parseQuotaMetadata distinguishes daily vs per-minute quota limits and parses retryDelay', () => {
  const dailyErr = new Error(
    'ApiError: {"error":{"code":429,"message":"You exceeded your current quota... quotaId: GenerateRequestsPerDayPerProjectPerModel-FreeTier ... retry in 47m44s"}}'
  );
  const dailyMeta = parseQuotaMetadata(dailyErr);
  assert.equal(dailyMeta.isDailyQuota, true);

  const rpmErr = new Error(
    'ApiError: {"error":{"code":429,"message":"Quota exceeded PerMinute","details":[{"retryDelay":"42s"}]}}'
  );
  const rpmMeta = parseQuotaMetadata(rpmErr);
  assert.equal(rpmMeta.isDailyQuota, false);
  assert.equal(rpmMeta.retryAfterSeconds, 42);
});

test('researchOfficialPortals throws ResearchQuotaError when exhausted and supports bypassCooldown retry', async () => {
  resetResearchCaches();
  let quotaExhausted = true;
  let calls = 0;

  const mockAi = {
    models: {
      generateContent: async () => {
        calls++;
        if (quotaExhausted) {
          const err = new Error(
            '429 RESOURCE_EXHAUSTED GenerateRequestsPerDayPerProjectPerModel-FreeTier "retryDelay":"30s"'
          ) as Error & { status?: number };
          err.status = 429;
          throw err;
        }
        return {
          text: [
            '[UNDERSTANDING]',
            'Submit a grievance to the Tamil Nadu government.',
            '[DEPARTMENT]',
            'Chief Minister Special Cell, Tamil Nadu',
            '[SOLUTION]',
            'Submit your grievance online at cmcell.tn.gov.in.',
            '[PORTALS]',
            '- CM Special Cell | https://cmcell.tn.gov.in/ | Official Tamil Nadu grievance portal | Register and track your petition online.',
          ].join('\n'),
          candidates: [
            {
              groundingMetadata: {
                webSearchQueries: ['Tamil Nadu grievance portal'],
                groundingChunks: [
                  { web: { uri: 'https://cmcell.tn.gov.in/', title: 'CM Special Cell' } },
                ],
              },
            },
          ],
        };
      },
    },
  };

  await assert.rejects(
    () =>
      researchOfficialPortals(mockAi as never, {
        query: 'How can I submit a grievance to the Tamil Nadu government?',
        languageName: 'English',
      }),
    (err: unknown) => {
      assert.ok(err instanceof ResearchQuotaError);
      assert.equal(err.isDailyQuota, true);
      assert.equal(err.retryAfterSeconds, 30);
      return true;
    }
  );
  const callsAfterExhausted = calls;
  assert.equal(callsAfterExhausted, 2);

  // During cooldown without bypassCooldown, it fails fast without hitting API
  await assert.rejects(
    () =>
      researchOfficialPortals(mockAi as never, {
        query: 'How can I submit a grievance to the Tamil Nadu government?',
        languageName: 'English',
      }),
    ResearchQuotaError
  );
  assert.equal(calls, callsAfterExhausted);

  // Explicit user retry (bypassCooldown: true) clears cooldown and succeeds once quota recovers
  quotaExhausted = false;
  const retried = await researchOfficialPortals(mockAi as never, {
    query: 'How can I submit a grievance to the Tamil Nadu government?',
    languageName: 'English',
    bypassCooldown: true,
  });
  assert.ok(calls > callsAfterExhausted);
  assert.equal(retried.references[0].domain, 'cmcell.tn.gov.in');
  resetResearchCaches();
});

test('resolveSearchConfig selects configured backend search provider and never leaks secret values', async () => {
  const keys = [
    'SEARCH_API_KEY',
    'GOOGLE_SEARCH_API_KEY',
    'GEMINI_API_KEY',
    'TAVILY_API_KEY',
    'BRAVE_SEARCH_API_KEY',
    'SERPER_API_KEY',
    'GOOGLE_CSE_ID',
    'GOOGLE_SEARCH_CX',
    'SEARCH_ENGINE_ID',
  ] as const;

  const saved: Record<string, string | undefined> = {};
  for (const k of keys) saved[k] = process.env[k];

  const clearAll = () => {
    for (const k of keys) delete process.env[k];
  };

  try {
    resetResearchCaches();
    clearAll();

    // No keys -> none & SearchNotConfiguredError
    assert.equal(resolveSearchConfig().provider, 'none');
    assert.equal(getSafeSearchDiagnostics().searchReady, false);
    await assert.rejects(
      () => researchOfficialPortalsWithEnv({ query: 'Tamil Nadu ration card status' }),
      SearchNotConfiguredError
    );

    // Distinct SEARCH_API_KEY (AIza...) + GEMINI_API_KEY -> gemini_grounding using SEARCH_API_KEY first with fallbackGeminiKey
    clearAll();
    process.env.SEARCH_API_KEY = 'AIza_test_search_only_key';
    process.env.GEMINI_API_KEY = 'AIza_test_gemini_only_key';
    const googleConfig = resolveSearchConfig();
    assert.equal(googleConfig.provider, 'gemini_grounding');
    assert.equal(googleConfig.apiKey, 'AIza_test_search_only_key');
    assert.equal(googleConfig.fallbackGeminiKey, 'AIza_test_gemini_only_key');

    // Tavily prefix in SEARCH_API_KEY -> tavily provider
    clearAll();
    process.env.SEARCH_API_KEY = 'tvly-test-secret-123';
    process.env.GEMINI_API_KEY = 'AIza_test_gemini_only_key';
    const tavilyConfig = resolveSearchConfig();
    assert.equal(tavilyConfig.provider, 'tavily');
    assert.equal(tavilyConfig.apiKey, 'tvly-test-secret-123');
    assert.equal(tavilyConfig.geminiSynthesisKey, 'AIza_test_gemini_only_key');

    // Brave prefix in SEARCH_API_KEY -> brave provider
    clearAll();
    process.env.SEARCH_API_KEY = 'BSA_test_secret_456';
    assert.equal(resolveSearchConfig().provider, 'brave');

    // Explicit SERPER_API_KEY -> serper provider
    clearAll();
    process.env.SERPER_API_KEY = 'serper_hex_token_789';
    assert.equal(resolveSearchConfig().provider, 'serper');

    // GOOGLE_CSE_ID + SEARCH_API_KEY -> google_cse
    clearAll();
    process.env.SEARCH_API_KEY = 'AIza_test_cse_key';
    process.env.GOOGLE_CSE_ID = 'cse_cx_123';
    const cseConfig = resolveSearchConfig();
    assert.equal(cseConfig.provider, 'google_cse');
    assert.equal(cseConfig.cseId, 'cse_cx_123');

    // Safe diagnostics only expose var names, never key values
    const diag = getSafeSearchDiagnostics();
    assert.equal(diag.searchReady, true);
    assert.equal(diag.provider, 'google_cse');
    assert.deepEqual(diag.configuredVars.sort(), ['GOOGLE_CSE_ID', 'SEARCH_API_KEY']);
    assert.equal(JSON.stringify(diag).includes('AIza_test_cse_key'), false);
    assert.equal(JSON.stringify(diag).includes('cse_cx_123'), false);
  } finally {
    for (const k of keys) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
    resetResearchCaches();
  }
});




