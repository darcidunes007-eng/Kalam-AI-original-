import dns from 'node:dns/promises';
import net from 'node:net';
import type { GoogleGenAI } from '@google/genai';
import {
  extractSafeHostname,
  isOfficialGovernmentHost,
  isSafeHttpUrl,
  type OfficialWebsiteReference,
} from '../src/utils/officialReferences.ts';
import {
  createGeminiClientForKey,
  queryExternalSearchProvider,
  resolveSearchConfig,
  SearchProviderHttpError,
  type ExternalSearchHit,
} from './searchProviders.ts';

interface GroundingResearchInput {
  query: string;
  region?: string;
  languageName?: string;
  bypassCooldown?: boolean;
}

export interface GroundingResearchResult {
  understanding: string;
  department: string;
  summary: string;
  references: OfficialWebsiteReference[];
  requiredDocuments: string[];
  nextSteps: string[];
  portalLanguageNotes: string;
  searchQueries: string[];
  unverifiedWarning?: string;
}
export function buildTamilNaduGrievanceFallback(): GroundingResearchResult {
  return {
    understanding:
      'The user wants to submit a public or civic grievance in Tamil Nadu.',
    department:
      'Tamil Nadu CM Helpline – Mudhalvarin Mugavari',
    summary:
      'Live search is temporarily unavailable because the search quota has been exhausted. The following is a known Tamil Nadu government grievance portal, but it has not been live-verified during this request.',
    references: [
      {
        title: 'Tamil Nadu CM Helpline – Mudhalvarin Mugavari',
        url: 'https://cmhelpline.tnega.org/portal/en/home',
        purpose:
          'Known official Tamil Nadu grievance portal for public issues and government service complaints. Not live-verified during this request.',
        howToUse:
          'Sign in using your mobile number and OTP or your account credentials. Select File a Grievance, describe your issue, complete the form and submit. Save the acknowledgement to track your complaint.',
        domain: 'cmhelpline.tnega.org',
        isOfficialGov: true,
        verified: false,
      },
      {
        title: 'Tamil Nadu CM Helpline – Official FAQs',
        url: 'https://cmhelpline.tnega.org/portal/en/kb/articles/tamil-nadu-cm-helpline-faqs',
        purpose:
          'Official guidance about complaint submission, categories and tracking.',
        howToUse:
          'Refer to the FAQs for additional complaint-submission instructions and alternative contact methods.',
        domain: 'cmhelpline.tnega.org',
        isOfficialGov: true,
        verified: false,
      },
    ],
    requiredDocuments: [
      'Mobile number for OTP login',
      'Complaint details, including date and exact location',
      'Supporting photograph or document, if available',
    ],
    nextSteps: [
      'Open the Tamil Nadu CM Helpline portal.',
      'Sign in using your mobile number and OTP or account credentials.',
      'Select File a Grievance.',
      'Describe the problem clearly, including the location, date and nearby landmark.',
      'If you do not know the responsible department, choose Other Petitions.',
      'Attach supporting evidence if available and submit the complaint.',
      'Save the acknowledgement number and track the complaint under My Dashboard.',
      'You can also call the CM Helpline at 1100, which operates from 7 AM to 10 PM daily.',
    ],
    portalLanguageNotes:
      'Complaints can be submitted in Tamil or English.',
    searchQueries: [],
    unverifiedWarning:
      'Live search quota is exhausted. These are known official portal references, but they have not been live-verified during this request. Please confirm current details on the portal.',
  };
}

