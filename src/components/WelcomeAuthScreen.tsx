import React from 'react';
import { Loader2 } from 'lucide-react';

interface WelcomeAuthScreenProps {
  onSignIn: () => Promise<void>;
  isSigningIn: boolean;
  errorMessage: string | null;
}

const KalamPortraitIllustration: React.FC = () => (
  <svg
    viewBox="0 0 280 300"
    className="w-full h-full object-cover"
    role="img"
    aria-label="Respectful portrait of Dr. APJ Abdul Kalam"
  >
    <defs>
      <radialGradient id="kalamLightBackdrop" cx="50%" cy="44%" r="54%">
        <stop offset="0%" stopColor="#FFFFFF" />
        <stop offset="52%" stopColor="#FFF7EB" />
        <stop offset="82%" stopColor="#FFE4C2" stopOpacity="0.85" />
        <stop offset="100%" stopColor="#FFFDF9" stopOpacity="0.4" />
      </radialGradient>
      <linearGradient id="kalamSkin" x1="0%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" stopColor="#D89B6E" />
        <stop offset="65%" stopColor="#C48356" />
        <stop offset="100%" stopColor="#A96B42" />
      </linearGradient>
      <linearGradient id="kalamHair" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stopColor="#F8FAFC" />
        <stop offset="45%" stopColor="#CBD5E1" />
        <stop offset="100%" stopColor="#94A3B8" />
      </linearGradient>
      <linearGradient id="kalamSuit" x1="0%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" stopColor="#0D1B6E" />
        <stop offset="55%" stopColor="#000080" />
        <stop offset="100%" stopColor="#00004D" />
      </linearGradient>
    </defs>

    {/* Bright luminous backdrop */}
    <rect width="280" height="300" fill="url(#kalamLightBackdrop)" />

    {/* Subtle radiant light rays behind Dr. Kalam */}
    <g opacity="0.55">
      <circle cx="140" cy="126" r="108" fill="#FFFFFF" opacity="0.65" />
      <circle cx="140" cy="126" r="88" fill="#FFF3DF" opacity="0.7" />
    </g>

    {/* Bandhgala Suit & Shoulders */}
    <path
      d="M36 300 C40 238, 72 214, 108 205 L140 218 L172 205 C208 214, 240 238, 244 300 Z"
      fill="url(#kalamSuit)"
    />
    {/* Crisp Bandhgala Mandarin Collar */}
    <path
      d="M110 198 C122 207, 158 207, 170 198 L174 222 C156 232, 124 232, 106 222 Z"
      fill="#000066"
      stroke="#1E3A8A"
      strokeWidth="1.2"
    />
    {/* White inner shirt rim */}
    <path
      d="M118 197 C129 205, 151 205, 162 197 L160 205 C148 211, 132 211, 120 205 Z"
      fill="#FFFFFF"
    />
    {/* Subtle lapel center line & buttons */}
    <line x1="140" y1="228" x2="140" y2="296" stroke="#000042" strokeWidth="1.5" />
    <circle cx="140" cy="246" r="2.6" fill="#CBD5E1" opacity="0.8" />
    <circle cx="140" cy="272" r="2.6" fill="#CBD5E1" opacity="0.8" />

    {/* Neck */}
    <path
      d="M120 176 L120 204 C132 211, 148 211, 160 204 L160 176 Z"
      fill="#B8774D"
    />
    {/* Subtle neck shadow */}
    <path
      d="M120 178 C132 189, 148 189, 160 178 L160 185 C147 193, 133 193, 120 185 Z"
      fill="#985E38"
      opacity="0.5"
    />

    {/* Ears */}
    <ellipse cx="93" cy="134" rx="7.5" ry="13" fill="#B8774D" />
    <ellipse cx="187" cy="134" rx="7.5" ry="13" fill="#B8774D" />

    {/* Iconic Silver-White Swept Hair (Back & Sides) */}
    <path
      d="M84 134 C76 112, 82 76, 106 60 C125 47, 155 47, 174 60 C198 76, 204 112, 196 134 C193 114, 187 95, 174 86 C155 78, 125 78, 106 86 C93 95, 87 114, 84 134 Z"
      fill="url(#kalamHair)"
    />

    {/* Face */}
    <path
      d="M96 112 C96 86, 114 73, 140 73 C166 73, 184 86, 184 112 L183 142 C182 169, 162 188, 140 188 C118 188, 98 169, 97 142 Z"
      fill="url(#kalamSkin)"
    />

    {/* Iconic Parted Silver-White Front Hair Waves */}
    <path
      d="M95 112 C94 84, 113 66, 140 66 C132 76, 116 86, 99 102 Z"
      fill="#F1F5F9"
    />
    <path
      d="M185 112 C186 84, 167 66, 140 66 C148 76, 164 86, 181 102 Z"
      fill="#E2E8F0"
    />
    <path
      d="M100 94 C112 72, 134 62, 140 66 C134 74, 118 88, 101 103 Z"
      fill="#FFFFFF"
      opacity="0.7"
    />
    <path
      d="M180 94 C168 72, 146 62, 140 66 C146 74, 162 88, 179 103 Z"
      fill="#CBD5E1"
      opacity="0.85"
    />

    {/* Forehead expression lines (gentle warmth) */}
    <path d="M121 97 Q140 94 159 97" fill="none" stroke="#9C603A" strokeWidth="1" opacity="0.45" />

    {/* Eyebrows */}
    <path
      d="M109 117 Q121 112 132 117"
      fill="none"
      stroke="#475569"
      strokeWidth="2.6"
      strokeLinecap="round"
    />
    <path
      d="M148 117 Q159 112 171 117"
      fill="none"
      stroke="#475569"
      strokeWidth="2.6"
      strokeLinecap="round"
    />

    {/* Kind, Expressive Eyes */}
    <ellipse cx="121" cy="126" rx="6" ry="3.6" fill="#FFFFFF" />
    <circle cx="121" cy="126" r="2.6" fill="#1E293B" />
    <circle cx="122" cy="125" r="0.8" fill="#FFFFFF" />

    <ellipse cx="159" cy="126" rx="6" ry="3.6" fill="#FFFFFF" />
    <circle cx="159" cy="126" r="2.6" fill="#1E293B" />
    <circle cx="160" cy="125" r="0.8" fill="#FFFFFF" />

    {/* Nose */}
    <path
      d="M140 124 L137 144 C137 148, 143 148, 144 144"
      fill="none"
      stroke="#9A5D37"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />

    {/* Gentle Smile Lines & Warm Smile */}
    <path
      d="M119 152 Q116 159 121 164"
      fill="none"
      stroke="#9C603A"
      strokeWidth="1.2"
      opacity="0.45"
      strokeLinecap="round"
    />
    <path
      d="M161 152 Q164 159 159 164"
      fill="none"
      stroke="#9C603A"
      strokeWidth="1.2"
      opacity="0.45"
      strokeLinecap="round"
    />
    <path
      d="M124 157 Q140 169 156 157"
      fill="none"
      stroke="#7C3F23"
      strokeWidth="2.3"
      strokeLinecap="round"
    />
    <path
      d="M133 166 Q140 169 147 166"
      fill="none"
      stroke="#9C603A"
      strokeWidth="1.2"
      opacity="0.6"
      strokeLinecap="round"
    />
  </svg>
);

