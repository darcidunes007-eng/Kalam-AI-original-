import { useEffect, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import { ErrorBoundary } from './components/ErrorBoundary';
import { VoiceAssistantView } from './components/VoiceAssistantView';
import { WelcomeAuthScreen } from './components/WelcomeAuthScreen';
import type { SpeechSpeed, VoiceLabel } from './config/voices';
import { auth, googleProvider } from './lib/firebase';
import { ensureUserProfile, type UserPreferences } from './services/firestoreService';

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [isCheckingAuth, setIsCheckingAuth] = useState(true);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [isDemoMode, setIsDemoMode] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [preferences, setPreferences] = useState<UserPreferences>({
    preferredLanguage: 'en',
    preferredVoice: 'Clear',
    speechSpeed: 1.0,
  });

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      if (firebaseUser) {
        try {
          const prefs = await ensureUserProfile(firebaseUser);
          setPreferences(prefs);
        } catch (err) {
          console.error('Failed to load user profile:', err);
        }
        setUser(firebaseUser);
        setIsDemoMode(false);
      } else {
        setUser(null);
      }
      setIsCheckingAuth(false);
    });

    return () => unsubscribe();
  }, []);

  const handleGoogleSignIn = async () => {
    setAuthError(null);
    setIsSigningIn(true);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        setAuthError('Sign-in was cancelled. Please try again when ready.');
      } else if (code === 'auth/popup-blocked') {
        setAuthError('Please allow pop-ups in your browser to sign in with Google.');
      } else {
        setAuthError('Unable to complete Google Sign-In right now. Please try again.');
      }
      console.error('Firebase Google Sign-In error:', err);
    } finally {
      setIsSigningIn(false);
    }
  };

  const handleSignOut = async () => {
    try {
      if (!isDemoMode) {
        await signOut(auth);
      }
      setIsDemoMode(false);
      setUser(null);
      setAuthError(null);
    } catch (err) {
      console.error('Sign out failed:', err);
    }
  };

  if (isCheckingAuth) {
    return (
      <div className="min-h-screen bg-[#231A15] text-[#FDFBF7] flex items-center justify-center">
        <div className="flex flex-col items-center gap-4">
          <div className="w-12 h-12 rounded-full border-2 border-[#C68B59]/35 border-t-[#D4A373] animate-spin" />
          <p className="text-xs font-semibold tracking-[0.2em] text-[#D4A373]">
            KALAM AI
          </p>
        </div>
      </div>
    );
  }

  const effectiveUser =
    user ||
    (isDemoMode
      ? ({
          uid: 'demo-citizen-user',
          displayName: 'Demo Citizen',
          email: 'demo@kalam.ai',
          getIdToken: async () => 'demo-token-bypass',
        } as unknown as User)
      : null);

  return (
    <ErrorBoundary>
      {!effectiveUser ? (
        <WelcomeAuthScreen
          onSignIn={handleGoogleSignIn}
          onDemoMode={() => setIsDemoMode(true)}
          isSigningIn={isSigningIn}
          errorMessage={authError}
        />
      ) : (
        <VoiceAssistantView
          user={effectiveUser}
          initialLanguage={preferences.preferredLanguage}
          initialVoice={preferences.preferredVoice as VoiceLabel}
          initialSpeed={preferences.speechSpeed as SpeechSpeed}
          onSignOut={handleSignOut}
        />
      )}
    </ErrorBoundary>
  );
}
