import { initializeApp, getApps, getApp } from 'firebase/app';
import { 
  getAuth, 
  signInAnonymously, 
  GoogleAuthProvider, 
  signInWithPopup, 
  signInWithRedirect,
  getRedirectResult,
  onAuthStateChanged,
  User 
} from 'firebase/auth';
import { 
  getFirestore, 
  collection, 
  doc, 
  setDoc, 
  deleteDoc, 
  onSnapshot, 
  query, 
  orderBy,
  limit,
  startAfter,
  getDocs,
  QueryDocumentSnapshot,
  QuerySnapshot,
  DocumentData
} from 'firebase/firestore';
import { 
  getStorage, 
  ref, 
  uploadBytes, 
  getDownloadURL 
} from 'firebase/storage';
import { DocumentEntity } from './types.ts';
import {
  getAllMetadata,
  commitMetadataPage,
  saveFullBlob,
  stripHeavyBlobFromDoc,
  deleteFromVaultDb,
  yieldToMainThread,
  SyncProgressState
} from './db/vaultDb.ts';

// Configured to match the user's Firebase project (webproject-58306)
const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || "AIzaSyCEtQx7ci2_0hmTlog8VbXZoBKkCnWz7D8",
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || "webproject-58306.firebaseapp.com",
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || "webproject-58306",
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || "webproject-58306.firebasestorage.app",
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || "638866510492",
  appId: import.meta.env.VITE_FIREBASE_APP_ID || "1:638866510492:web:2baa12937b598dcfb2d359"
};

const app = !getApps().length ? initializeApp(firebaseConfig) : getApp();
export const auth = getAuth(app);
export const db = getFirestore(app);
export const storage = getStorage(app);

export const FUNCTIONS_BASE_URL = 'https://us-central1-webproject-58306.cloudfunctions.net';

export interface UserQuotaInfo {
  quotaMaxDocs: number | null;
  activeTier: string | null;
}

export function subscribeToUserQuota(
  userId: string,
  onQuota: (info: UserQuotaInfo) => void
) {
  try {
    const userRef = doc(db, 'users', userId);
    return onSnapshot(
      userRef,
      (snap) => {
        if (!snap.exists()) {
          onQuota({ quotaMaxDocs: null, activeTier: null });
          return;
        }
        const data = snap.data();
        onQuota({
          quotaMaxDocs: typeof data?.quotaMaxDocs === 'number' ? data.quotaMaxDocs : null,
          activeTier: typeof data?.activeTier === 'string' ? data.activeTier : null
        });
      },
      () => onQuota({ quotaMaxDocs: null, activeTier: null })
    );
  } catch {
    return () => {};
  }
}

