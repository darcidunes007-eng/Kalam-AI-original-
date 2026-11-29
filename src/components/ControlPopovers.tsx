import React, { useState } from 'react';
import { Check, Loader2, Volume2, X } from 'lucide-react';
import { SUPPORTED_LANGUAGES, type SupportedLanguage } from '../config/languages';
import {
  SPEECH_SPEED_OPTIONS,
  VOICE_OPTIONS,
  type SpeechSpeed,
  type VoiceLabel,
} from '../config/voices';

interface LanguageSelectorModalProps {
  isOpen: boolean;
  selectedCode: string;
  onSelect: (code: string) => void;
  onClose: () => void;
}

export const LanguageSelectorModal: React.FC<LanguageSelectorModalProps> = ({
  isOpen,
  selectedCode,
  onSelect,
  onClose,
}) => {
  if (!isOpen) return null;

  const indianLanguages = SUPPORTED_LANGUAGES.filter((l) => l.region === 'indian');
  const globalLanguages = SUPPORTED_LANGUAGES.filter((l) => l.region === 'global');

  const renderGroup = (heading: string, list: SupportedLanguage[]) => (
    <div>
      <h3 className="text-xs font-semibold text-slate-500 mb-3">{heading}</h3>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        {list.map((lang) => {
          const active = lang.code === selectedCode;
          return (
            <button
              key={lang.code}
              type="button"
              onClick={() => {
                onSelect(lang.code);
                onClose();
              }}
              className={`flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl border text-left transition-colors cursor-pointer min-h-[44px] ${
                active
                  ? 'border-[#000080] bg-[#000080]/[0.05] text-[#000080]'
                  : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-800'
              }`}
            >
              <div className="min-w-0">
                <div className="text-sm font-medium truncate">{lang.name}</div>
                <div className="text-xs text-slate-500 flex items-center gap-1.5">
                  <span>{lang.nativeName}</span>
                  {lang.tier === 'beta' && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>Beta voice</span>
                    </>
                  )}
                </div>
              </div>
              {active && <Check className="w-4 h-4 text-[#138808] shrink-0" />}
            </button>
          );
        })}
      </div>
    </div>
  );

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Select conversation language"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/45 backdrop-blur-xs"
    >
      <div className="w-full max-w-xl max-h-[85vh] flex flex-col rounded-2xl bg-white text-slate-900 border border-slate-200 shadow-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold font-display text-slate-900">
              Conversation Language
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Or say &ldquo;Switch to Tamil&rdquo; or &ldquo;Speak in Hindi&rdquo; anytime
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close language selector"
            className="p-2 rounded-lg text-slate-500 hover:text-slate-800 hover:bg-slate-100 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 overflow-y-auto space-y-6">
          {renderGroup('Indian Languages', indianLanguages)}
          {renderGroup('Global Languages', globalLanguages)}
        </div>
      </div>
    </div>
  );
};

interface VoiceSettingsModalProps {
  isOpen: boolean;
  selectedVoice: VoiceLabel;
  selectedSpeed: SpeechSpeed;
  onSelectVoice: (voice: VoiceLabel) => void;
  onSelectSpeed: (speed: SpeechSpeed) => void;
  onPreviewVoice: (voice: VoiceLabel) => Promise<void>;
  onClose: () => void;
}

export const VoiceSettingsModal: React.FC<VoiceSettingsModalProps> = ({
  isOpen,
  selectedVoice,
  selectedSpeed,
  onSelectVoice,
  onSelectSpeed,
  onPreviewVoice,
  onClose,
}) => {
  const [previewingVoice, setPreviewingVoice] = useState<VoiceLabel | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);

  if (!isOpen) return null;

  const handlePreview = async (e: React.MouseEvent, label: VoiceLabel) => {
    e.stopPropagation();
    setPreviewError(null);
    setPreviewingVoice(label);
    try {
      await onPreviewVoice(label);
    } catch (err) {
      setPreviewError(err instanceof Error ? err.message : 'Unable to preview voice.');
    } finally {
      setPreviewingVoice(null);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Voice and speaking speed settings"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/45 backdrop-blur-xs"
    >
      <div className="w-full max-w-lg max-h-[85vh] flex flex-col rounded-2xl bg-white text-slate-900 border border-slate-200 shadow-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold font-display text-slate-900">
              Voice Settings
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Choose how KALAM AI sounds and how fast it speaks
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close voice settings"
            className="p-2 rounded-lg text-slate-500 hover:text-slate-800 hover:bg-slate-100 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 overflow-y-auto space-y-6">
          <div>
            <h3 className="text-xs font-semibold text-slate-500 mb-3">Assistant Voice</h3>
            <div className="space-y-2">
              {VOICE_OPTIONS.map((option) => {
                const active = option.label === selectedVoice;
                const isPreviewing = previewingVoice === option.label;

                return (
                  <div
                    key={option.label}
                    className={`flex items-center justify-between gap-3 p-3.5 rounded-xl border transition-colors ${
                      active
                        ? 'border-[#000080] bg-[#000080]/[0.04]'
                        : 'border-slate-200 bg-white hover:bg-slate-50'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => onSelectVoice(option.label)}
                      className="flex-1 text-left cursor-pointer min-w-0"
                    >
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-medium text-slate-900">{option.label}</span>
                        {active && <Check className="w-4 h-4 text-[#138808]" />}
                      </div>
                      <p className="text-xs text-slate-500 mt-0.5">{option.description}</p>
                    </button>

                    <button
                      type="button"
                      onClick={(e) => void handlePreview(e, option.label)}
                      disabled={isPreviewing}
                      aria-label={`Preview ${option.label} voice`}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-xs font-medium text-slate-700 shrink-0 cursor-pointer disabled:opacity-60 whitespace-nowrap"
                    >
                      {isPreviewing ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-[#000080]" />
                      ) : (
                        <Volume2 className="w-3.5 h-3.5 text-[#000080]" />
                      )}
                      <span>Preview</span>
                    </button>
                  </div>
                );
              })}
            </div>
            {previewError && (
              <p role="alert" className="mt-2.5 text-xs text-red-600">
                {previewError}
              </p>
            )}
          </div>

          <div>
            <h3 className="text-xs font-semibold text-slate-500 mb-3">Speaking Speed</h3>
            <div className="grid grid-cols-3 gap-2">
              {SPEECH_SPEED_OPTIONS.map((opt) => {
                const active = opt.value === selectedSpeed;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => onSelectSpeed(opt.value)}
                    className={`px-3 py-2.5 rounded-xl border text-xs font-medium transition-colors cursor-pointer whitespace-nowrap min-h-[42px] ${
                      active
                        ? 'border-[#000080] bg-[#000080] text-white'
                        : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-700'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