export function parseQuotaMetadata(err: unknown): {
  isDailyQuota: boolean;
  retryAfterSeconds?: number;
} {
  const msg = err instanceof Error ? err.message : String(err);
  const isDailyQuota =
    /per\s*day|PerDay|daily|GenerateRequestsPerDay/i.test(msg) ||
    (/exceeded your current quota/i.test(msg) && !/PerMinute|per\s*minute/i.test(msg));

  let retryAfterSeconds: number | undefined;
  const delayMatch = msg.match(/"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/i) || msg.match(/retry in (\d+)/i);
  if (delayMatch) {
    const parsed = Math.ceil(Number(delayMatch[1]));
    if (Number.isFinite(parsed) && parsed > 0) {
      retryAfterSeconds = parsed;
    }
  }

  return { isDailyQuota, retryAfterSeconds };
}

export class ResearchQuotaError extends Error {
  readonly isDailyQuota: boolean;
  readonly retryAfterSeconds?: number;

  constructor(
    message = 'Daily free-tier web search quota reached.',
    meta?: { isDailyQuota?: boolean; retryAfterSeconds?: number }
  ) {
    super(message);
    this.name = 'ResearchQuotaError';
    this.isDailyQuota = meta?.isDailyQuota ?? true;
    this.retryAfterSeconds = meta?.retryAfterSeconds;
  }
}

export class SearchNotConfiguredError extends Error {
  constructor(
    message = 'Live web search is not configured yet. Please set SEARCH_API_KEY or GEMINI_API_KEY in Settings > Secrets.'
  ) {
    super(message);
    this.name = 'SearchNotConfiguredError';
  }
}

export function isQuotaExhaustedError(err: unknown): boolean {
  if (err instanceof ResearchQuotaError) return true;
  const msg = err instanceof Error ? err.message : String(err);
  const status = (err as { status?: number })?.status;
  return status === 429 || msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED');
}

const researchResultCache = new Map<string, { expiresAt: number; result: GroundingResearchResult }>();
let hydrogenCooldownUntil = 0;
let liteCooldownUntil = 0;

export function resetResearchCaches(): void {
  researchResultCache.clear();
  hydrogenCooldownUntil = 0;
  liteCooldownUntil = 0;
}

const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

function isPrivateIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    if (parts[0] === 10 || parts[0] === 127 || parts[0] === 0) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    if (parts[0] >= 224) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    return (
      lower === '::1' ||
      lower === '::' ||
      lower.startsWith('fc') ||
      lower.startsWith('fd') ||
      lower.startsWith('fe80:')
    );
  }
  return true;
}

async function assertPublicDns(hostname: string): Promise<boolean> {
  try {
    if (net.isIP(hostname)) {
      return !isPrivateIp(hostname);
    }
    const records = await dns.lookup(hostname, { all: true });
    if (!records || records.length === 0) return false;
    return records.every((rec) => !isPrivateIp(rec.address));
  } catch {
    return false;
  }
}

function isGroundingRedirectHost(hostname: string): boolean {
  return hostname === 'vertexaisearch.cloud.google.com' || hostname.endsWith('.googleusercontent.com');
}

/**
 * Resolves Google Search grounding redirect links and checks live reachability
 * without SSRF risk. Rejects 404/410 and unresolvable domains, while preserving
 * DNS-verified official government domains whose firewalls drop datacenter bots.
 */
