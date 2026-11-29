import { findLanguageByNameOrAlias, SUPPORTED_LANGUAGES, type SupportedLanguage } from '../config/languages';
import { getVoiceOption, type VoiceLabel } from '../config/voices';

export type VoiceControlAction =
  | { type: 'switch_language'; language: SupportedLanguage }
  | { type: 'switch_voice'; voice: VoiceLabel }
  | { type: 'set_speed'; speed: 0.85 | 1.0 | 1.15 }
  | { type: 'stop_speaking' }
  | { type: 'new_conversation' };

const LANGUAGE_SWITCH_PATTERNS = [
  /\b(?:switch|change|set|continue|talk|speak|reply|respond|converse)\b[^.?!]{0,35}\b(?:to|in)\s+([a-zA-Z\u0900-\u0DFF\u0600-\u06FF\u3040-\u30FF]+)/i,
  /\b(?:let'?s|please|can\s+you|could\s+you)?\s*(?:speak|talk|continue|reply)\s+in\s+([a-zA-Z\u0900-\u0DFF\u0600-\u06FF\u3040-\u30FF]+)/i,
];

export function detectLanguageSwitchCommand(transcript: string): SupportedLanguage | null {
  const clean = transcript.trim();
  if (!clean) return null;

  for (const pattern of LANGUAGE_SWITCH_PATTERNS) {
    const match = clean.match(pattern);
    if (match?.[1]) {
      const found = findLanguageByNameOrAlias(match[1]);
      if (found) return found;
    }
  }

  // Also check explicit native-script switch phrases when paired with common request words
  const lower = clean.toLowerCase();
  if (
    lower.includes('language') ||
    lower.includes('மொழி') ||
    lower.includes('भाषा') ||
    lower.includes('பேசு') ||
    lower.includes('बोल')
  ) {
    for (const lang of SUPPORTED_LANGUAGES) {
      if (
        lower.includes(lang.name.toLowerCase()) ||
        lang.aliases.some((alias) => lower.includes(alias.toLowerCase()))
      ) {
        return lang;
      }
    }
  }

  return null;
}

export function detectVoiceSwitchCommand(transcript: string): VoiceLabel | null {
  const clean = transcript.trim().toLowerCase();
  if (!clean) return null;

  if (
    /\b(?:switch|change|use|set)\b[^.?!]{0,30}\bvoice\b/i.test(clean) ||
    /\b(?:clear|calm|friendly|professional|warm)\s+voice\b/i.test(clean)
  ) {
    const labels: VoiceLabel[] = ['Clear', 'Calm', 'Friendly', 'Professional', 'Warm'];
    for (const label of labels) {
      if (new RegExp(`\\b${label.toLowerCase()}\\b`, 'i').test(clean)) {
        return getVoiceOption(label).label;
      }
    }
  }
  return null;
}

export function detectControlCommand(transcript: string): VoiceControlAction | null {
  const clean = transcript.trim().toLowerCase();
  if (!clean) return null;

  if (/^(?:stop speaking|stop talking|be quiet|quiet please|silence|stop)\.?$/i.test(clean)) {
    return { type: 'stop_speaking' };
  }

  if (
    /\b(?:start\s+(?:a\s+)?new\s+conversation|new\s+chat|clear\s+conversation)\b/i.test(clean)
  ) {
    return { type: 'new_conversation' };
  }

  if (/\b(?:speak\s+slower|slow\s+down|slower\s+please)\b/i.test(clean)) {
    return { type: 'set_speed', speed: 0.85 };
  }

  if (/\b(?:speak\s+faster|faster\s+please)\b/i.test(clean)) {
    return { type: 'set_speed', speed: 1.15 };
  }

  if (/\b(?:normal\s+speed|standard\s+speed|regular\s+speed)\b/i.test(clean)) {
    return { type: 'set_speed', speed: 1.0 };
  }

  const switchedLang = detectLanguageSwitchCommand(transcript);
  if (switchedLang) {
    return { type: 'switch_language', language: switchedLang };
  }

  const switchedVoice = detectVoiceSwitchCommand(transcript);
  if (switchedVoice) {
    return { type: 'switch_voice', voice: switchedVoice };
  }

  return null;
}
