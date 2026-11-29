export type LanguageSupportTier = 'full' | 'beta';

export interface SupportedLanguage {
  code: string;
  name: string;
  nativeName: string;
  tier: LanguageSupportTier;
  region: 'indian' | 'global';
  rtl?: boolean;
  aliases: string[];
}

/**
 * Languages verified against Gemini 3.8 Live native audio capabilities.
 * Prioritises Indian languages first, followed by widely supported global languages.
 * Only languages with real native-audio support are included; ultra-low-resource
 * languages without reliable live speech support are intentionally omitted rather
 * than falsely advertised.
 */
export const SUPPORTED_LANGUAGES: SupportedLanguage[] = [
  {
    code: 'en',
    name: 'English',
    nativeName: 'English',
    tier: 'full',
    region: 'indian',
    aliases: ['english', 'angrezi', 'ஆங்கிலம்', 'अंग्रेजी'],
  },
  {
    code: 'ta',
    name: 'Tamil',
    nativeName: 'தமிழ்',
    tier: 'full',
    region: 'indian',
    aliases: ['tamil', 'tamizh', 'தமிழ்', 'तमिल'],
  },
  {
    code: 'hi',
    name: 'Hindi',
    nativeName: 'हिन्दी',
    tier: 'full',
    region: 'indian',
    aliases: ['hindi', 'हिन्दी', 'हिंदी', 'இந்தி'],
  },
  {
    code: 'te',
    name: 'Telugu',
    nativeName: 'తెలుగు',
    tier: 'full',
    region: 'indian',
    aliases: ['telugu', 'తెలుగు', 'तेलुगु', 'தெலுங்கு'],
  },
  {
    code: 'ml',
    name: 'Malayalam',
    nativeName: 'മലയാളം',
    tier: 'full',
    region: 'indian',
    aliases: ['malayalam', 'മലയാളം', 'मलयालम', 'மலையாளம்'],
  },
  {
    code: 'kn',
    name: 'Kannada',
    nativeName: 'ಕನ್ನಡ',
    tier: 'full',
    region: 'indian',
    aliases: ['kannada', 'ಕನ್ನಡ', 'कन्नड़', 'கன்னடம்'],
  },
  {
    code: 'bn',
    name: 'Bengali',
    nativeName: 'বাংলা',
    tier: 'full',
    region: 'indian',
    aliases: ['bengali', 'bangla', 'বাংলা', 'बंगाली'],
  },
  {
    code: 'mr',
    name: 'Marathi',
    nativeName: 'मराठी',
    tier: 'full',
    region: 'indian',
    aliases: ['marathi', 'मराठी'],
  },
  {
    code: 'gu',
    name: 'Gujarati',
    nativeName: 'ગુજરાતી',
    tier: 'full',
    region: 'indian',
    aliases: ['gujarati', 'ગુજરાતી', 'गुजराती'],
  },
  {
    code: 'pa',
    name: 'Punjabi',
    nativeName: 'ਪੰਜਾਬੀ',
    tier: 'full',
    region: 'indian',
    aliases: ['punjabi', 'ਪੰਜਾਬੀ', 'पंजाबी'],
  },
  {
    code: 'ur',
    name: 'Urdu',
    nativeName: 'اردو',
    tier: 'full',
    region: 'indian',
    rtl: true,
    aliases: ['urdu', 'اردو', 'उर्दू'],
  },
  {
    code: 'or',
    name: 'Odia',
    nativeName: 'ଓଡ଼ିଆ',
    tier: 'beta',
    region: 'indian',
    aliases: ['odia', 'oriya', 'ଓଡ଼ିଆ', 'ओड़िया'],
  },
  {
    code: 'as',
    name: 'Assamese',
    nativeName: 'অসমীয়া',
    tier: 'beta',
    region: 'indian',
    aliases: ['assamese', 'axomiya', 'অসমীয়া', 'असमिया'],
  },
  {
    code: 'ne',
    name: 'Nepali',
    nativeName: 'नेपाली',
    tier: 'beta',
    region: 'indian',
    aliases: ['nepali', 'नेपाली'],
  },
  {
    code: 'kok',
    name: 'Konkani',
    nativeName: 'कोंकणी',
    tier: 'beta',
    region: 'indian',
    aliases: ['konkani', 'कोंकणी'],
  },
  {
    code: 'sa',
    name: 'Sanskrit',
    nativeName: 'संस्कृतम्',
    tier: 'beta',
    region: 'indian',
    aliases: ['sanskrit', 'संस्कृतम्', 'संस्कृत'],
  },
  {
    code: 'ar',
    name: 'Arabic',
    nativeName: 'العربية',
    tier: 'full',
    region: 'global',
    rtl: true,
    aliases: ['arabic', 'العربية'],
  },
  {
    code: 'es',
    name: 'Spanish',
    nativeName: 'Español',
    tier: 'full',
    region: 'global',
    aliases: ['spanish', 'español', 'espanol'],
  },
  {
    code: 'fr',
    name: 'French',
    nativeName: 'Français',
    tier: 'full',
    region: 'global',
    aliases: ['french', 'français', 'francais'],
  },
  {
    code: 'de',
    name: 'German',
    nativeName: 'Deutsch',
    tier: 'full',
    region: 'global',
    aliases: ['german', 'deutsch'],
  },
  {
    code: 'ja',
    name: 'Japanese',
    nativeName: '日本語',
    tier: 'full',
    region: 'global',
    aliases: ['japanese', '日本語'],
  },
];

export const UNSUPPORTED_NATIVE_AUDIO_LANGUAGES = [
  'Manipuri',
  'Bodo',
  'Dogri',
  'Kashmiri',
  'Santali',
  'Maithili',
  'Sindhi',
];

export function getLanguageByCode(code: string): SupportedLanguage {
  const normalized = code.trim().toLowerCase();
  return (
    SUPPORTED_LANGUAGES.find((lang) => lang.code.toLowerCase() === normalized) ??
    SUPPORTED_LANGUAGES[0]
  );
}

export function findLanguageByNameOrAlias(query: string): SupportedLanguage | null {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return null;
  for (const lang of SUPPORTED_LANGUAGES) {
    if (
      lang.code.toLowerCase() === normalized ||
      lang.name.toLowerCase() === normalized ||
      lang.nativeName.toLowerCase() === normalized ||
      lang.aliases.some((alias) => alias.toLowerCase() === normalized)
    ) {
      return lang;
    }
  }
  return null;
}