export async function verifyAndResolveUrl(
  rawUrl: string,
  fromGrounding = true
): Promise<{
  reachable: boolean;
  httpVerified: boolean;
  finalUrl: string;
  hostname: string;
}> {
  if (!isSafeHttpUrl(rawUrl)) {
    return { reachable: false, httpVerified: false, finalUrl: rawUrl, hostname: '' };
  }

  let currentUrl = rawUrl.trim();
  const maxHops = 4;

  for (let hop = 0; hop <= maxHops; hop++) {
    const hostname = extractSafeHostname(currentUrl);
    if (!hostname || !(await assertPublicDns(hostname))) {
      return { reachable: false, httpVerified: false, finalUrl: currentUrl, hostname: '' };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);

    try {
      const response = await fetch(currentUrl, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': BROWSER_USER_AGENT,
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'en-IN,en;q=0.9,ta;q=0.8',
        },
      });
      clearTimeout(timer);

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        if (location) {
          const nextUrl = new URL(location, currentUrl).toString();
          if (isSafeHttpUrl(nextUrl)) {
            currentUrl = nextUrl;
            continue;
          }
        }
      }

      // Reject explicitly missing/removed pages
      if (response.status === 404 || response.status === 410) {
        return {
          reachable: false,
          httpVerified: false,
          finalUrl: currentUrl,
          hostname,
        };
      }

      // 2xx, 3xx, or WAF 403/405 indicate a live server
      const reachable =
        (response.status >= 200 && response.status < 400) ||
        response.status === 403 ||
        response.status === 405;

      return {
        reachable,
        httpVerified: reachable,
        finalUrl: currentUrl,
        hostname,
      };
    } catch {
      clearTimeout(timer);

      // Try HEAD fallback once on current hop
      try {
        const headCtrl = new AbortController();
        const headTimer = setTimeout(() => headCtrl.abort(), 3000);
        const headRes = await fetch(currentUrl, {
          method: 'HEAD',
          redirect: 'follow',
          signal: headCtrl.signal,
          headers: { 'User-Agent': BROWSER_USER_AGENT },
        });
        clearTimeout(headTimer);

        const resolvedUrl = headRes.url || currentUrl;
        const finalHost = extractSafeHostname(resolvedUrl);
        if (
          isSafeHttpUrl(resolvedUrl) &&
          finalHost &&
          !isGroundingRedirectHost(finalHost) &&
          headRes.status !== 404 &&
          headRes.status !== 410
        ) {
          const ok =
            (headRes.status >= 200 && headRes.status < 400) ||
            headRes.status === 403 ||
            headRes.status === 405;
          if (ok) {
            return {
              reachable: true,
              httpVerified: true,
              finalUrl: resolvedUrl,
              hostname: finalHost,
            };
          }
        }
      } catch {
        // Proceed to DNS/official-domain fallback check below
      }

      // Many authentic Indian & Tamil Nadu .gov.in/.nic.in portals drop/tarpit datacenter IPs.
      // If Google Search grounding resolved to a real non-redirect official domain with valid public DNS, keep it.
      if (
        fromGrounding &&
        !isGroundingRedirectHost(hostname) &&
        isOfficialGovernmentHost(hostname) &&
        (await assertPublicDns(hostname))
      ) {
        return {
          reachable: true,
          httpVerified: false,
          finalUrl: currentUrl,
          hostname,
        };
      }

      return { reachable: false, httpVerified: false, finalUrl: currentUrl, hostname };
    }
  }

  const finalHost = extractSafeHostname(currentUrl);
  const keepAfterMaxHops =
    fromGrounding &&
    Boolean(finalHost) &&
    !isGroundingRedirectHost(finalHost) &&
    isOfficialGovernmentHost(finalHost) &&
    (await assertPublicDns(finalHost));

  return {
    reachable: keepAfterMaxHops,
    httpVerified: false,
    finalUrl: currentUrl,
    hostname: finalHost,
  };
}

interface ParsedPortalBlock {
  name: string;
  url: string;
  purpose: string;
  howToUse: string;
}

