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
import { FallingStars } from './FallingStars';
import { HistoryDrawer } from './HistoryDrawer';
import { OrganicCloudWrapper } from './OrganicCloudWrapper';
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
    <div className="min-h-screen lg:h-screen w-full bg-[#231A15] text-[#FDFBF7] flex flex-col overflow-x-hidden lg:overflow-hidden relative">
      <FallingStars />

      {/* Minimal Top Bar */}
      <header className="px-4 sm:px-8 py-3.5 border-b border-[#38281F] bg-[#1C1512]/90 backdrop-blur-md flex items-center justify-between gap-4 shrink-0 relative z-10">
        <span className="text-lg font-bold font-display tracking-tight text-[#FDFBF7] whitespace-nowrap shrink-0">
          KALAM AI
        </span>

        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => setIsHistoryOpen(true)}
            aria-label="Open saved conversations"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#2C211B] hover:bg-[#C68B59] hover:text-[#231A15] border border-[#38281F] text-xs font-medium text-[#FDFBF7] transition-colors cursor-pointer whitespace-nowrap min-h-[38px]"
          >
            <History className="w-3.5 h-3.5" />
            <span>History</span>
          </button>

          <button
            type="button"
            onClick={() => void assistant.startNewConversation()}
            aria-label="Start new conversation"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#2C211B] hover:bg-[#C68B59] hover:text-[#231A15] border border-[#38281F] text-xs font-medium text-[#FDFBF7] transition-colors cursor-pointer whitespace-nowrap min-h-[38px]"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New</span>
          </button>

          <button
            type="button"
            onClick={() => void handleSignOutClick()}
            aria-label="Sign out"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#2C211B] hover:bg-[#C68B59] hover:text-[#231A15] border border-[#38281F] text-xs font-medium text-[#FDFBF7] transition-colors cursor-pointer whitespace-nowrap min-h-[38px]"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Sign out</span>
          </button>
        </div>
      </header>

      {/* Main Content: Voice + Text Stage & Clean Conversation Area */}
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row max-w-[1440px] w-full mx-auto px-4 sm:px-8 py-4 sm:py-6 gap-6 relative z-10">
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
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-[#1C1512] hover:bg-[#2C211B] border border-[#38281F] text-xs sm:text-sm font-medium text-[#FDFBF7] transition-colors cursor-pointer whitespace-nowrap min-h-[40px]"
            >
              <Globe className="w-4 h-4 text-[#D4A373] shrink-0" />
              <span className="truncate max-w-[170px] sm:max-w-none">
                {currentLang.name} ({currentLang.nativeName})
              </span>
            </button>

            <button
              type="button"
              onClick={() => setIsVoiceOpen(true)}
              aria-label={`Change voice settings, currently ${voiceLabel}`}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-[#1C1512] hover:bg-[#2C211B] border border-[#38281F] text-xs sm:text-sm font-medium text-[#FDFBF7] transition-colors cursor-pointer whitespace-nowrap min-h-[40px]"
            >
              <SlidersHorizontal className="w-4 h-4 text-[#D4A373] shrink-0" />
              <span>
                Voice: {voiceLabel}
                {speechSpeed !== 1.0 ? ` · ${speechSpeed}x` : ''}
              </span>
            </button>
          </div>

          {/* Central Organic Cloud Voice Orb + Microphone Primary Action */}
          <div className="w-full flex flex-col items-center justify-center text-center my-auto py-1">
            {assistant.languageNotice && (
              <div
                role="status"
                className="mb-2 text-xs font-medium text-[#D4A373]"
              >
                Language changed to {assistant.languageNotice.languageName} ·{' '}
                {assistant.languageNotice.nativeName}
              </div>
            )}

            <OrganicCloudWrapper state={assistant.orbState}>
              <VoiceOrb
                state={assistant.orbState}
                inputLevelRef={assistant.inputLevelRef}
                outputLevelRef={assistant.outputLevelRef}
                outputFreqBinsRef={assistant.outputFreqBinsRef}
                onToggle={assistant.toggleOrb}
              />
            </OrganicCloudWrapper>

            <p
              aria-live="polite"
              className="mt-2 text-base font-medium text-[#FDFBF7]"
            >
              {assistant.statusMessage || ORB_INSTRUCTION_COPY[assistant.orbState]}
            </p>

            {/* Primary Action 1: Speak Your Problem (Microphone Button) */}
            <div className="mt-4 flex items-center justify-center gap-2.5 flex-wrap">
              {assistant.orbState === 'idle' ? (
                <button
                  type="button"
                  onClick={assistant.toggleOrb}
                  className="inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl bg-[#4A3525] hover:bg-[#C68B59] hover:text-[#231A15] border border-[#5C4230] text-[#FDFBF7] text-sm font-medium shadow-md transition-all duration-200 cursor-pointer whitespace-nowrap min-h-[46px] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#C68B59]"
                >
                  <Mic className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>Speak Your Problem</span>
                </button>
              ) : assistant.orbState === 'speaking' ? (
                <>
                  <button
                    type="button"
                    onClick={assistant.stopSpeaking}
                    className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-[#4A3525] hover:bg-[#C68B59] hover:text-[#231A15] border border-[#5C4230] text-[#FDFBF7] text-sm font-medium shadow-md transition-all duration-200 cursor-pointer whitespace-nowrap min-h-[46px]"
                  >
                    <Square className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
                    <span>Stop speaking</span>
                  </button>
                  <button
                    type="button"
                    onClick={assistant.stopConversation}
                    className="inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-[#1C1512] hover:bg-[#2C211B] border border-[#38281F] text-[#FDFBF7] text-sm font-medium transition-colors cursor-pointer whitespace-nowrap min-h-[46px]"
                  >
                    <MicOff className="w-4 h-4" aria-hidden="true" />
                    <span>Turn off mic</span>
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={assistant.stopConversation}
                  className="inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl bg-[#2A1715] hover:bg-[#3D201C] border border-red-500/40 text-[#FDFBF7] text-sm font-medium transition-colors cursor-pointer whitespace-nowrap min-h-[46px]"
                >
                  <MicOff className="w-4 h-4 text-red-300" aria-hidden="true" />
                  <span>Stop Microphone</span>
                </button>
              )}
            </div>

            {assistant.errorMessage && (
              <div
                role="alert"
                className="mt-3 max-w-md w-full rounded-xl bg-[#2A1715] border border-red-500/40 px-4 py-2.5 text-center text-xs sm:text-sm text-red-200"
              >
                {assistant.errorMessage}
              </div>
            )}
          </div>

          {/* Primary Action 2: Describe Your Problem (Optional Text Box) */}
          <form
            onSubmit={(e) => void handleSubmitText(e)}
            className="w-full rounded-2xl bg-[#1C1512] border border-[#38281F] p-3.5 focus-within:border-[#C68B59] transition-colors"
          >
            <label
              htmlFor="problem-description-input"
              className="block text-xs font-semibold text-[#D1C7BD] mb-1.5"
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
                className="flex-1 resize-none bg-transparent text-sm text-[#FDFBF7] placeholder:text-[#D1C7BD]/40 focus:outline-none leading-relaxed py-1"
              />
              <button
                type="submit"
                disabled={assistant.isSubmittingText || problemText.trim().length === 0}
                aria-label="Send problem description"
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#4A3525] hover:bg-[#C68B59] hover:text-[#231A15] disabled:bg-[#1C1512] disabled:text-[#D1C7BD]/30 border border-[#5C4230] text-[#FDFBF7] text-xs sm:text-sm font-medium transition-colors cursor-pointer whitespace-nowrap min-h-[42px] shrink-0"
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
              <p className="mt-1.5 text-xs text-[#D4A373]">{inputHint}</p>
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
