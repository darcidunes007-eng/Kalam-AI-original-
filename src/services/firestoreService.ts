import type { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Timestamp,
} from 'firebase/firestore';
import { getLanguageByCode } from '../config/languages';
import { getVoiceOption, normalizeSpeechSpeed, type SpeechSpeed, type VoiceLabel } from '../config/voices';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  sanitizeReferencesForPersistence,
  type OfficialWebsiteReference,
} from '../utils/officialReferences';
import { sanitizeId, truncateText, type TranscriptEntry, type TranscriptRole } from '../utils/transcript';

export interface UserPreferences {
  preferredLanguage: string;
  preferredVoice: VoiceLabel;
  speechSpeed: SpeechSpeed;
}

export interface ConversationSummary {
  id: string;
  ownerId: string;
  title: string;
  language: string;
  voice: VoiceLabel;
  messageCount: number;
  lastMessagePreview: string;
  createdAtMs: number;
  updatedAtMs: number;
}

function timestampToMs(ts: unknown): number {
  if (ts && typeof (ts as Timestamp).toMillis === 'function') {
    return (ts as Timestamp).toMillis();
  }
  return Date.now();
}

export async function ensureUserProfile(user: User): Promise<UserPreferences> {
  const userPath = `users/${user.uid}`;
  const userRef = doc(db, 'users', user.uid);
  const safeDisplayName = truncateText(user.displayName || user.email?.split('@')[0] || 'KALAM User', 120);
  const safeEmail = truncateText(user.email || `${user.uid}@user.local`, 254);

  try {
    const snap = await getDoc(userRef);
    if (!snap.exists()) {
      const defaults: UserPreferences = {
        preferredLanguage: 'en',
        preferredVoice: 'Clear',
        speechSpeed: 1.0,
      };
      const payload: Record<string, unknown> = {
        uid: sanitizeId(user.uid),
        displayName: safeDisplayName,
        email: safeEmail,
        preferredLanguage: defaults.preferredLanguage,
        preferredVoice: defaults.preferredVoice,
        speechSpeed: defaults.speechSpeed,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (user.photoURL) {
        payload.photoURL = truncateText(user.photoURL, 500);
      }
      await setDoc(userRef, payload);
      return defaults;
    }

    const data = snap.data();
    return {
      preferredLanguage: getLanguageByCode(String(data.preferredLanguage || 'en')).code,
      preferredVoice: getVoiceOption(String(data.preferredVoice || 'Clear')).label,
      speechSpeed: normalizeSpeechSpeed(data.speechSpeed),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, userPath);
  }
}

export async function updateUserPreferences(
  uid: string,
  updates: Partial<UserPreferences>
): Promise<void> {
  const userPath = `users/${uid}`;
  const userRef = doc(db, 'users', uid);

  const sanitized: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };
  if (updates.preferredLanguage !== undefined) {
    sanitized.preferredLanguage = getLanguageByCode(updates.preferredLanguage).code;
  }
  if (updates.preferredVoice !== undefined) {
    sanitized.preferredVoice = getVoiceOption(updates.preferredVoice).label;
  }
  if (updates.speechSpeed !== undefined) {
    sanitized.speechSpeed = normalizeSpeechSpeed(updates.speechSpeed);
  }

  try {
    await updateDoc(userRef, sanitized);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, userPath);
  }
}

export function subscribeConversations(
  uid: string,
  onUpdate: (conversations: ConversationSummary[]) => void
): () => void {
  const colPath = `users/${uid}/conversations`;
  const q = query(
    collection(db, 'users', uid, 'conversations'),
    where('ownerId', '==', uid),
    limit(50)
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const list: ConversationSummary[] = snapshot.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          ownerId: String(data.ownerId || uid),
          title: String(data.title || 'Voice Conversation'),
          language: getLanguageByCode(String(data.language || 'en')).code,
          voice: getVoiceOption(String(data.voice || 'Clear')).label,
          messageCount: typeof data.messageCount === 'number' ? data.messageCount : 0,
          lastMessagePreview: String(data.lastMessagePreview || ''),
          createdAtMs: timestampToMs(data.createdAt),
          updatedAtMs: timestampToMs(data.updatedAt),
        };
      });
      list.sort((a, b) => b.updatedAtMs - a.updatedAtMs);
      onUpdate(list);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, colPath);
    }
  );
}

