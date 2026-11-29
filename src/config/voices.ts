export type VoiceLabel = 'Clear' | 'Calm' | 'Friendly' | 'Professional' | 'Warm';

export type GeminiPrebuiltVoice = 'Kore' | 'Zephyr' | 'Puck' | 'Charon' | 'Fenrir';

export interface VoiceOption {
  label: VoiceLabel;
  prebuiltName: GeminiPrebuiltVoice;
  description: string;
  previewText: string;
}

export const VOICE_OPTIONS: VoiceOption[] = [
  {
    label: 'Clear',
    prebuiltName: 'Kore',
    description: 'Crisp articulation with balanced everyday pacing.',
    previewText: 'Hello, I am KALAM AI. My voice is set to Clear for crisp everyday conversations.',
  },
  {
    label: 'Calm',
    prebuiltName: 'Zephyr',
    description: 'Gentle, composed tone suited for unhurried listening.',
    previewText: 'Hello, I am KALAM AI. Take your time whenever you are ready to speak.',
  },
  {
    label: 'Friendly',
    prebuiltName: 'Puck',
    description: 'Approachable and conversational with natural warmth.',
    previewText: 'Hi there, I am KALAM AI. Ask me anything in the language you prefer.',
  },
  {
    label: 'Professional',
    prebuiltName: 'Charon',
    description: 'Measured, resonant delivery for focused guidance.',
    previewText: 'Good day, I am KALAM AI. I am ready to assist you clearly and concisely.',
  },
  {
    label: 'Warm',
    prebuiltName: 'Fenrir',
    description: 'Rich, reassuring cadence designed for natural dialogue.',
    previewText: 'Welcome back to KALAM AI. I am listening whenever you would like to begin.',
  },
];

export const SPEECH_SPEED_OPTIONS = [
  { value: 0.85, label: 'Slower (0.85x)' },
  { value: 1.0, label: 'Standard (1.0x)' },
  { value: 1.15, label: 'Brisk (1.15x)' },
] as const;

export type SpeechSpeed = (typeof SPEECH_SPEED_OPTIONS)[number]['value'];

export function getVoiceOption(label: string): VoiceOption {
  return (
    VOICE_OPTIONS.find((option) => option.label.toLowerCase() === label.trim().toLowerCase()) ??
    VOICE_OPTIONS[0]
  );
}

export function normalizeSpeechSpeed(value: unknown): SpeechSpeed {
  if (value === 0.85 || value === 1.0 || value === 1.15) {
    return value;
  }
  return 1.0;
}