export const WelcomeAuthScreen: React.FC<WelcomeAuthScreenProps> = ({
  onSignIn,
  isSigningIn,
  errorMessage,
}) => {
  return (
    <main className="min-h-screen bg-white text-slate-900 flex flex-col relative overflow-hidden">
      {/* Subtle top tricolour accent strip */}
      <div aria-hidden="true" className="h-1 w-full flex shrink-0">
        <div className="flex-1 bg-[#FF9933]" />
        <div className="flex-1 bg-white" />
        <div className="flex-1 bg-[#138808]" />
      </div>

      <div className="flex-1 flex flex-col items-center justify-center px-6 py-10 sm:py-14 relative bg-white">
        <div className="relative z-10 w-full max-w-lg flex flex-col items-center text-center">
          {/* Portrait with radiant bright-light halo effect behind his shoulders */}
          <div className="relative mb-7 flex flex-col items-center">
            <div
              aria-hidden="true"
              className="kalam-light-aura pointer-events-none absolute -inset-12 rounded-full bg-[radial-gradient(circle,rgba(255,255,255,1)_20%,rgba(255,153,51,0.30)_48%,rgba(255,220,170,0.12)_65%,rgba(255,255,255,0)_78%)]"
            />
            <div className="relative w-44 h-44 sm:w-52 sm:h-52 rounded-full p-[3px] bg-gradient-to-b from-[#FF9933] via-slate-100 to-[#138808] shadow-[0_14px_44px_rgba(255,153,51,0.18)]">
              <div className="w-full h-full rounded-full overflow-hidden bg-white ring-4 ring-white">
                <KalamPortraitIllustration />
              </div>
            </div>
            <p className="relative mt-3.5 text-xs font-medium text-slate-600">
              Dr. A. P. J. Abdul Kalam
            </p>
          </div>

          <h1 className="text-3xl sm:text-4xl font-bold font-display tracking-tight text-[#000080] mb-3">
            KALAM AI
          </h1>

          <p className="text-base sm:text-lg text-slate-600 leading-relaxed mb-8 max-w-md [text-wrap:balance]">
            Your simple voice and text assistant for citizen help and official government services.
          </p>

          <button
            type="button"
            onClick={() => void onSignIn()}
            disabled={isSigningIn}
            className="w-full sm:w-auto min-w-[260px] min-h-[48px] inline-flex items-center justify-center gap-3 px-7 py-3 rounded-xl bg-[#000080] hover:bg-[#000066] text-white font-medium text-sm shadow-md shadow-[#000080]/15 transition-colors duration-150 focus:outline-none focus-visible:ring-4 focus-visible:ring-[#FF9933]/60 disabled:opacity-70 cursor-pointer whitespace-nowrap"
          >
            {isSigningIn ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin text-white" />
                <span>Signing in...</span>
              </>
            ) : (
              <>
                <span className="w-6 h-6 rounded-full bg-white flex items-center justify-center shrink-0">
                  <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" aria-hidden="true">
                    <path
                      fill="#4285F4"
                      d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                    />
                    <path
                      fill="#34A853"
                      d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                    />
                    <path
                      fill="#EA4335"
                      d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                    />
                  </svg>
                </span>
                <span>Sign in with Google</span>
              </>
            )}
          </button>

          {errorMessage && (
            <div
              role="alert"
              className="mt-5 w-full rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700"
            >
              {errorMessage}
            </div>
          )}

          <p className="mt-7 text-xs text-slate-500">
            Your conversations stay private to your Google account.
          </p>
        </div>
      </div>
    </main>
  );
};
