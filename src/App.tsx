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
      await signOut(auth);
      setAuthError(null);
    } catch (err) {
      console.error('Sign out failed:', err);
    }
  };

  if (isCheckingAuth) {
    return (
      <div className="min-h-screen bg-white text-slate-900 flex items-center justify-center">
        <div className="flex flex-col items-center gap-4">
          <div className="w-11 h-11 rounded-full border-2 border-[#FF9933]/35 border-t-[#000080] animate-spin" />
          <p className="text-xs font-semibold tracking-[0.18em] text-[#000080]">
            KALAM AI
          </p>
        </div>
      </div>
    );
  }

  return (
    <ErrorBoundary>
      {!user ? (
        <WelcomeAuthScreen
          onSignIn={handleGoogleSignIn}
          isSigningIn={isSigningIn}
          errorMessage={authError}
        />
      ) : (
        <VoiceAssistantView
          user={user}
          initialLanguage={preferences.preferredLanguage}
          initialVoice={preferences.preferredVoice as VoiceLabel}
          initialSpeed={preferences.speechSpeed as SpeechSpeed}
          onSignOut={handleSignOut}
        />
      )}
    </ErrorBoundary>
  );
}
