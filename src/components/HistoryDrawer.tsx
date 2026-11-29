import React from 'react';
import { Trash2, X } from 'lucide-react';
import { getLanguageByCode } from '../config/languages';
import type { ConversationSummary } from '../services/firestoreService';

interface HistoryDrawerProps {
  isOpen: boolean;
  conversations: ConversationSummary[];
  activeConversationId: string | null;
  onSelectConversation: (conversation: ConversationSummary) => void;
  onDeleteConversation: (conversationId: string) => void;
  onNewConversation: () => void;
  onClose: () => void;
}

function formatDate(ms: number): string {
  try {
    return new Date(ms).toLocaleDateString([], {
      month: 'short',
      day: 'numeric',
    });
  } catch {
    return '';
  }
}

export const HistoryDrawer: React.FC<HistoryDrawerProps> = ({
  isOpen,
  conversations,
  activeConversationId,
  onSelectConversation,
  onDeleteConversation,
  onNewConversation,
  onClose,
}) => {
  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Conversation history"
      className="fixed inset-0 z-50 flex justify-start bg-slate-900/45 backdrop-blur-xs"
    >
      <aside className="w-full max-w-sm h-full bg-white text-slate-900 border-r border-slate-200 shadow-xl flex flex-col">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold font-display text-slate-900">
              Saved Conversations
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Private to your Google account
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close conversation history"
            className="p-2 rounded-lg text-slate-500 hover:text-slate-800 hover:bg-slate-100 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-4 border-b border-slate-100">
          <button
            type="button"
            onClick={() => {
              onNewConversation();
              onClose();
            }}
            className="w-full py-2.5 px-4 rounded-xl bg-[#000080] hover:bg-[#000066] text-white text-sm font-medium transition-colors cursor-pointer"
          >
            Start new conversation
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-2">
          {conversations.length === 0 ? (
            <div className="text-center py-12 px-4">
              <p className="text-sm font-medium text-slate-700 mb-1">No saved conversations yet</p>
              <p className="text-xs text-slate-500">
                Speak or write your question and your conversations will be saved here.
              </p>
            </div>
          ) : (
            conversations.map((conv) => {
              const lang = getLanguageByCode(conv.language);
              const isActive = conv.id === activeConversationId;
              return (
                <div
                  key={conv.id}
                  className={`group flex items-start justify-between gap-2 p-3.5 rounded-xl border transition-colors ${
                    isActive
                      ? 'border-[#000080] bg-[#000080]/[0.04]'
                      : 'border-slate-200 bg-white hover:bg-slate-50'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      onSelectConversation(conv);
                      onClose();
                    }}
                    className="flex-1 min-w-0 text-left cursor-pointer"
                  >
                    <p className="text-sm font-medium text-slate-900 truncate">{conv.title}</p>
                    {conv.lastMessagePreview && (
                      <p className="text-xs text-slate-500 truncate mt-1">
                        {conv.lastMessagePreview}
                      </p>
                    )}
                    <p className="text-xs text-slate-400 mt-1.5 flex items-center gap-1.5">
                      <span>{lang.name}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono">{formatDate(conv.updatedAtMs)}</span>
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => onDeleteConversation(conv.id)}
                    aria-label={`Delete conversation '${conv.title}'`}
                    className="p-2 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 transition-colors shrink-0 cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              );
            })
          )}
        </div>
      </aside>
      <div className="flex-1" onClick={onClose} aria-hidden="true" />
    </div>
  );
};