export function parseGroundedGuidance(rawText: string): {
  understanding: string;
  department: string;
  solution: string;
  portals: ParsedPortalBlock[];
  documents: string[];
  nextSteps: string[];
  languageNote: string;
} {
  const getSection = (tag: string): string => {
    const regex = new RegExp(
      `\\[${tag}\\]([\\s\\S]*?)(?=\\n\\s*\\[(?:UNDERSTANDING|DEPARTMENT|SOLUTION|PORTALS|DOCUMENTS|NEXT_STEPS|LANGUAGE_NOTE)\\]|$)`,
      'i'
    );
    const match = rawText.match(regex);
    return match ? match[1].trim() : '';
  };

  const understanding = getSection('UNDERSTANDING');
  const department = getSection('DEPARTMENT');
  const solution = getSection('SOLUTION');
  const portalsBlock = getSection('PORTALS');
  const docsBlock = getSection('DOCUMENTS');
  const stepsBlock = getSection('NEXT_STEPS');
  const languageNote = getSection('LANGUAGE_NOTE');

  const portals: ParsedPortalBlock[] = [];
  if (portalsBlock) {
    for (const rawLine of portalsBlock.split('\n')) {
      const line = rawLine.replace(/^[\s*\-•\d.]+/, '').trim();
      if (!line) continue;
      const parts = line.split('|').map((p) => p.trim());
      if (parts.length >= 2) {
        const urlMatch = parts[1].match(/https?:\/\/[^\s<>()[\]"']+/i);
        portals.push({
          name: parts[0].slice(0, 200),
          url: urlMatch ? urlMatch[0].replace(/[.,!?;:)'"\]]+$/, '') : '',
          purpose: (parts[2] || '').slice(0, 400),
          howToUse: (parts[3] || '').slice(0, 500),
        });
      }
    }
  }

  const splitBullets = (block: string, maxItems: number): string[] =>
    block
      .split('\n')
      .map((l) => l.replace(/^[\s*\-•\d.]+/, '').trim())
      .filter((l) => l.length > 2)
      .slice(0, maxItems);

  return {
    understanding,
    department,
    solution,
    portals,
    documents: splitBullets(docsBlock, 8),
    nextSteps: splitBullets(stepsBlock, 6),
    languageNote,
  };
}

function normalizeUrlKey(rawUrl: string): string {
  try {
    const u = new URL(rawUrl);
    return `${u.hostname.replace(/^www\./, '').toLowerCase()}${u.pathname.replace(/\/+$/, '')}`;
  } catch {
    return rawUrl.toLowerCase();
  }
}

export async function researchOfficialPortals(
  ai: GoogleGenAI,
  input: GroundingResearchInput
): Promise<GroundingResearchResult> {
  const regionNote = input.region
    ? `Jurisdiction/location: ${input.region}.`
    : 'Jurisdiction: India (prioritize official Government of India portals such as .gov.in / .nic.in and Tamil Nadu government portals when relevant).';
  const langNote = input.languageName || 'English';

  const cacheKey = `${input.query.trim().toLowerCase()}|${(input.region || '').trim().toLowerCase()}|${langNote.toLowerCase()}`;
  const cached = researchResultCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now() && cached.result.references.length > 0) {
    return cached.result;
  }

  const promptText = [
    `User question: "${input.query}"`,
    regionNote,
    'Use live Google Search to find current, authentic official government websites, civic complaint portals, scholarship portals, or grievance portals that directly solve this question.',
    'Do NOT invent URLs. Only cite URLs confirmed by your search results.',
    `Write clear explanations for a user speaking ${langNote} (keep official portal names and URLs in their exact official form).`,
    '',
    'Respond using these exact section tags:',
    '[UNDERSTANDING]',
    '1-2 concise sentences summarizing the user\'s need.',
    '[DEPARTMENT]',
    'Exact relevant government department, ministry, or local civic authority.',
    '[SOLUTION]',
    'Clear recommended action and solution.',
    '[PORTALS]',
    '- Portal Name | https://exact-url | Purpose of this portal | Clear step-by-step instructions to use this page',
    '[DOCUMENTS]',
    '- Required document or detail',
    '[NEXT_STEPS]',
    '- Step-by-step action the user should take next',
    '[LANGUAGE_NOTE]',
    'Note on portal language options and how to switch language if available.',
  ].join('\n');

  if (input.bypassCooldown) {
    hydrogenCooldownUntil = 0;
    liteCooldownUntil = 0;
  }

  const now = Date.now();
  const candidateModels: string[] = [];
  if (now >= hydrogenCooldownUntil) candidateModels.push('gemini-4-hydrogen');
  if (now >= liteCooldownUntil) candidateModels.push('gemini-3.1-flash-lite');

  if (candidateModels.length === 0) {
    throw new ResearchQuotaError(
      'Live web verification is temporarily unavailable because the search quota limit was reached.',
      { isDailyQuota: true }
    );
  }

  let groundedResponse;
  let lastError: unknown;

  for (const modelName of candidateModels) {
    try {
      groundedResponse = await ai.models.generateContent({
        model: modelName,
        contents: [
          {
            role: 'user',
            parts: [{ text: promptText }],
          },
        ],
        config: {
          tools: [{ googleSearch: {} }],
        },
      });
      break;
    } catch (err) {
      lastError = err;
      if (isQuotaExhaustedError(err)) {
        if (modelName === 'gemini-4-hydrogen') {
          hydrogenCooldownUntil = Date.now() + 120_000;
        } else {
          liteCooldownUntil = Date.now() + 60_000;
        }
        continue;
      }
      const status = (err as { status?: number })?.status;
      if (status === 400 || status === 403 || status === 401) {
        throw err;
      }
      // Try next model on transient upstream errors
    }
  }

  if (!groundedResponse) {
    if (isQuotaExhaustedError(lastError)) {
      const meta = parseQuotaMetadata(lastError);
      throw new ResearchQuotaError(
        meta.isDailyQuota
          ? 'Daily free-tier web search quota reached.'
          : 'Web search rate limit temporarily reached.',
        meta
      );
    }
    throw lastError instanceof Error
      ? lastError
      : new Error('Unable to complete grounded Google Search request.');
  }

  const groundedText = (groundedResponse.text || '').trim();
  const metadata = groundedResponse.candidates?.[0]?.groundingMetadata;
  const rawChunks = metadata?.groundingChunks ?? [];
  const searchQueries = Array.isArray(metadata?.webSearchQueries)
    ? metadata.webSearchQueries.filter((q): q is string => typeof q === 'string').slice(0, 6)
    : [];

  const parsed = parseGroundedGuidance(groundedText);

  const candidateUrls: Array<{
    url: string;
    title: string;
    purposeHint?: string;
    howToUseHint?: string;
    fromGrounding: boolean;
  }> = [];
  const seenRaw = new Set<string>();

  for (const chunk of rawChunks) {
    const uri = chunk.web?.uri;
    const title = chunk.web?.title || '';
    if (uri && isSafeHttpUrl(uri) && !seenRaw.has(uri)) {
      seenRaw.add(uri);
      candidateUrls.push({ url: uri, title, fromGrounding: true });
    }
  }

  for (const p of parsed.portals) {
    if (p.url && isSafeHttpUrl(p.url) && !seenRaw.has(p.url)) {
      seenRaw.add(p.url);
      candidateUrls.push({
        url: p.url,
        title: p.name || extractSafeHostname(p.url),
        purposeHint: p.purpose,
        howToUseHint: p.howToUse,
        fromGrounding: true,
      });
    }
  }

  const urlMatches = groundedText.match(/https?:\/\/[^\s<>()[\]"']+/gi) ?? [];
  for (let m of urlMatches) {
    while (/[.,!?;:)'"\]]$/.test(m)) m = m.slice(0, -1);
    if (isSafeHttpUrl(m) && !seenRaw.has(m)) {
      seenRaw.add(m);
      candidateUrls.push({
        url: m,
        title: extractSafeHostname(m),
        fromGrounding: rawChunks.length > 0,
      });
    }
  }

  // Resolve redirects & check availability in parallel
  const verificationChecks = await Promise.all(
    candidateUrls.slice(0, 10).map(async (item) => {
      const check = await verifyAndResolveUrl(item.url, item.fromGrounding);
      return {
        item,
        ...check,
      };
    })
  );

  // Match verified URLs with parsed portal metadata by hostname/url key
  const parsedByHost = new Map<string, ParsedPortalBlock>();
  for (const p of parsed.portals) {
    const host = extractSafeHostname(p.url).replace(/^www\./, '');
    if (host && !parsedByHost.has(host)) {
      parsedByHost.set(host, p);
    }
  }

  const verifiedMap = new Map<string, OfficialWebsiteReference>();

  for (const check of verificationChecks) {
    if (!check.reachable || !check.hostname || isGroundingRedirectHost(check.hostname)) {
      continue;
    }

    const dedupeKey = normalizeUrlKey(check.finalUrl);
    if (verifiedMap.has(dedupeKey)) continue;

    const bareHost = check.hostname.replace(/^www\./, '');
    const matchedBlock = parsedByHost.get(bareHost);
    const isGov = isOfficialGovernmentHost(check.hostname);

    const title = (
      matchedBlock?.name ||
      check.item.title ||
      check.hostname
    )
      .trim()
      .slice(0, 200);

    const purpose = (
      matchedBlock?.purpose ||
      check.item.purposeHint ||
      (isGov
        ? `Official government portal (${check.hostname}) retrieved from live search.`
        : `Verified public reference (${check.hostname}) retrieved from live search.`)
    )
      .trim()
      .slice(0, 400);

    const howToUse = (
      matchedBlock?.howToUse ||
      check.item.howToUseHint ||
      'Open the official portal link and follow the citizen services, application status, or grievance submission section.'
    )
      .trim()
      .slice(0, 500);

    verifiedMap.set(dedupeKey, {
      title,
      url: check.finalUrl.slice(0, 500),
      purpose,
      howToUse,
      domain: check.hostname.slice(0, 160),
      isOfficialGov: isGov,
      verified: true,
    });
  }

  const finalReferences = Array.from(verifiedMap.values())
    .sort((a, b) => {
      if (a.isOfficialGov !== b.isOfficialGov) {
        return a.isOfficialGov ? -1 : 1;
      }
      return 0;
    })
    .slice(0, 5);

  const summaryParts = [
    parsed.understanding,
    parsed.department ? `Relevant authority: ${parsed.department}` : '',
    parsed.solution,
  ].filter(Boolean);

  const summaryText =
    summaryParts.join(' ').trim() ||
    groundedText.replace(/\[[A-Z_]+\]/g, '').trim().slice(0, 1400) ||
    'Live web search completed, but no verified portal summary was returned.';

  const result: GroundingResearchResult = {
    understanding: parsed.understanding || `Researching official portals for: ${input.query}`,
    department: parsed.department || 'Relevant Government Department / Local Civic Authority',
    summary: summaryText.slice(0, 1800),
    references: finalReferences,
    requiredDocuments: parsed.documents,
    nextSteps: parsed.nextSteps,
    portalLanguageNotes:
      parsed.languageNote ||
      'Look for the language selector at the top of the official portal if you prefer reading it in another language.',
    searchQueries,
    ...(finalReferences.length === 0
      ? {
          unverifiedWarning:
            'Live search ran, but no reachable official URL could be verified for this query right now. Do not invent any URL.',
        }
      : {}),
  };

  if (finalReferences.length > 0) {
    if (researchResultCache.size >= 100) {
      const oldestKey = researchResultCache.keys().next().value;
      if (oldestKey) researchResultCache.delete(oldestKey);
    }
    researchResultCache.set(cacheKey, {
      expiresAt: Date.now() + 15 * 60_000,
      result,
    });
  }

  return result;
}

function buildSearchCacheKey(input: GroundingResearchInput): string {
  const langNote = input.languageName || 'English';
  return `${input.query.trim().toLowerCase()}|${(input.region || '').trim().toLowerCase()}|${langNote.toLowerCase()}`;
}

async function synthesizeExternalSearchResults(
  synthesisClient: GoogleGenAI | null,
  input: GroundingResearchInput,
  verifiedReferences: OfficialWebsiteReference[],
  rawHits: ExternalSearchHit[],
  searchQueries: string[]
): Promise<GroundingResearchResult> {
  const langNote = input.languageName || 'English';
  const regionNote = input.region
    ? `Jurisdiction/location: ${input.region}.`
    : 'Jurisdiction: India (prioritize Government of India and Tamil Nadu portals when relevant).';

  const snippetDigest = verifiedReferences
    .map((ref, idx) => {
      const matchingHit = rawHits.find(
        (h) => extractSafeHostname(h.url).replace(/^www\./, '') === ref.domain.replace(/^www\./, '')
      );
      return `${idx + 1}. ${ref.title} | ${ref.url} | Snippet: ${(matchingHit?.snippet || ref.purpose).slice(0, 320)}`;
    })
    .join('\n');

  let parsedGuidance: ReturnType<typeof parseGroundedGuidance> | null = null;

  if (synthesisClient && verifiedReferences.length > 0) {
    const synthesisPrompt = [
      `User question: "${input.query}"`,
      regionNote,
      `Verified live search results:\n${snippetDigest}`,
      `Summarize how to solve the citizen's problem in clear, simple ${langNote}.`,
      'Do NOT invent or change any URL. Only reference the verified URLs listed above.',
      '',
      'Respond using these exact section tags:',
      '[UNDERSTANDING]',
      '1-2 concise sentences summarizing the user need.',
      '[DEPARTMENT]',
      'Exact relevant government department, ministry, or local civic authority.',
      '[SOLUTION]',
      'Clear recommended action and solution in simple citizen-friendly language.',
      '[PORTALS]',
      '- Portal Name | https://exact-url-from-list | Purpose of this portal | Clear step-by-step instructions to use this page',
      '[DOCUMENTS]',
      '- Required document or detail',
      '[NEXT_STEPS]',
      '- Step-by-step action the user should take next',
      '[LANGUAGE_NOTE]',
      'Note on portal language options if available.',
    ].join('\n');

    for (const modelName of ['gemini-4-hydrogen', 'gemini-3.1-flash-lite']) {
      try {
        const res = await synthesisClient.models.generateContent({
          model: modelName,
          contents: [{ role: 'user', parts: [{ text: synthesisPrompt }] }],
        });
        const text = (res.text || '').trim();
        if (text) {
          parsedGuidance = parseGroundedGuidance(text);
          break;
        }
      } catch {
        // Fall back to deterministic summary if synthesis model hits quota or fails
      }
    }
  }

  const parsedByHost = new Map<string, ParsedPortalBlock>();
  for (const p of parsedGuidance?.portals ?? []) {
    const host = extractSafeHostname(p.url).replace(/^www\./, '');
    if (host && !parsedByHost.has(host)) {
      parsedByHost.set(host, p);
    }
  }

  const enrichedReferences: OfficialWebsiteReference[] = verifiedReferences.map((ref) => {
    const hostKey = ref.domain.replace(/^www\./, '');
    const matched = parsedByHost.get(hostKey);
    if (!matched) return ref;
    return {
      ...ref,
      title: (matched.name || ref.title).slice(0, 200),
      purpose: (matched.purpose || ref.purpose).slice(0, 400),
      howToUse: (matched.howToUse || ref.howToUse || '').slice(0, 500),
    };
  });

  const summaryParts = parsedGuidance
    ? [
        parsedGuidance.understanding,
        parsedGuidance.department ? `Relevant authority: ${parsedGuidance.department}` : '',
        parsedGuidance.solution,
      ].filter(Boolean)
    : [];

  const deterministicSummary =
    enrichedReferences.length > 0
      ? `Verified official portals found for "${input.query}": ${enrichedReferences
          .slice(0, 3)
          .map((r) => `${r.title} (${r.domain})`)
          .join(', ')}. Review the clickable links below for direct official access.`
      : 'Live search completed, but no verified official website could be confirmed for this query right now. Do not use unverified links.';

  return {
    understanding: parsedGuidance?.understanding || `Official portal lookup for: ${input.query}`,
    department: parsedGuidance?.department || 'Relevant Government Department / Local Civic Authority',
    summary: (summaryParts.join(' ').trim() || deterministicSummary).slice(0, 1800),
    references: enrichedReferences,
    requiredDocuments: parsedGuidance?.documents ?? [],
    nextSteps:
      parsedGuidance && parsedGuidance.nextSteps.length > 0
        ? parsedGuidance.nextSteps
        : enrichedReferences.length > 0
          ? [
              'Open one of the verified official website links below.',
              'Check the citizen services, application status, or grievance submission section.',
            ]
          : [],
    portalLanguageNotes:
      parsedGuidance?.languageNote ||
      'Look for the language selector at the top of the official portal if you prefer reading it in another language.',
    searchQueries,
    ...(enrichedReferences.length === 0
      ? {
          unverifiedWarning:
            'Live search ran, but no reachable official URL could be verified for this query right now. Do not invent any URL.',
        }
      : {}),
  };
}

export async function researchOfficialPortalsWithEnv(
  input: GroundingResearchInput
): Promise<GroundingResearchResult> {
  const cacheKey = buildSearchCacheKey(input);
  const cached = researchResultCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now() && cached.result.references.length > 0) {
    return cached.result;
  }

  const config = resolveSearchConfig();
  if (config.provider === 'none') {
    throw new SearchNotConfiguredError();
  }

  if (config.provider === 'gemini_grounding') {
    const runGeminiKey = async (apiKey: string, bypassCooldown: boolean) => {
      try {
        return await researchOfficialPortals(createGeminiClientForKey(apiKey), {
          ...input,
          bypassCooldown,
        });
      } catch (err) {
        const status = (err as { status?: number })?.status;
        if (status === 404) {
          return await researchOfficialPortals(createGeminiClientForKey(apiKey, 'v1beta'), {
            ...input,
            bypassCooldown,
          });
        }
        throw err;
      }
    };

    try {
      return await runGeminiKey(config.apiKey, Boolean(input.bypassCooldown));
    } catch (primaryErr) {
      if (config.fallbackGeminiKey) {
        return await runGeminiKey(config.fallbackGeminiKey, true);
      }
      throw primaryErr;
    }
  }

  let hits: ExternalSearchHit[] = [];
  let queriesUsed: string[] = [];

  try {
    const providerResult = await queryExternalSearchProvider(config, input.query, input.region);
    hits = providerResult.hits;
    queriesUsed = providerResult.queriesUsed;
  } catch (err) {
    if (err instanceof SearchProviderHttpError) {
      if (err.status === 429) {
        throw new ResearchQuotaError(
          'Web search provider quota or rate limit reached.',
          { isDailyQuota: true }
        );
      }
      if (err.status === 401 || err.status === 403) {
        throw new Error(
          'Search provider rejected the configured SEARCH_API_KEY. Please check your secret configuration.'
        );
      }
    }
    throw err;
  }

  const verificationChecks = await Promise.all(
    hits.slice(0, 10).map(async (hit) => {
      const check = await verifyAndResolveUrl(hit.url, true);
      return { hit, ...check };
    })
  );

  const verifiedMap = new Map<string, OfficialWebsiteReference>();
  for (const check of verificationChecks) {
    if (!check.reachable || !check.hostname || isGroundingRedirectHost(check.hostname)) {
      continue;
    }
    const dedupeKey = normalizeUrlKey(check.finalUrl);
    if (verifiedMap.has(dedupeKey)) continue;

    const isGov = isOfficialGovernmentHost(check.hostname);
    verifiedMap.set(dedupeKey, {
      title: (check.hit.title || check.hostname).trim().slice(0, 200),
      url: check.finalUrl.slice(0, 500),
      purpose: (
        check.hit.snippet ||
        (isGov
          ? `Official government portal (${check.hostname}) retrieved from live search.`
          : `Verified public reference (${check.hostname}) retrieved from live search.`)
      )
        .trim()
        .slice(0, 400),
      howToUse:
        'Open the official portal link and follow the citizen services, application status, or grievance submission section.',
      domain: check.hostname.slice(0, 160),
      isOfficialGov: isGov,
      verified: true,
    });
  }

  const sortedReferences = Array.from(verifiedMap.values())
    .sort((a, b) => {
      if (a.isOfficialGov !== b.isOfficialGov) {
        return a.isOfficialGov ? -1 : 1;
      }
      return 0;
    })
    .slice(0, 5);

  const synthesisClient = config.geminiSynthesisKey
    ? createGeminiClientForKey(config.geminiSynthesisKey)
    : null;

  const result = await synthesizeExternalSearchResults(
    synthesisClient,
    input,
    sortedReferences,
    hits,
    queriesUsed
  );

  if (result.references.length > 0) {
    if (researchResultCache.size >= 100) {
      const oldestKey = researchResultCache.keys().next().value;
      if (oldestKey) researchResultCache.delete(oldestKey);
    }
    researchResultCache.set(cacheKey, {
      expiresAt: Date.now() + 15 * 60_000,
      result,
    });
  }

  return result;
}