export async function getWalletBalanceCents(): Promise<number> {
  try {
    const user = await ensureAuthUser();
    if (!user) return 0;
    const token = await user.getIdToken();
    const res = await fetch(`${FUNCTIONS_BASE_URL}/getWalletStatus`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    if (!res.ok) return 0;
    const data = await res.json();
    return typeof data.balanceCents === 'number' ? data.balanceCents : 0;
  } catch {
    return 0;
  }
}

export async function ensureAuthUser(): Promise<User | null> {
  if (auth.currentUser) return auth.currentUser;
  try {
    const cred = await signInAnonymously(auth);
    return cred.user;
  } catch (e) {
    console.warn('Anonymous auth failed or offline mode:', e);
    return null;
  }
}

export async function handleAuthRedirectResult(): Promise<User | null> {
  try {
    const res = await getRedirectResult(auth);
    return res?.user || null;
  } catch (e: any) {
    console.warn('Auth redirect result notice:', e?.code || e?.message);
    return null;
  }
}

export async function loginWithGoogle(): Promise<User | null> {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  try {
    const res = await signInWithPopup(auth, provider);
    return res.user;
  } catch (e: any) {
    console.error('Google sign in error:', e);
    const code = e?.code || '';
    if (
      code === 'auth/internal-error' ||
      code === 'auth/popup-blocked' ||
      code === 'auth/cancelled-popup-request' ||
      code === 'auth/operation-not-supported-in-this-environment'
    ) {
      try {
        await signInWithRedirect(auth, provider);
        return null;
      } catch (redirectErr: any) {
        console.error('Google redirect fallback error:', redirectErr);
        alert(`Google Sign-In Notice [${redirectErr?.code || 'error'}]: ${redirectErr?.message || 'Unable to start Google Sign-In.'}`);
        return null;
      }
    }
    if (code === 'auth/unauthorized-domain') {
      alert("Firebase Domain Error: Please ensure 'docusnap.consultways.com' is saved in Firebase Console -> Authentication -> Settings -> Authorized Domains.");
    } else if (code === 'auth/operation-not-allowed') {
      alert("Firebase Setup Needed: Google Sign-in provider is disabled in Firebase! Go to Firebase Console -> Authentication -> Sign-in method -> Click Google -> Enable -> Choose Support Email -> Save.");
    } else if (code !== 'auth/popup-closed-by-user') {
      alert(`Google Sign-In Notice [${code || 'error'}]: ${e?.message || 'Authentication window closed or blocked.'}`);
    }
    return null;
  }
}

export async function logoutUser(): Promise<void> {
  try {
    await auth.signOut();
    await signInAnonymously(auth);
  } catch (e) {
    console.error('Sign out error:', e);
  }
}

export function subscribeToDocuments(
  userId: string,
  onUpdate: (docs: DocumentEntity[]) => void,
  onProgress?: (progress: SyncProgressState) => void
) {
  let cancelled = false;
  let backfillStarted = false;
  const docMap = new Map<string, DocumentEntity>();

  const emitSorted = () => {
    if (cancelled) return;
    const list = Array.from(docMap.values()).sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
    onUpdate(list);
  };

  // 1. Instant hydration from IndexedDB metadata cache (<50ms)
  getAllMetadata(userId).then((cached) => {
    if (cancelled || cached.length === 0) return;
    for (const d of cached) {
      docMap.set(d.id, d);
    }
    emitSorted();
    onProgress?.({ isSyncing: true, syncedCount: docMap.size });
  });

  // 2. Non-blocking cursor-paginated background indexer for large vaults (e.g. 19,206+ docs)
  const startBackgroundBackfill = async (initialCursor: QueryDocumentSnapshot<DocumentData>) => {
    if (backfillStarted || cancelled) return;
    backfillStarted = true;
    onProgress?.({ isSyncing: true, syncedCount: docMap.size });

    let cursor: QueryDocumentSnapshot<DocumentData> | null = initialCursor;
    const PAGE_SIZE = 250;

    try {
      while (cursor && !cancelled) {
        await yieldToMainThread(25);
        if (cancelled) break;

        const pageQuery = query(
          collection(db, 'users', userId, 'documents'),
          orderBy('timestamp', 'desc'),
          startAfter(cursor),
          limit(PAGE_SIZE)
        );
        const snap: QuerySnapshot<DocumentData> = await getDocs(pageQuery);
        if (cancelled || snap.empty) {
          cursor = null;
          break;
        }

        const rawPage: DocumentEntity[] = [];
        snap.forEach((d: QueryDocumentSnapshot<DocumentData>) => {
          rawPage.push(d.data() as DocumentEntity);
        });

        const lightPage = await commitMetadataPage(userId, rawPage);
        for (const m of lightPage) {
          docMap.set(m.id, m);
        }

        emitSorted();
        onProgress?.({ isSyncing: snap.docs.length === PAGE_SIZE, syncedCount: docMap.size });

        cursor = snap.docs.length === PAGE_SIZE ? snap.docs[snap.docs.length - 1] : null;
      }
    } catch (err) {
      console.warn('Background vault pagination notice:', err);
    } finally {
      if (!cancelled) {
        onProgress?.({ isSyncing: false, syncedCount: docMap.size });
      }
    }
  };

  // 3. Lightweight real-time listener on the newest 50 docs for instant first paint & live updates
  try {
    const liveQuery = query(
      collection(db, 'users', userId, 'documents'),
      orderBy('timestamp', 'desc'),
      limit(50)
    );
    const unsub = onSnapshot(
      liveQuery,
      async (snapshot) => {
        if (cancelled) return;
        const rawTop: DocumentEntity[] = [];
        snapshot.forEach((d) => {
          rawTop.push(d.data() as DocumentEntity);
        });

        const lightTop = await commitMetadataPage(userId, rawTop);
        for (const m of lightTop) {
          docMap.set(m.id, m);
        }
        emitSorted();

        if (!backfillStarted) {
          if (snapshot.docs.length === 50) {
            onProgress?.({ isSyncing: true, syncedCount: docMap.size });
            startBackgroundBackfill(snapshot.docs[snapshot.docs.length - 1]);
          } else {
            onProgress?.({ isSyncing: false, syncedCount: docMap.size });
          }
        }
      },
      (error) => {
        console.warn('Firestore live query error, falling back to basic collection:', error);
        try {
          const simpleQ = query(collection(db, 'users', userId, 'documents'), limit(50));
          return onSnapshot(simpleQ, async (s2) => {
            if (cancelled) return;
            const docs: DocumentEntity[] = [];
            s2.forEach((d) => docs.push(d.data() as DocumentEntity));
            const light = await commitMetadataPage(userId, docs);
            for (const m of light) docMap.set(m.id, m);
            emitSorted();
            onProgress?.({ isSyncing: false, syncedCount: docMap.size });
          });
        } catch {
          onProgress?.({ isSyncing: false, syncedCount: docMap.size });
        }
      }
    );

    return () => {
      cancelled = true;
      unsub();
    };
  } catch (e) {
    console.warn('Firestore subscription fallback:', e);
    onProgress?.({ isSyncing: false, syncedCount: docMap.size });
    return () => {
      cancelled = true;
    };
  }
}

export async function saveDocument(userId: string, document: DocumentEntity): Promise<void> {
  const { meta, heavyBlobUrl, heavyThumbUrl } = stripHeavyBlobFromDoc(document);
  if (heavyBlobUrl) {
    await saveFullBlob(document.id, heavyBlobUrl);
  }
  if (heavyThumbUrl) {
    await saveFullBlob(`thumb:${document.id}`, heavyThumbUrl);
  }
  await commitMetadataPage(userId, [meta]);
  try {
    const docRef = doc(db, 'users', userId, 'documents', document.id);
    const savePromise = setDoc(docRef, meta, { merge: true });
    // 4-second timeout to prevent network stalls
    const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error('Firestore timeout')), 4000));
    await Promise.race([savePromise, timeout]);
  } catch (e) {
    console.warn('Could not save document to Firestore directly (offline or cached):', e);
  }
}

