import { GoogleGenAI } from '@google/genai';

export type SearchProviderType =
  | 'gemini_grounding'
  | 'google_cse'
  | 'tavily'
  | 'brave'
  | 'serper'
  | 'serpapi'
  | 'none';

export interface ResolvedSearchConfig {
  provider: SearchProviderType;
  apiKey: string;
  fallbackGeminiKey?: string;
  cseId?: string;
  geminiSynthesisKey?: string;
}

export interface ExternalSearchHit {
  title: string;
  url: string;
  snippet: string;
}

export function createGeminiClientForKey(apiKey: string, apiVersion?: string): GoogleGenAI {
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

export function resolveSearchConfig(): ResolvedSearchConfig {
  const searchApiKey = (
    process.env.SEARCH_API_KEY ||
    process.env.GOOGLE_SEARCH_API_KEY ||
    process.env.WEB_SEARCH_API_KEY ||
    process.env.CUSTOM_SEARCH_API_KEY ||
    ''
  ).trim();
  const geminiApiKey = (process.env.GEMINI_API_KEY || '').trim();
  const googleApiKey = (process.env.GOOGLE_API_KEY || '').trim();
  const tavilyKey = (process.env.TAVILY_API_KEY || '').trim();
  const braveKey = (process.env.BRAVE_SEARCH_API_KEY || '').trim();
  const serperKey = (process.env.SERPER_API_KEY || '').trim();
  const serpApiKey = (process.env.SERPAPI_API_KEY || '').trim();
  const cseId = (
    process.env.GOOGLE_CSE_ID ||
    process.env.GOOGLE_SEARCH_CX ||
    process.env.SEARCH_ENGINE_ID ||
    ''
  ).trim();

  if (tavilyKey || searchApiKey.startsWith('tvly-')) {
    return {
      provider: 'tavily',
      apiKey: tavilyKey || searchApiKey,
      geminiSynthesisKey: geminiApiKey || undefined,
    };
  }

  if (braveKey || searchApiKey.startsWith('BSA')) {
    return {
      provider: 'brave',
      apiKey: braveKey || searchApiKey,
      geminiSynthesisKey: geminiApiKey || undefined,
    };
  }

  if (serpApiKey) {
    return {
      provider: 'serpapi',
      apiKey: serpApiKey,
      geminiSynthesisKey: geminiApiKey || undefined,
    };
  }

  if (serperKey) {
    return {
      provider: 'serper',
      apiKey: serperKey,
      geminiSynthesisKey: geminiApiKey || undefined,
    };
  }

  if (cseId && (searchApiKey || googleApiKey || geminiApiKey)) {
    return {
      provider: 'google_cse',
      apiKey: searchApiKey || googleApiKey || geminiApiKey,
      cseId,
      geminiSynthesisKey: geminiApiKey || undefined,
    };
  }

  if (searchApiKey && !searchApiKey.startsWith('AIza')) {
    return {
      provider: 'serper',
      apiKey: searchApiKey,
      geminiSynthesisKey: geminiApiKey || undefined,
    };
  }

  const resolvedGoogleKey = searchApiKey || googleApiKey || geminiApiKey;
  if (resolvedGoogleKey) {
    const fallbackGeminiKey =
      resolvedGoogleKey && geminiApiKey && resolvedGoogleKey !== geminiApiKey
        ? geminiApiKey
        : undefined;
    return {
      provider: 'gemini_grounding',
      apiKey: resolvedGoogleKey,
      fallbackGeminiKey,
      geminiSynthesisKey: geminiApiKey || resolvedGoogleKey,
    };
  }

  return {
    provider: 'none',
    apiKey: '',
  };
}

export function getSafeSearchDiagnostics(): {
  searchReady: boolean;
  provider: SearchProviderType;
  configuredVars: string[];
} {
  const config = resolveSearchConfig();
  const flags: Array<[string, boolean]> = [
    ['GEMINI_API_KEY', Boolean(process.env.GEMINI_API_KEY?.trim())],
    ['GOOGLE_API_KEY', Boolean(process.env.GOOGLE_API_KEY?.trim())],
    ['SEARCH_API_KEY', Boolean(process.env.SEARCH_API_KEY?.trim())],
    ['GOOGLE_SEARCH_API_KEY', Boolean(process.env.GOOGLE_SEARCH_API_KEY?.trim())],
    ['WEB_SEARCH_API_KEY', Boolean(process.env.WEB_SEARCH_API_KEY?.trim())],
    ['CUSTOM_SEARCH_API_KEY', Boolean(process.env.CUSTOM_SEARCH_API_KEY?.trim())],
    [
      'GOOGLE_CSE_ID',
      Boolean(
        (
          process.env.GOOGLE_CSE_ID ||
          process.env.GOOGLE_SEARCH_CX ||
          process.env.SEARCH_ENGINE_ID ||
          ''
        ).trim()
      ),
    ],
    ['TAVILY_API_KEY', Boolean(process.env.TAVILY_API_KEY?.trim())],
    ['SERPER_API_KEY', Boolean(process.env.SERPER_API_KEY?.trim())],
    ['SERPAPI_API_KEY', Boolean(process.env.SERPAPI_API_KEY?.trim())],
    ['BRAVE_SEARCH_API_KEY', Boolean(process.env.BRAVE_SEARCH_API_KEY?.trim())],
  ];

  return {
    searchReady: config.provider !== 'none',
    provider: config.provider,
    configuredVars: flags.filter(([, present]) => present).map(([name]) => name),
  };
}

export class SearchProviderHttpError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'SearchProviderHttpError';
    this.status = status;
  }
}

