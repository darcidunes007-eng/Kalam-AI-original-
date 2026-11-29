export interface OfficialWebsiteReference {
  title: string;
  url: string;
  purpose: string;
  howToUse?: string;
  domain: string;
  isOfficialGov: boolean;
  verified: boolean;
}

const GOV_DOMAIN_PATTERNS = [
  /\.gov\.in$/i,
  /\.nic\.in$/i,
  /\.gov$/i,
  /\.ac\.in$/i,
  /\.res\.in$/i,
  /\.org\.in$/i,
  /^(?:www\.)?india\.gov\.in$/i,
  /^(?:www\.)?tn\.gov\.in$/i,
];

export function extractSafeHostname(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return '';
    }
    return parsed.hostname.toLowerCase();
  } catch {
    return '';
  }
}

export function isSafeHttpUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return false;
    }
    const host = parsed.hostname.toLowerCase();
    if (
      !host ||
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '0.0.0.0' ||
      host === '::1' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.startsWith('169.254.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function isOfficialGovernmentHost(hostname: string): boolean {
  const clean = hostname.trim().toLowerCase();
  if (!clean) return false;
  return GOV_DOMAIN_PATTERNS.some((pattern) => pattern.test(clean));
}

export interface TextSegment {
  type: 'text' | 'url';
  value: string;
}

const INLINE_URL_REGEX = /(https?:\/\/[^\s<>()[\]"']+)/gi;

/**
 * Splits transcript text into safe plain-text and clickable URL segments
 * without using raw HTML injection.
 */
export function splitTextWithUrls(text: string): TextSegment[] {
  if (!text) return [];
  const segments: TextSegment[] = [];
  let lastIndex = 0;

  for (const match of text.matchAll(INLINE_URL_REGEX)) {
    const idx = match.index ?? 0;
    let rawUrl = match[0];

    // Strip trailing punctuation often attached by sentence transcription
    let trailing = '';
    while (/[.,!?;:)'"\]]$/.test(rawUrl)) {
      trailing = rawUrl.slice(-1) + trailing;
      rawUrl = rawUrl.slice(0, -1);
    }

    if (idx > lastIndex) {
      segments.push({ type: 'text', value: text.slice(lastIndex, idx) });
    }

    if (isSafeHttpUrl(rawUrl)) {
      segments.push({ type: 'url', value: rawUrl });
    } else {
      segments.push({ type: 'text', value: rawUrl });
    }

    if (trailing) {
      segments.push({ type: 'text', value: trailing });
    }

    lastIndex = idx + match[0].length;
  }

  if (lastIndex < text.length) {
    segments.push({ type: 'text', value: text.slice(lastIndex) });
  }

  return segments.length > 0 ? segments : [{ type: 'text', value: text }];
}

export function sanitizeReferencesForPersistence(
  refs: OfficialWebsiteReference[] | undefined
): OfficialWebsiteReference[] | undefined {
  if (!Array.isArray(refs) || refs.length === 0) return undefined;
  const cleaned = refs
    .filter((r) => r && isSafeHttpUrl(r.url))
    .slice(0, 5)
    .map((r) => {
      const domain = (r.domain || extractSafeHostname(r.url)).slice(0, 160);
      return {
        title: String(r.title || domain).trim().slice(0, 200),
        url: String(r.url).trim().slice(0, 500),
        purpose: String(r.purpose || 'Official public service information portal.').trim().slice(0, 400),
        ...(r.howToUse ? { howToUse: String(r.howToUse).trim().slice(0, 500) } : {}),
        domain,
        isOfficialGov: Boolean(r.isOfficialGov),
        verified: Boolean(r.verified),
      };
    });
  return cleaned.length > 0 ? cleaned : undefined;
}

const CHAT_GREETINGS = /^(hi|hello|hey|greetings|good\s+morning|good\s+evening|thanks|thank\s+you|ok|okay|bye|vanakkam|namaste)\W*$/i;

/**
 * Determines whether a spoken user question likely requires live official
 * government or public-service web research.
 */
export function isWebResearchNeeded(query: string): boolean {
  const normalized = query.trim();
  if (normalized.length < 3) return false;
  if (CHAT_GREETINGS.test(normalized)) return false;
  return true;
}