export async function deleteDocument(userId: string, documentId: string): Promise<void> {
  await deleteFromVaultDb(documentId);
  try {
    const docRef = doc(db, 'users', userId, 'documents', documentId);
    await deleteDoc(docRef);
  } catch (e) {
    console.warn('Could not delete from Firestore:', e);
  }
}

export async function uploadImageAndThumbnail(
  userId: string,
  docId: string,
  fullBlob: Blob,
  thumbBlob: Blob
): Promise<{ fullUrl: string; thumbUrl: string }> {
  const tryUpload = async () => {
    const isPdf = fullBlob.type === 'application/pdf';
    const ext = isPdf ? 'pdf' : 'jpg';
    const fullRef = ref(storage, `users/${userId}/images/${docId}.${ext}`);
    const thumbRef = ref(storage, `users/${userId}/thumbs/${docId}.webp`);

    await uploadBytes(fullRef, fullBlob);
    await uploadBytes(thumbRef, thumbBlob);

    const fullUrl = await getDownloadURL(fullRef);
    const thumbUrl = await getDownloadURL(thumbRef);

    return { fullUrl, thumbUrl };
  };

  // 5-second race timeout: prevents hanging when custom domain CORS or storage rules take time
  const timeoutPromise = new Promise<{ fullUrl: string; thumbUrl: string }>((_, reject) => {
    setTimeout(() => reject(new Error('Storage upload timeout')), 5000);
  });

  try {
    return await Promise.race([tryUpload(), timeoutPromise]);
  } catch (e) {
    console.warn('Storage upload timeout or CORS fallback to client-side persistent storage:', e);
    const dataUrl = await blobToDataUrl(fullBlob);
    const thumbUrl = await blobToDataUrl(thumbBlob);
    return { fullUrl: dataUrl, thumbUrl: thumbUrl };
  }
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve) => {
    if (blob.size > 5 * 1024 * 1024) {
      resolve(URL.createObjectURL(blob));
      return;
    }
    const reader = new FileReader();
    reader.onloadend = () => resolve((reader.result as string) || URL.createObjectURL(blob));
    reader.onerror = () => resolve(URL.createObjectURL(blob));
    reader.readAsDataURL(blob);
  });
}

/**
 * On-demand media fetch: Tells the mobile phone to upload the full-resolution photo for docId.
 */
export function requestMediaFromPhone(
  userId: string,
  docId: string,
  onResolved: (url: string | null, error?: string) => void
): () => void {
  try {
    const reqRef = doc(db, 'users', userId, 'media_requests', docId);
    setDoc(reqRef, {
      docId,
      status: 'PENDING',
      error: null,
      requestedAt: Date.now()
    });

    const unsubscribe = onSnapshot(reqRef, (snapshot) => {
      if (!snapshot.exists()) return;
      const data = snapshot.data();
      if (data?.status === 'COMPLETED' && data.cloud_storage_url) {
        onResolved(data.cloud_storage_url);
      } else if (data?.status === 'FAILED') {
        onResolved(null, data.error || 'Failed to retrieve image from phone.');
      }
    });

    return unsubscribe;
  } catch (err: any) {
    onResolved(null, err?.message || 'Request failed');
    return () => {};
  }
}