function buildOfficialPriorityQuery(query: string, region?: string): string {
  const cleaned = query.trim();
  const wantsTamilNadu = /tamil\s*nadu|chennai|madurai|coimbatore|esevai|tn/i.test(
    `${cleaned} ${region || ''}`
  );
  const scope = wantsTamilNadu
    ? 'site:gov.in OR site:nic.in OR site:tn.gov.in'
    : 'site:gov.in OR site:nic.in';
  return `${cleaned} (${scope})`;
}

export async function queryExternalSearchProvider(
  config: ResolvedSearchConfig,
  query: string,
  region?: string
): Promise<{ hits: ExternalSearchHit[]; queriesUsed: string[] }> {
  const govQuery = buildOfficialPriorityQuery(query, region);
  const queriesUsed = [govQuery, query.trim()];

  const fetchWithTimeout = async (url: string, init: RequestInit): Promise<Response> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 9000);
    try {
      return await fetch(url, { ...init, signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  };

  if (config.provider === 'tavily') {
    const runTavily = async (includeDomains?: string[]) => {
      const res = await fetchWithTimeout('https://api.tavily.com/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          api_key: config.apiKey,
          query: `${query.trim()} official India Tamil Nadu government portal`,
          search_depth: 'advanced',
          max_results: 8,
          ...(includeDomains ? { include_domains: includeDomains } : {}),
        }),
      });
      if (!res.ok) {
        throw new SearchProviderHttpError(res.status, `Tavily search failed (${res.status})`);
      }
      const data = (await res.json()) as {
        results?: Array<{ title?: string; url?: string; content?: string }>;
      };
      return (data.results ?? [])
        .filter((r) => typeof r.url === 'string' && r.url.trim())
        .map((r) => ({
          title: (r.title || '').trim(),
          url: r.url!.trim(),
          snippet: (r.content || '').trim(),
        }));
    };

    let hits = await runTavily(['gov.in', 'nic.in', 'tn.gov.in']);
    if (hits.length === 0) {
      hits = await runTavily();
    }
    return { hits, queriesUsed: [query.trim()] };
  }

  if (config.provider === 'brave') {
    const runBrave = async (q: string) => {
      const params = new URLSearchParams({
        q,
        count: '8',
        country: 'IN',
      });
      const res = await fetchWithTimeout(
        `https://api.search.brave.com/res/v1/web/search?${params.toString()}`,
        {
          method: 'GET',
          headers: {
            Accept: 'application/json',
            'X-Subscription-Token': config.apiKey,
          },
        }
      );
      if (!res.ok) {
        throw new SearchProviderHttpError(res.status, `Brave search failed (${res.status})`);
      }
      const data = (await res.json()) as {
        web?: { results?: Array<{ title?: string; url?: string; description?: string }> };
      };
      return (data.web?.results ?? [])
        .filter((r) => typeof r.url === 'string' && r.url.trim())
        .map((r) => ({
          title: (r.title || '').trim(),
          url: r.url!.trim(),
          snippet: (r.description || '').trim(),
        }));
    };

    let hits = await runBrave(govQuery);
    const used = [govQuery];
    if (hits.length === 0) {
      const fallbackQ = `${query.trim()} official India government portal`;
      hits = await runBrave(fallbackQ);
      used.push(fallbackQ);
    }
    return { hits, queriesUsed: used };
  }

  if (config.provider === 'serper') {
    const runSerper = async (q: string) => {
      const res = await fetchWithTimeout('https://google.serper.dev/search', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-API-KEY': config.apiKey,
        },
        body: JSON.stringify({
          q,
          gl: 'in',
          num: 8,
        }),
      });
      if (!res.ok) {
        throw new SearchProviderHttpError(res.status, `Serper search failed (${res.status})`);
      }
      const data = (await res.json()) as {
        organic?: Array<{ title?: string; link?: string; snippet?: string }>;
      };
      return (data.organic ?? [])
        .filter((r) => typeof r.link === 'string' && r.link.trim())
        .map((r) => ({
          title: (r.title || '').trim(),
          url: r.link!.trim(),
          snippet: (r.snippet || '').trim(),
        }));
    };

    let hits = await runSerper(govQuery);
    const used = [govQuery];
    if (hits.length === 0) {
      const fallbackQ = `${query.trim()} official India government portal`;
      hits = await runSerper(fallbackQ);
      used.push(fallbackQ);
    }
    return { hits, queriesUsed: used };
  }

  if (config.provider === 'google_cse' && config.cseId) {
    const cseId = config.cseId;
    const runCse = async (q: string) => {
      const params = new URLSearchParams({
        key: config.apiKey,
        cx: cseId,
        q,
        gl: 'in',
        num: '8',
      });
      const res = await fetchWithTimeout(
        `https://www.googleapis.com/customsearch/v1?${params.toString()}`,
        { method: 'GET' }
      );
      if (!res.ok) {
        throw new SearchProviderHttpError(res.status, `Google Custom Search failed (${res.status})`);
      }
      const data = (await res.json()) as {
        items?: Array<{ title?: string; link?: string; snippet?: string }>;
      };
      return (data.items ?? [])
        .filter((r) => typeof r.link === 'string' && r.link.trim())
        .map((r) => ({
          title: (r.title || '').trim(),
          url: r.link!.trim(),
          snippet: (r.snippet || '').trim(),
        }));
    };

    let hits = await runCse(govQuery);
    const used = [govQuery];
    if (hits.length === 0) {
      const fallbackQ = `${query.trim()} official India government portal`;
      hits = await runCse(fallbackQ);
      used.push(fallbackQ);
    }
    return { hits, queriesUsed: used };
  }

  if (config.provider === 'serpapi') {
    const runSerpApi = async (q: string) => {
      const params = new URLSearchParams({
        engine: 'google',
        q,
        gl: 'in',
        hl: 'en',
        num: '8',
        api_key: config.apiKey,
      });
      const res = await fetchWithTimeout(
        `https://serpapi.com/search.json?${params.toString()}`,
        { method: 'GET' }
      );
      if (!res.ok) {
        throw new SearchProviderHttpError(res.status, `SerpApi search failed (${res.status})`);
      }
      const data = (await res.json()) as {
        organic_results?: Array<{ title?: string; link?: string; snippet?: string }>;
      };
      return (data.organic_results ?? [])
        .filter((r) => typeof r.link === 'string' && r.link.trim())
        .map((r) => ({
          title: (r.title || '').trim(),
          url: r.link!.trim(),
          snippet: (r.snippet || '').trim(),
        }));
    };

    let hits = await runSerpApi(govQuery);
    const used = [govQuery];
    if (hits.length === 0) {
      const fallbackQ = `${query.trim()} official India government portal`;
      hits = await runSerpApi(fallbackQ);
      used.push(fallbackQ);
    }
    return { hits, queriesUsed: used };
  }

  return { hits: [], queriesUsed };
}