export function subscribeConversationMessages(
  uid: string,
  conversationId: string,
  onUpdate: (messages: TranscriptEntry[]) => void
): () => void {
  const safeConvId = sanitizeId(conversationId);
  const colPath = `users/${uid}/conversations/${safeConvId}/messages`;
  const q = query(
    collection(db, 'users', uid, 'conversations', safeConvId, 'messages'),
    where('ownerId', '==', uid),
    limit(200)
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const list: TranscriptEntry[] = snapshot.docs.map((d) => {
        const data = d.data();
        const role: TranscriptRole =
          data.role === 'user' || data.role === 'assistant' || data.role === 'system'
            ? data.role
            : 'assistant';
        const references = sanitizeReferencesForPersistence(
          Array.isArray(data.references) ? (data.references as OfficialWebsiteReference[]) : undefined
        );
        return {
          id: d.id,
          role,
          text: String(data.text || ''),
          language: getLanguageByCode(String(data.language || 'en')).code,
          sequence: typeof data.sequence === 'number' ? data.sequence : 0,
          createdAtMs: timestampToMs(data.createdAt),
          isPartial: false,
          ...(references ? { references } : {}),
        };
      });
      list.sort((a, b) => a.sequence - b.sequence || a.createdAtMs - b.createdAtMs);
      onUpdate(list);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, colPath);
    }
  );
}

export async function createConversationRecord(
  uid: string,
  params: {
    id: string;
    title: string;
    language: string;
    voice: VoiceLabel;
  }
): Promise<string> {
  const safeId = sanitizeId(params.id);
  const docPath = `users/${uid}/conversations/${safeId}`;
  try {
    await setDoc(doc(db, 'users', uid, 'conversations', safeId), {
      id: safeId,
      ownerId: uid,
      title: truncateText(params.title || 'Voice Conversation', 160),
      language: getLanguageByCode(params.language).code,
      voice: getVoiceOption(params.voice).label,
      messageCount: 0,
      lastMessagePreview: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return safeId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, docPath);
  }
}

export async function updateConversationRecord(
  uid: string,
  conversationId: string,
  updates: {
    title?: string;
    language?: string;
    voice?: VoiceLabel;
    messageCount?: number;
    lastMessagePreview?: string;
  }
): Promise<void> {
  const safeId = sanitizeId(conversationId);
  const docPath = `users/${uid}/conversations/${safeId}`;
  const payload: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };
  if (updates.title !== undefined) {
    payload.title = truncateText(updates.title || 'Voice Conversation', 160);
  }
  if (updates.language !== undefined) {
    payload.language = getLanguageByCode(updates.language).code;
  }
  if (updates.voice !== undefined) {
    payload.voice = getVoiceOption(updates.voice).label;
  }
  if (updates.messageCount !== undefined) {
    payload.messageCount = Math.max(0, Math.min(10000, Math.floor(updates.messageCount)));
  }
  if (updates.lastMessagePreview !== undefined) {
    payload.lastMessagePreview = truncateText(updates.lastMessagePreview, 240);
  }

  try {
    await updateDoc(doc(db, 'users', uid, 'conversations', safeId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, docPath);
  }
}

export async function persistTranscriptMessage(
  uid: string,
  conversationId: string,
  message: TranscriptEntry
): Promise<void> {
  const safeConvId = sanitizeId(conversationId);
  const safeMsgId = sanitizeId(message.id);
  const docPath = `users/${uid}/conversations/${safeConvId}/messages/${safeMsgId}`;

  const cleanText = truncateText(message.text, 8000);
  if (!cleanText) return;

  const cleanRefs = sanitizeReferencesForPersistence(message.references);
  const payload: Record<string, unknown> = {
    id: safeMsgId,
    ownerId: uid,
    conversationId: safeConvId,
    role: message.role,
    text: cleanText,
    language: getLanguageByCode(message.language).code,
    sequence: Math.max(0, Math.min(100000, Math.floor(message.sequence))),
    createdAt: serverTimestamp(),
  };
  if (cleanRefs && cleanRefs.length > 0) {
    payload.references = cleanRefs;
  }

  try {
    await setDoc(doc(db, 'users', uid, 'conversations', safeConvId, 'messages', safeMsgId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, docPath);
  }
}

export async function deleteConversationRecord(
  uid: string,
  conversationId: string
): Promise<void> {
  const safeConvId = sanitizeId(conversationId);
  const docPath = `users/${uid}/conversations/${safeConvId}`;
  try {
    const msgsQuery = query(
      collection(db, 'users', uid, 'conversations', safeConvId, 'messages'),
      where('ownerId', '==', uid),
      limit(200)
    );
    const msgsSnap = await getDocs(msgsQuery);
    if (!msgsSnap.empty) {
      const batch = writeBatch(db);
      msgsSnap.docs.forEach((m) => batch.delete(m.ref));
      await batch.commit();
    }
    await deleteDoc(doc(db, 'users', uid, 'conversations', safeConvId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, docPath);
  }
}
