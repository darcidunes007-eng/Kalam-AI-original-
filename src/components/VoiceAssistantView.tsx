import React, { useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  ArrowUp,
  Globe,
  History,
  Loader2,
  LogOut,
  Mic,
  MicOff,
  Plus,
  SlidersHorizontal,
  Square,
} from 'lucide-react';
import { getLanguageByCode } from '../config/languages';
import type { SpeechSpeed, VoiceLabel } from '../config/voices';
import { useVoiceAssistant, type OrbState } from '../hooks/useVoiceAssistant';
import {
  deleteConversationRecord,
  subscribeConversationMessages,
  subscribeConversations,
  type ConversationSummary,
} from '../services/firestoreService';
import type { TranscriptEntry } from '../utils/transcript';
import { ConversationPanel } from './ConversationPanel';
import { LanguageSelectorModal, VoiceSettingsModal } from './ControlPopovers';
import { HistoryDrawer } from './HistoryDrawer';
import { VoiceOrb } from './VoiceOrb';

interface VoiceAssistantViewProps {
  user: User;
  initialLanguage: string;
  initialVoice: VoiceLabel;
  initialSpeed: SpeechSpeed;
  onSignOut: () => Promise<void>;
}

const ORB_INSTRUCTION_COPY: Record<OrbState, string> = {
  idle: 'Speak about your problem.',
  listening: 'Listening. Speak about your problem.',
  processing: 'Thinking about your question.',
  speaking: 'KALAM AI is speaking.',
};

