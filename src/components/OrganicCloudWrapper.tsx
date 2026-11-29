import React from 'react';
import type { OrbState } from '../hooks/useVoiceAssistant';

interface OrganicCloudWrapperProps {
  state: OrbState;
  children: React.ReactNode;
}

export const OrganicCloudWrapper: React.FC<OrganicCloudWrapperProps> = ({ state, children }) => {
  const isActive = state !== 'idle';
  const isSpeaking = state === 'speaking';
  const isListening = state === 'listening';

  return (
    <div className="relative flex items-center justify-center p-10 sm:p-12">
      {/* Organic Cloud Layer 1 (Outer fluid cloud wave) */}
      <div
        aria-hidden="true"
        className={`absolute -inset-12 rounded-full transition-all duration-1000 pointer-events-none ${
          isActive ? 'scale-110 opacity-95' : 'scale-100 opacity-60'
        }`}
        style={{
          background:
            'radial-gradient(circle, rgba(198, 139, 89, 0.28) 0%, rgba(35, 26, 21, 0.8) 58%, transparent 85%)',
          animation: isActive ? 'cloud-flow-slow 7s ease-in-out infinite alternate' : 'gentle-float 6s ease-in-out infinite',
        }}
      />

      {/* Organic Cloud Layer 2 (Flowing asymmetric cloud curves) */}
      <div
        aria-hidden="true"
        className={`absolute -inset-6 rounded-[45%_55%_53%_47%/50%_42%_58%_50%] transition-all duration-700 pointer-events-none ${
          isSpeaking || isListening ? 'animate-[spin_12s_linear_infinite]' : 'animate-[spin_28s_linear_infinite]'
        }`}
        style={{
          border: '1px solid rgba(198, 139, 89, 0.4)',
          background: 'linear-gradient(135deg, rgba(74, 53, 37, 0.3) 0%, rgba(21, 18, 16, 0.5) 100%)',
          filter: 'blur(1px)',
        }}
      />

      {/* Organic Cloud Layer 3 (Caramel illumination glow) */}
      <div
        aria-hidden="true"
        className={`absolute -inset-2 rounded-[52%_48%_44%_56%/45%_55%_48%_52%] pointer-events-none transition-opacity duration-500 ${
          isActive ? 'opacity-100 animate-[pulse_3s_ease-in-out_infinite]' : 'opacity-40'
        }`}
        style={{
          boxShadow: isListening
            ? '0 0 35px rgba(198, 139, 89, 0.55)'
            : isSpeaking
              ? '0 0 45px rgba(212, 163, 115, 0.65)'
              : '0 0 20px rgba(74, 53, 37, 0.35)',
        }}
      />

      {/* Central Interactive Voice Orb */}
      <div className="relative z-10">{children}</div>
    </div>
  );
};
