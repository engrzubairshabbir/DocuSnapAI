import { DocumentEntity } from '../types.ts';

const DB_NAME = 'docusnap_vault_db';
const DB_VERSION = 1;
const STORE_METADATA = 'metadata';
const STORE_BLOBS = 'blobs';

export interface SyncProgressState {
  isSyncing: boolean;
  syncedCount: number;
}

function openVaultDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_METADATA)) {
        const metaStore = db.createObjectStore(STORE_METADATA, { keyPath: 'id' });
        metaStore.createIndex('timestamp', 'timestamp', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_BLOBS)) {
        db.createObjectStore(STORE_BLOBS, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export function yieldToMainThread(delayMs = 16): Promise<void> {
  return new Promise((resolve) => {
    if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
      (window as unknown as { requestIdleCallback: (cb: () => void, opts?: { timeout: number }) => void })
        .requestIdleCallback(() => setTimeout(resolve, delayMs), { timeout: 60 });
    } else {
      setTimeout(resolve, delayMs);
    }
  });
}

/**
 * Strips heavy base64 data URLs (>2KB) from BOTH cloud_storage_url and thumbnail_url
 * so 20,000+ documents stay ~30MB in RAM instead of 2.7GB.
 */
export function stripHeavyBlobFromDoc(doc: DocumentEntity): {
  meta: DocumentEntity;
  heavyBlobUrl: string | null;
  heavyThumbUrl: string | null;
} {
  const isHeavyFull =
    typeof doc.cloud_storage_url === 'string' &&
    doc.cloud_storage_url.startsWith('data:') &&
    doc.cloud_storage_url.length > 2048;

  const isHeavyThumb =
    typeof doc.thumbnail_url === 'string' &&
    doc.thumbnail_url.startsWith('data:') &&
    doc.thumbnail_url.length > 2048;

  if (!isHeavyFull && !isHeavyThumb) {
    return { meta: doc, heavyBlobUrl: null, heavyThumbUrl: null };
  }

  return {
    meta: {
      ...doc,
      cloud_storage_url: isHeavyFull ? '' : doc.cloud_storage_url,
      thumbnail_url: isHeavyThumb ? '' : doc.thumbnail_url,
      has_local_blob: isHeavyFull ? true : doc.has_local_blob,
      has_local_thumb: isHeavyThumb ? true : doc.has_local_thumb
    },
    heavyBlobUrl: isHeavyFull ? doc.cloud_storage_url : null,
    heavyThumbUrl: isHeavyThumb ? (doc.thumbnail_url || null) : null
  };
}

export async function saveFullBlob(id: string, dataUrlOrBlob: string | Blob): Promise<void> {
  try {
    const db = await openVaultDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_BLOBS, 'readwrite');
      tx.objectStore(STORE_BLOBS).put({ id, data: dataUrlOrBlob, updatedAt: Date.now() });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch (e) {
    console.warn('IndexedDB saveFullBlob skipped:', e);
  }
}

export async function getFullBlob(id: string): Promise<string | null> {
  try {
    const db = await openVaultDb();
    const record = await new Promise<{ id: string; data: string | Blob } | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE_BLOBS, 'readonly');
      const req = tx.objectStore(STORE_BLOBS).get(id);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    db.close();
    if (!record?.data) return null;
    if (typeof record.data === 'string') return record.data;
    return URL.createObjectURL(record.data);
  } catch {
    return null;
  }
}

export async function getThumbBlob(id: string): Promise<string | null> {
  return getFullBlob(`thumb:${id}`);
}

export async function getAllMetadata(userId?: string): Promise<DocumentEntity[]> {
  try {
    const db = await openVaultDb();
    const items = await new Promise<Array<DocumentEntity & { _userId?: string }>>((resolve, reject) => {
      const tx = db.transaction(STORE_METADATA, 'readonly');
      const req = tx.objectStore(STORE_METADATA).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
    db.close();
    const filtered = userId ? items.filter((d) => !d._userId || d._userId === userId) : items;
    return filtered.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
  } catch {
    return [];
  }
}

/**
 * Commits a page of documents in ONE single IndexedDB transaction and returns lightweight metadata.
 */
export async function commitMetadataPage(
  userId: string,
  incomingDocs: DocumentEntity[]
): Promise<DocumentEntity[]> {
  if (incomingDocs.length === 0) return [];
  const lightweight: DocumentEntity[] = [];
  const blobEntries: Array<{ id: string; data: string }> = [];

  for (const rawDoc of incomingDocs) {
    const { meta, heavyBlobUrl, heavyThumbUrl } = stripHeavyBlobFromDoc(rawDoc);
    lightweight.push(meta);
    if (heavyBlobUrl) {
      blobEntries.push({ id: rawDoc.id, data: heavyBlobUrl });
    }
    if (heavyThumbUrl) {
      blobEntries.push({ id: `thumb:${rawDoc.id}`, data: heavyThumbUrl });
    }
  }

  try {
    const db = await openVaultDb();
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction([STORE_METADATA, STORE_BLOBS], 'readwrite');
        const metaStore = tx.objectStore(STORE_METADATA);
        const blobStore = tx.objectStore(STORE_BLOBS);
        for (const m of lightweight) {
          metaStore.put({ ...m, _userId: userId });
        }
        for (const b of blobEntries) {
          blobStore.put({ id: b.id, data: b.data, updatedAt: Date.now() });
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
    db.close();
  } catch {
    // Ignore IndexedDB quota/unavailable errors
  }

  return lightweight;
}

export async function deleteFromVaultDb(docId: string): Promise<void> {
  try {
    const db = await openVaultDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction([STORE_METADATA, STORE_BLOBS], 'readwrite');
      tx.objectStore(STORE_METADATA).delete(docId);
      tx.objectStore(STORE_BLOBS).delete(docId);
      tx.objectStore(STORE_BLOBS).delete(`thumb:${docId}`);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
    db.close();
  } catch {
    // Ignore
  }
}
