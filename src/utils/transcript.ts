import type { OfficialWebsiteReference } from './officialReferences';

export type TranscriptRole = 'user' | 'assistant' | 'system';

export interface TranscriptEntry {
  id: string;
  role: TranscriptRole;
  text: string;
  language: string;
  sequence: number;
  createdAtMs: number;
  isPartial?: boolean;
  references?: OfficialWebsiteReference[];
}

export const SAFE_ID_REGEX = /^[a-zA-Z0-9_\-]+$/;

export function sanitizeId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_\-]/g, '_').slice(0, 128);
  return cleaned || `id_${Date.now()}`;
}

export function truncateText(text: string, maxLength: number): string {
  const normalized = text.trim();
  if (normalized.length <= maxLength) return normalized;
  return normalized.slice(0, Math.max(0, maxLength - 1)).trimEnd() + '…';
}

export function deriveConversationTitle(firstUserUtterance: string, fallback = 'Voice Conversation'): string {
  const cleaned = firstUserUtterance.replace(/\s+/g, ' ').trim();
  if (!cleaned) return fallback;
  return truncateText(cleaned, 64);
}

export function mergeOfficialReferences(
  existing: OfficialWebsiteReference[] | undefined,
  incoming: OfficialWebsiteReference[] | undefined
): OfficialWebsiteReference[] | undefined {
  const combined = [...(existing ?? []), ...(incoming ?? [])];
  if (combined.length === 0) return undefined;
  const deduped: OfficialWebsiteReference[] = [];
  const seen = new Set<string>();
  for (const item of combined) {
    if (!item?.url || seen.has(item.url)) continue;
    seen.add(item.url);
    deduped.push(item);
    if (deduped.length >= 5) break;
  }
  return deduped.length > 0 ? deduped : undefined;
}

export function attachReferencesToTranscript(
  entries: TranscriptEntry[],
  turnId: string,
  references: OfficialWebsiteReference[]
): TranscriptEntry[] {
  if (!references || references.length === 0) return entries;
  const idx = entries.findIndex((item) => item.id === turnId);
  if (idx === -1) return entries;

  const existing = entries[idx];
  const mergedRefs = mergeOfficialReferences(existing.references, references);
  if (!mergedRefs) return entries;

  const updated = [...entries];
  updated[idx] = {
    ...existing,
    references: mergedRefs,
  };
  return updated;
}

/**
 * Merges incoming streaming transcription delta into the active transcript list
 * without creating duplicates or corrupting turn order.
 */
export function upsertStreamingTranscript(
  entries: TranscriptEntry[],
  params: {
    id: string;
    role: 'user' | 'assistant';
    chunkText: string;
    language: string;
    isPartial: boolean;
    nowMs?: number;
    references?: OfficialWebsiteReference[];
  }
): TranscriptEntry[] {
  const text = params.chunkText;
  if (!text) return entries;

  const idx = entries.findIndex((item) => item.id === params.id);
  const nowMs = params.nowMs ?? Date.now();

  if (idx === -1) {
    const nextSequence = entries.length > 0 ? entries[entries.length - 1].sequence + 1 : 0;
    const refs = mergeOfficialReferences(undefined, params.references);
    return [
      ...entries,
      {
        id: params.id,
        role: params.role,
        text: text.trimStart(),
        language: params.language,
        sequence: nextSequence,
        createdAtMs: nowMs,
        isPartial: params.isPartial,
        ...(refs ? { references: refs } : {}),
      },
    ];
  }

  const existing = entries[idx];
  const mergedText = mergeTranscriptChunk(existing.text, text);
  const mergedRefs = mergeOfficialReferences(existing.references, params.references);

  // Skip exact duplicate updates if text, partial flag, and references haven't changed
  const refsUnchanged = (mergedRefs?.length ?? 0) === (existing.references?.length ?? 0);
  if (mergedText === existing.text && existing.isPartial === params.isPartial && refsUnchanged) {
    return entries;
  }

  const updated = [...entries];
  updated[idx] = {
    ...existing,
    text: mergedText,
    language: params.language,
    isPartial: params.isPartial,
    ...(mergedRefs ? { references: mergedRefs } : {}),
  };
  return updated;
}

/**
 * Gemini Live transcription chunks can arrive as incremental deltas or overlapping
 * cumulative prefixes. This merges cleanly without duplicating words.
 */
export function mergeTranscriptChunk(existing: string, incoming: string): string {
  if (!existing) return incoming.trimStart();
  if (!incoming) return existing;

  const trimmedIncoming = incoming;
  if (trimmedIncoming === existing) return existing;
  if (trimmedIncoming.startsWith(existing)) return trimmedIncoming;
  if (existing.endsWith(trimmedIncoming)) return existing;

  // Check suffix/prefix overlap
  const maxOverlap = Math.min(existing.length, trimmedIncoming.length);
  for (let overlap = maxOverlap; overlap >= 2; overlap--) {
    if (existing.slice(-overlap) === trimmedIncoming.slice(0, overlap)) {
      return existing + trimmedIncoming.slice(overlap);
    }
  }

  // Add space if both sides are alphanumeric/word chars without whitespace boundary
  const needsSpace =
    !/\s$/.test(existing) &&
    !/^[\s.,!?;:)'"\]]/.test(trimmedIncoming) &&
    /[a-zA-Z0-9]$/.test(existing) &&
    /^[a-zA-Z0-9]/.test(trimmedIncoming);

  return needsSpace ? `${existing} ${trimmedIncoming}` : `${existing}${trimmedIncoming}`;
}