export const VoiceAssistantView: React.FC<VoiceAssistantViewProps> = ({
  user,
  initialLanguage,
  initialVoice,
  initialSpeed,
  onSignOut,
}) => {
  const [languageCode, setLanguageCode] = useState<string>(initialLanguage);
  const [voiceLabel, setVoiceLabel] = useState<VoiceLabel>(initialVoice);
  const [speechSpeed, setSpeechSpeed] = useState<SpeechSpeed>(initialSpeed);

  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [transcripts, setTranscripts] = useState<TranscriptEntry[]>([]);
  const [problemText, setProblemText] = useState('');
  const [inputHint, setInputHint] = useState<string | null>(null);

  const [isLanguageOpen, setIsLanguageOpen] = useState(false);
  const [isVoiceOpen, setIsVoiceOpen] = useState(false);
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);

  const assistant = useVoiceAssistant({
    user,
    activeConversationId,
    setActiveConversationId,
    languageCode,
    setLanguageCode,
    voiceLabel,
    setVoiceLabel,
    speechSpeed,
    setSpeechSpeed,
    transcripts,
    setTranscripts,
  });

  const orbStateRef = React.useRef<OrbState>(assistant.orbState);
  orbStateRef.current = assistant.orbState;

  useEffect(() => {
    const unsubscribe = subscribeConversations(user.uid, (list) => {
      setConversations(list);
    });
    return () => unsubscribe();
  }, [user.uid]);

  useEffect(() => {
    if (!activeConversationId) return;
    const unsubscribe = subscribeConversationMessages(user.uid, activeConversationId, (msgs) => {
      if (orbStateRef.current === 'idle' && msgs.length > 0) {
        setTranscripts(msgs);
      }
    });
    return () => unsubscribe();
  }, [activeConversationId, user.uid]);

  const activeConv = conversations.find((c) => c.id === activeConversationId);
  const currentLang = getLanguageByCode(languageCode);
  const isSessionActive = assistant.orbState !== 'idle';

  const handleSelectConversation = (conv: ConversationSummary) => {
    assistant.stopConversation();
    setActiveConversationId(conv.id);
    setLanguageCode(conv.language);
    setVoiceLabel(conv.voice);
  };

  const handleDeleteConversation = async (conversationId: string) => {
    if (conversationId === activeConversationId) {
      await assistant.startNewConversation();
    }
    await deleteConversationRecord(user.uid, conversationId);
  };

  const handleSignOutClick = async () => {
    assistant.stopConversation();
    await onSignOut();
  };

  const handleSubmitText = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const trimmed = problemText.trim();
    if (trimmed.length < 3) {
      setInputHint('Please write a few words about your problem.');
      return;
    }
    setInputHint(null);
    setProblemText('');
    await assistant.submitTextProblem(trimmed);
  };

  const handleTextareaKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void handleSubmitText();
    }
  };

  return (
    <div className="min-h-screen lg:h-screen w-full bg-white text-slate-900 flex flex-col overflow-x-hidden lg:overflow-hidden">
      {/* Subtle top tricolour accent line */}
      <div aria-hidden="true" className="h-1 w-full flex shrink-0">
        <div className="flex-1 bg-[#FF9933]" />
        <div className="flex-1 bg-white" />
        <div className="flex-1 bg-[#138808]" />
      </div>

      {/* Minimal Top Bar */}
      <header className="px-4 sm:px-8 py-3 border-b border-slate-200/80 bg-white flex items-center justify-between gap-4 shrink-0">
        <span className="text-lg font-bold font-display tracking-tight text-[#000080] whitespace-nowrap shrink-0">
          KALAM AI
        </span>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setIsHistoryOpen(true)}
            aria-label="Open saved conversations"
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#F8FAFC] hover:bg-slate-100 border border-slate-200 text-xs font-medium text-slate-700 transition-colors cursor-pointer whitespace-nowrap min-h-[40px]"
          >
            <History className="w-3.5 h-3.5 text-slate-600" />
            <span>History</span>
          </button>

          <button
            type="button"
            onClick={() => void assistant.startNewConversation()}
            aria-label="Start new conversation"
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#F8FAFC] hover:bg-slate-100 border border-slate-200 text-xs font-medium text-slate-700 transition-colors cursor-pointer whitespace-nowrap min-h-[40px]"
          >
            <Plus className="w-3.5 h-3.5 text-slate-600" />
            <span>New</span>
          </button>

          <button
            type="button"
            onClick={() => void handleSignOutClick()}
            aria-label="Sign out"
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#F8FAFC] hover:bg-slate-100 border border-slate-200 text-xs font-medium text-slate-700 transition-colors cursor-pointer whitespace-nowrap min-h-[40px]"
          >
            <LogOut className="w-3.5 h-3.5 text-slate-600" />
            <span className="hidden sm:inline">Sign out</span>
          </button>
        </div>
      </header>

      {/* Main Content: Voice + Text Stage & Clean Conversation Area */}
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row max-w-[1440px] w-full mx-auto px-4 sm:px-8 py-4 sm:py-6 gap-6">
        {/* Left / Top Assistant Controls Stage */}
        <section
          aria-label="Speak or describe your problem"
          className="lg:w-[46%] xl:w-[44%] flex flex-col justify-between items-center gap-4 shrink-0"
        >
          {/* Simple Language Selector & Clear Voice Controls */}
          <div className="w-full flex items-center justify-center sm:justify-start gap-2.5 flex-wrap">
            <button
              type="button"
              onClick={() => setIsLanguageOpen(true)}
              aria-label={`Change language, currently ${currentLang.name}`}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-[#F8FAFC] hover:bg-slate-100 border border-slate-200 text-xs sm:text-sm font-medium text-slate-800 transition-colors cursor-pointer whitespace-nowrap min-h-[42px]"
            >
              <Globe className="w-4 h-4 text-[#FF9933] shrink-0" />
              <span className="truncate max-w-[170px] sm:max-w-none">
                {currentLang.name} ({currentLang.nativeName})
              </span>
            </button>

            <button
              type="button"
              onClick={() => setIsVoiceOpen(true)}
              aria-label={`Change voice settings, currently ${voiceLabel}`}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-[#F8FAFC] hover:bg-slate-100 border border-slate-200 text-xs sm:text-sm font-medium text-slate-800 transition-colors cursor-pointer whitespace-nowrap min-h-[42px]"
            >
              <SlidersHorizontal className="w-4 h-4 text-[#000080] shrink-0" />
              <span>
                Voice: {voiceLabel}
                {speechSpeed !== 1.0 ? ` · ${speechSpeed}x` : ''}
              </span>
            </button>
          </div>

          {/* Central Voice Orb + Microphone Primary Action */}
          <div className="w-full flex flex-col items-center justify-center text-center my-auto py-1">
            {assistant.languageNotice && (
              <div
                role="status"
                className="mb-2 text-xs font-medium text-[#138808]"
              >
                Language changed to {assistant.languageNotice.languageName} ·{' '}
                {assistant.languageNotice.nativeName}
              </div>
            )}

            <VoiceOrb
              state={assistant.orbState}
              inputLevelRef={assistant.inputLevelRef}
              outputLevelRef={assistant.outputLevelRef}
              outputFreqBinsRef={assistant.outputFreqBinsRef}
              onToggle={assistant.toggleOrb}
            />

            <p
              aria-live="polite"
              className="mt-2 text-base font-medium text-slate-800"
            >
              {assistant.statusMessage || ORB_INSTRUCTION_COPY[assistant.orbState]}
            </p>

            {/* Primary Action 1: Speak Your Problem (Microphone Button) */}
            <div className="mt-4 flex items-center justify-center gap-2.5 flex-wrap">
              {assistant.orbState === 'idle' ? (
                <button
                  type="button"
                  onClick={assistant.toggleOrb}
                  className="inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl bg-[#000080] hover:bg-[#000066] text-white text-sm font-medium shadow-sm transition-colors cursor-pointer whitespace-nowrap min-h-[46px] focus:outline-none focus-visible:ring-4 focus-visible:ring-[#FF9933]/60"
                >
                  <Mic className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>Speak Your Problem</span>
                </button>
              ) : assistant.orbState === 'speaking' ? (
                <>
                  <button
                    type="button"
                    onClick={assistant.stopSpeaking}
                    className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-[#000080] hover:bg-[#000066] text-white text-sm font-medium shadow-sm transition-colors cursor-pointer whitespace-nowrap min-h-[46px]"
                  >
                    <Square className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
                    <span>Stop speaking</span>
                  </button>
                  <button
                    type="button"
                    onClick={assistant.stopConversation}
                    className="inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-[#F8FAFC] hover:bg-slate-100 border border-slate-200 text-slate-700 text-sm font-medium transition-colors cursor-pointer whitespace-nowrap min-h-[46px]"
                  >
                    <MicOff className="w-4 h-4" aria-hidden="true" />
                    <span>Turn off mic</span>
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={assistant.stopConversation}
                  className="inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl bg-[#FFF6EB] hover:bg-[#FFEBD4] border border-[#FF9933] text-slate-900 text-sm font-medium transition-colors cursor-pointer whitespace-nowrap min-h-[46px]"
                >
                  <MicOff className="w-4 h-4 text-[#B45309]" aria-hidden="true" />
                  <span>Stop Microphone</span>
                </button>
              )}
            </div>

            {assistant.errorMessage && (
              <div
                role="alert"
                className="mt-3 max-w-md w-full rounded-xl bg-red-50 border border-red-200 px-4 py-2.5 text-center text-xs sm:text-sm text-red-700"
              >
                {assistant.errorMessage}
              </div>
            )}
          </div>

          {/* Primary Action 2: Describe Your Problem (Optional Text Box) */}
          <form
            onSubmit={(e) => void handleSubmitText(e)}
            className="w-full rounded-2xl bg-[#F8FAFC] border border-slate-200 p-3 focus-within:border-[#000080] focus-within:bg-white transition-colors"
          >
            <label
              htmlFor="problem-description-input"
              className="block text-xs font-semibold text-slate-700 mb-1.5"
            >
              Describe Your Problem
            </label>
            <div className="flex items-end gap-2">
              <textarea
                id="problem-description-input"
                rows={2}
                value={problemText}
                onChange={(e) => {
                  setProblemText(e.target.value);
                  if (inputHint) setInputHint(null);
                }}
                onKeyDown={handleTextareaKeyDown}
                placeholder="Describe your problem here."
                disabled={assistant.isSubmittingText}
                className="flex-1 resize-none bg-transparent text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none leading-relaxed py-1"
              />
              <button
                type="submit"
                disabled={assistant.isSubmittingText || problemText.trim().length === 0}
                aria-label="Send problem description"
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#138808] hover:bg-[#0F6E06] disabled:bg-slate-200 disabled:text-slate-500 text-white text-xs sm:text-sm font-medium transition-colors cursor-pointer whitespace-nowrap min-h-[42px] shrink-0"
              >
                {assistant.isSubmittingText ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                    <span>Checking</span>
                  </>
                ) : (
                  <>
                    <span>Ask</span>
                    <ArrowUp className="w-4 h-4" aria-hidden="true" />
                  </>
                )}
              </button>
            </div>
            {inputHint && (
              <p className="mt-1.5 text-xs text-[#B45309]">{inputHint}</p>
            )}
          </form>
        </section>

        {/* Right / Bottom Clean Conversation Area */}
        <div className="flex-1 min-h-[42vh] lg:min-h-0 lg:h-full">
          <ConversationPanel
            title={activeConv?.title || 'Your Conversation'}
            languageCode={languageCode}
            transcripts={transcripts}
            isSessionActive={isSessionActive}
            searchNotice={assistant.searchNotice}
            isRetryingSearch={assistant.isRetryingSearch}
            onRetrySearch={() => void assistant.retryOfficialSearch()}
            onDismissSearchNotice={assistant.dismissSearchNotice}
          />
        </div>
      </div>

      {/* Modals & Drawers */}
      <LanguageSelectorModal
        isOpen={isLanguageOpen}
        selectedCode={languageCode}
        onSelect={(code) => void assistant.changeLanguage(code)}
        onClose={() => setIsLanguageOpen(false)}
      />

      <VoiceSettingsModal
        isOpen={isVoiceOpen}
        selectedVoice={voiceLabel}
        selectedSpeed={speechSpeed}
        onSelectVoice={(voice) => void assistant.changeVoice(voice)}
        onSelectSpeed={assistant.changeSpeechSpeed}
        onPreviewVoice={assistant.previewVoice}
        onClose={() => setIsVoiceOpen(false)}
      />

      <HistoryDrawer
        isOpen={isHistoryOpen}
        conversations={conversations}
        activeConversationId={activeConversationId}
        onSelectConversation={handleSelectConversation}
        onDeleteConversation={(id) => void handleDeleteConversation(id)}
        onNewConversation={() => void assistant.startNewConversation()}
        onClose={() => setIsHistoryOpen(false)}
      />
    </div>
  );
};
