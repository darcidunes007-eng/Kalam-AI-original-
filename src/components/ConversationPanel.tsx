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
      className="flex flex-col h-full bg-[#181513] text-[#FDFBF7] rounded-2xl border border-[#38281F] shadow-md overflow-hidden"
    >
      {/* Espresso Theme Header */}
      <header className="px-5 sm:px-6 py-3.5 border-b border-[#38281F] flex items-center justify-between gap-4 shrink-0 bg-[#1C1512]">
        <div className="min-w-0">
          <h2 className="text-sm sm:text-base font-semibold font-display text-[#FDFBF7] truncate">
            {title || 'Your Conversation'}
          </h2>
          <p className="text-xs text-[#D1C7BD] mt-0.5 flex items-center gap-2">
            <span>{activeLang.name}</span>
            <span aria-hidden="true">·</span>
            <span>{activeLang.nativeName}</span>
          </p>
        </div>
        <span className="text-xs font-medium text-[#D1C7BD]/70 whitespace-nowrap shrink-0">
          Questions &amp; answers
        </span>
      </header>

      {/* Non-disruptive Web Search Quota Notification */}
      {searchNotice && (
        <div
          role="status"
          aria-live="polite"
          className="px-5 sm:px-6 py-3.5 bg-[#2A1715] border-b border-red-500/40 shrink-0"
        >
          <div className="flex items-start gap-3">
            <AlertCircle
              className="w-4 h-4 text-red-300 shrink-0 mt-0.5"
              aria-hidden="true"
            />
            <div className="flex-1 min-w-0">
              <p className="text-xs font-semibold text-[#FDFBF7]">
                Live website search is busy right now
              </p>
              <p className="text-xs text-red-200 mt-0.5 leading-relaxed">
                {searchNotice.message}
              </p>
              {searchNotice.query && (
                <p className="text-xs text-[#D1C7BD] mt-1.5 break-words">
                  <span className="font-medium text-[#FDFBF7]">Your question:</span> &ldquo;{searchNotice.query}&rdquo;
                </p>
              )}
              <div className="mt-2.5 flex items-center gap-2 flex-wrap">
                {searchNotice.query && onRetrySearch && (
                  <button
                    type="button"
                    onClick={onRetrySearch}
                    disabled={isRetryingSearch}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#4A3525] hover:bg-[#C68B59] hover:text-[#231A15] disabled:opacity-60 text-xs font-medium text-[#FDFBF7] transition-colors cursor-pointer whitespace-nowrap border border-[#5C4230]"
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
                    className="inline-flex items-center px-2.5 py-1.5 rounded-lg bg-[#1C1512] border border-[#38281F] hover:bg-[#2C211B] text-xs font-medium text-[#FDFBF7] transition-colors cursor-pointer whitespace-nowrap"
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
                className="p-1 rounded-lg text-[#D1C7BD] hover:text-[#FDFBF7] hover:bg-[#2C211B] transition-colors cursor-pointer shrink-0"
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
        className="flex-1 overflow-y-auto px-4 sm:px-6 py-5 space-y-5 bg-[#151210]"
      >
        {transcripts.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center max-w-md mx-auto py-8">
            <p className="text-base font-semibold font-display text-[#FDFBF7] mb-2">
              {isSessionActive ? 'I am listening to you' : 'How can I help you today?'}
            </p>
            <p className="text-sm text-[#D1C7BD] leading-relaxed mb-6">
              Speak into your microphone or write your question in simple words. You will get clear guidance and official government website links.
            </p>
            <div className="w-full space-y-2 text-left border-t border-[#38281F] pt-5">
              <p className="text-xs font-semibold text-[#D1C7BD]/70">Examples you can try</p>
              <p className="text-sm text-[#FDFBF7]">&ldquo;How can I apply for a scholarship?&rdquo;</p>
              <p className="text-sm text-[#FDFBF7]">&ldquo;Where can I complain about garbage in my street?&rdquo;</p>
              <p className="text-sm text-[#FDFBF7]">&ldquo;Speak in Tamil&rdquo;</p>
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
                  <span className="text-xs font-medium text-[#D1C7BD]">
                    {isUser ? 'You' : 'KALAM AI'}
                  </span>
                  <span aria-hidden="true" className="text-[#38281F] text-xs">
                    ·
                  </span>
                  <time className="text-xs font-mono text-[#D1C7BD]/60">
                    {formatTime(entry.createdAtMs)}
                  </time>
                  {entry.isPartial && (
                    <>
                      <span aria-hidden="true" className="text-[#38281F] text-xs">
                        ·
                      </span>
                      <span className="text-xs text-[#D4A373] font-medium">
                        {isUser ? 'Listening...' : 'Speaking...'}
                      </span>
                    </>
                  )}
                </div>

                <div
                  dir={dir}
                  className={`max-w-[90%] sm:max-w-[82%] rounded-2xl px-4 py-3 text-[15px] leading-relaxed break-words whitespace-pre-line ${
                    isUser
                      ? 'bg-[#4A3525] text-[#FDFBF7] border border-[#5C4230] rounded-br-md shadow-sm'
                      : 'bg-[#221813] text-[#FDFBF7] border border-[#38281F] rounded-bl-md shadow-sm'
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
                          className="underline text-[#D4A373] hover:text-[#C68B59] break-all font-medium"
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
                        className="rounded-xl border border-[#38281F] bg-[#221813] px-4 py-3 shadow-sm"
                      >
                        <div className="flex items-center gap-1.5 text-xs text-[#D1C7BD]">
                          {ref.isOfficialGov ? (
                            <ShieldCheck
                              className="w-3.5 h-3.5 text-[#D4A373] shrink-0"
                              aria-hidden="true"
                            />
                          ) : (
                            <Globe
                              className="w-3.5 h-3.5 text-[#C68B59] shrink-0"
                              aria-hidden="true"
                            />
                          )}
                          <span className="font-medium text-[#FDFBF7]">
                            {ref.isOfficialGov ? 'Official government website' : 'Verified website'}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono text-[11px] text-[#D1C7BD]/70 truncate">
                            {ref.domain}
                          </span>
                        </div>

                        <p className="text-sm font-semibold text-[#FDFBF7] mt-1">{ref.title}</p>
                        <p className="text-xs text-[#D1C7BD] mt-0.5 leading-relaxed">
                          {ref.purpose}
                        </p>
                        {ref.howToUse && (
                          <p className="text-xs text-[#D1C7BD]/85 mt-1.5 leading-relaxed">
                            {ref.howToUse}
                          </p>
                        )}

                        <a
                          href={ref.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 mt-2.5 text-xs font-medium text-[#D4A373] hover:text-[#C68B59] hover:underline break-all"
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
