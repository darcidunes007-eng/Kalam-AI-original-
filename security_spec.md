# KALAM AI Security Specification & Payload-First Rules Design

## 1. Data Invariants
1. **User Profile Isolation (`users/{userId}`)**: Only the authenticated, email-verified user whose `request.auth.uid == userId` may read, create, or update their profile. `email` PII is never exposed to other users.
2. **Conversation Ownership (`users/{userId}/conversations/{conversationId}`)**: Every conversation belongs strictly to `userId` (`ownerId == request.auth.uid == userId`), and `userId` must have an existing parent profile document.
3. **Transcript Message Integrity (`users/{userId}/conversations/{conversationId}/messages/{messageId}`)**: A message cannot exist without an existing parent conversation owned by `request.auth.uid`. `ownerId` and `conversationId` are immutable after creation.
4. **Volumetric & Schema Strictness**: Every document write validates exact allowed keys (`hasAll` + `hasOnly`), string `.size()` bounds, ID regex (`^[a-zA-Z0-9_\-]+$`), enum values, and server timestamps (`request.time`).

## 2. Adversarial "Dirty Dozen" Payloads (Must All Be Rejected)
1. **Unauthenticated read/write** on `users/{uid}` (`auth == null`) -> `PERMISSION_DENIED`.
2. **Unverified email write** (`auth.token.email_verified == false`) -> `PERMISSION_DENIED`.
3. **Cross-user conversation read** (`auth.uid == 'userB'` reading `users/userA/conversations/c1`) -> `PERMISSION_DENIED`.
4. **Cross-user conversation list** (`auth.uid == 'userB'` listing `users/userA/conversations`) -> `PERMISSION_DENIED`.
5. **Identity spoofing on create** (`ownerId: 'userA'` while `auth.uid == 'userB'` inside `users/userB/conversations/c1`) -> `PERMISSION_DENIED`.
6. **Shadow / Ghost field injection** (adding `isAdmin: true` or `extraField: 'x'` to `UserProfile` or `Conversation`) -> `PERMISSION_DENIED`.
7. **Orphaned message creation** (creating a message under a non-existent `conversationId`) -> `PERMISSION_DENIED`.
8. **Immutable field tampering** (changing `createdAt` or `ownerId` or `uid` on `update`) -> `PERMISSION_DENIED`.
9. **Client-forged timestamp** (`createdAt: new Date(0)` instead of `serverTimestamp()`) -> `PERMISSION_DENIED`.
10. **ID Poisoning** (document ID containing `/`, `.`, or >128 characters) -> `PERMISSION_DENIED`.
11. **Oversized string Denial-of-Wallet** (`text` > 8000 chars or `title` > 160 chars) -> `PERMISSION_DENIED`.
12. **Invalid enum / type poisoning** (`role: 'admin'` or `preferredVoice: 'RandomVoice'` or `speechSpeed: 99`) -> `PERMISSION_DENIED`.
