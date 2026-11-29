import React, { useEffect, useRef } from 'react';
import { AlertCircle, ExternalLink, Globe, RefreshCw, ShieldCheck, X } from 'lucide-react';
import { getLanguageByCode } from '../config/languages';
import type { SearchQuotaNotice } from '../hooks/useVoiceAssistant';
import { splitTextWithUrls } from '../utils/officialReferences';
import type { TranscriptEntry } from '../utils/transcript';

interface ConversationPanelProps {
  title: string;
  languageCode: string;
  transcripts: TranscriptEntry[];
  isSessionActive: boolean;
  searchNotice?: SearchQuotaNotice | null;
  isRetryingSearch?: boolean;
  onRetrySearch?: () => void;
  onDismissSearchNotice?: () => void;
}

function formatTime(ms: number): string {
  try {
    return new Date(ms).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

export const ConversationPanel: React.FC<ConversationPanelProps> = ({
  title,
  languageCode,
  transcripts,
  isSessionActive,
  searchNotice,
  isRetryingSearch = false,
  onRetrySearch,
  onDismissSearchNotice,
}) => {
  const scrollAnchorRef = useRef<HTMLDivElement | null>(null);
  const activeLang = getLanguageByCode(languageCode);

  useEffect(() => {
    scrollAnchorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [transcripts]);

  return (
    <section
      aria-label="Conversation"
      className="flex flex-col h-full bg-white text-slate-900 rounded-2xl border border-slate-200/90 shadow-xs overflow-hidden"
    >
      {/* Clean White Header */}
      <header className="px-5 sm:px-6 py-3.5 border-b border-slate-200/80 flex items-center justify-between gap-4 shrink-0 bg-white">
        <div className="min-w-0">
          <h2 className="text-sm sm:text-base font-semibold font-display text-slate-900 truncate">
            {title || 'Your Conversation'}
          </h2>
          <p className="text-xs text-slate-500 mt-0.5 flex items-center gap-2">
            <span>{activeLang.name}</span>
            <span aria-hidden="true">·</span>
            <span>{activeLang.nativeName}</span>
          </p>
        </div>
        <span className="text-xs font-medium text-slate-500 whitespace-nowrap shrink-0">
          Questions &amp; answers
        </span>
      </header>

      {/* Non-disruptive Web Search Quota Notification */}
      {searchNotice && (
        <div
          role="status"
          aria-live="polite"
          className="px-5 sm:px-6 py-3.5 bg-[#FFF9F2] border-b border-[#FF9933]/35 shrink-0"
        >
          <div className="flex items-start gap-3">
            <AlertCircle
              className="w-4 h-4 text-[#B45309] shrink-0 mt-0.5"
              aria-hidden="true"
            />
            <div className="flex-1 min-w-0">
              <p className="text-xs font-semibold text-slate-900">
                Live website search is busy right now
              </p>
              <p className="text-xs text-slate-700 mt-0.5 leading-relaxed">
                {searchNotice.message}
              </p>
              {searchNotice.query && (
                <p className="text-xs text-slate-700 mt-1.5 break-words">
                  <span className="font-medium text-slate-900">Your question:</span> &ldquo;{searchNotice.query}&rdquo;
                </p>
              )}
              <div className="mt-2.5 flex items-center gap-2 flex-wrap">
                {searchNotice.query && onRetrySearch && (
                  <button
                    type="button"
                    onClick={onRetrySearch}
                    disabled={isRetryingSearch}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#000080] hover:bg-[#000066] disabled:opacity-60 text-xs font-medium text-white transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${isRetryingSearch ? 'animate-spin' : ''}`}
                      aria-hidden="true"
                    />
                    <span>{isRetryingSearch ? 'Checking...' : 'Retry search'}</span>
                  </button>
                )}
                {onDismissSearchNotice && (
                  <button
                    type="button"
                    onClick={onDismissSearchNotice}
                    className="inline-flex items-center px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 hover:bg-slate-50 text-xs font-medium text-slate-700 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    Dismiss
                  </button>
                )}
              </div>
            </div>
            {onDismissSearchNotice && (
              <button
                type="button"
                onClick={onDismissSearchNotice}
                aria-label="Dismiss notification"
                className="p-1 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Scrollable Conversation Feed */}
      <div
        aria-live="polite"
        className="flex-1 overflow-y-auto px-4 sm:px-6 py-5 space-y-5 bg-[#F8FAFC]"
      >
        {transcripts.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center max-w-md mx-auto py-8">
            <p className="text-base font-semibold font-display text-slate-900 mb-2">
              {isSessionActive ? 'I am listening to you' : 'How can I help you today?'}
            </p>
            <p className="text-sm text-slate-600 leading-relaxed mb-6">
              Speak into your microphone or write your question in simple words. You will get clear guidance and official government website links.
            </p>
            <div className="w-full space-y-2 text-left border-t border-slate-200 pt-5">
              <p className="text-xs font-semibold text-slate-500">Examples you can try</p>
              <p className="text-sm text-slate-700">&ldquo;How can I apply for a scholarship?&rdquo;</p>
              <p className="text-sm text-slate-700">&ldquo;Where can I complain about garbage in my street?&rdquo;</p>
              <p className="text-sm text-slate-700">&ldquo;Speak in Tamil&rdquo;</p>
            </div>
          </div>
        ) : (
          transcripts.map((entry) => {
            const entryLang = getLanguageByCode(entry.language);
            const isUser = entry.role === 'user';
            const dir = entryLang.rtl ? 'rtl' : 'ltr';
            const segments = isUser ? null : splitTextWithUrls(entry.text);
            const references = !isUser && entry.references ? entry.references : [];

            return (
              <div
                key={entry.id}
                className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
              >
                <div className="flex items-center gap-2 mb-1.5 px-1">
                  <span className="text-xs font-medium text-slate-600">
                    {isUser ? 'You' : 'KALAM AI'}
                  </span>
                  <span aria-hidden="true" className="text-slate-300 text-xs">
                    ·
                  </span>
                  <time className="text-xs font-mono text-slate-400">
                    {formatTime(entry.createdAtMs)}
                  </time>
                  {entry.isPartial && (
                    <>
                      <span aria-hidden="true" className="text-slate-300 text-xs">
                        ·
                      </span>
                      <span className="text-xs text-[#000080] font-medium">
                        {isUser ? 'Listening...' : 'Speaking...'}
                      </span>
                    </>
                  )}
                </div>

                <div
                  dir={dir}
                  className={`max-w-[90%] sm:max-w-[82%] rounded-2xl px-4 py-3 text-[15px] leading-relaxed break-words whitespace-pre-line ${
                    isUser
                      ? 'bg-[#000080] text-white rounded-br-md shadow-xs'
                      : 'bg-white text-slate-800 border border-slate-200/90 rounded-bl-md shadow-2xs'
                  } ${entry.isPartial ? 'opacity-90' : ''}`}
                >
                  {segments ? (
                    segments.map((seg, i) =>
                      seg.type === 'url' ? (
                        <a
                          key={`${entry.id}_seg_${i}`}
                          href={seg.value}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="underline text-[#000080] hover:text-[#FF9933] break-all"
                        >
                          {seg.value}
                        </a>
                      ) : (
                        <React.Fragment key={`${entry.id}_seg_${i}`}>{seg.value}</React.Fragment>
                      )
                    )
                  ) : (
                    entry.text
                  )}
                </div>

                {references.length > 0 && (
                  <div
                    aria-label="Official government website links"
                    className="mt-2.5 w-full max-w-[94%] sm:max-w-[86%] space-y-2"
                  >
                    {references.map((ref) => (
                      <div
                        key={ref.url}
                        className="rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-2xs"
                      >
                        <div className="flex items-center gap-1.5 text-xs text-slate-500">
                          {ref.isOfficialGov ? (
                            <ShieldCheck
                              className="w-3.5 h-3.5 text-[#138808] shrink-0"
                              aria-hidden="true"
                            />
                          ) : (
                            <Globe
                              className="w-3.5 h-3.5 text-[#000080] shrink-0"
                              aria-hidden="true"
                            />
                          )}
                          <span className="font-medium text-slate-700">
                            {ref.isOfficialGov ? 'Official government website' : 'Verified website'}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono text-[11px] text-slate-500 truncate">
                            {ref.domain}
                          </span>
                        </div>

                        <p className="text-sm font-semibold text-slate-900 mt-1">{ref.title}</p>
                        <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">
                          {ref.purpose}
                        </p>
                        {ref.howToUse && (
                          <p className="text-xs text-slate-500 mt-1.5 leading-relaxed">
                            {ref.howToUse}
                          </p>
                        )}

                        <a
                          href={ref.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 mt-2 text-xs font-medium text-[#000080] hover:text-[#138808] hover:underline break-all"
                        >
                          <span>Open official website</span>
                          <ExternalLink className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        </a>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })
        )}
        <div ref={scrollAnchorRef} />
      </div>
    </section>
  );
};

