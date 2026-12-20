import { initializeApp, getApps } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  onIdTokenChanged,
  type User,
} from 'firebase/auth';
import {
  getFirestore,
  doc,
  getDoc,
  getDocFromServer,
  setDoc,
  getDocs,
  deleteDoc,
  collection,
  query,
  where,
  limit,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

interface WatchlistSectionPayload {
  id: string;
  name: string;
  position: number;
  tickers: string[];
}

interface CloudWatchlistDoc {
  userId: string;
  listId: string;
  name: string;
  isFavorite: boolean;
  isFlagged: boolean;
  flagColor?: string;
  position: number;
  symbolCount: number;
  symbols: string[];
  sections: WatchlistSectionPayload[];
  contentHash: string;
  createdAt: string;
  updatedAt: string;
}

interface LocalWatchlistItem {
  id: string;
  name: string;
  isFavorite?: boolean;
  isFlagged?: boolean;
  flagColor?: string | null;
  position?: number;
  symbolCount?: number;
  symbols?: string[];
  sections?: Array<{
    id?: string;
    name?: string;
    position?: number;
    tickers?: string[];
    stocks?: string[];
  }>;
}

const app = getApps().length > 0 ? getApps()[0] : initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);

const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

function escapeHtml(raw: unknown): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function notifyUser(message: string, type: 'success' | 'info' | 'warning' | 'error' = 'info'): void {
  const win = window as any;
  if (typeof win.showToast === 'function') {
    win.showToast(message, type);
    return;
  }
  console[type === 'error' ? 'error' : 'info'](`[Auth] ${message}`);
}

function sanitizeDocId(raw: string): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[^A-Za-z0-9_-]/g, '_');
  return cleaned.slice(0, 128);
}

function cleanTicker(raw: unknown): string {
  return String(raw || '')
    .toUpperCase()
    .replace(/^NSE:/, '')
    .replace(/^BSE:/, '')
    .replace(/\.NS$/, '')
    .replace(/\.BO$/, '')
    .trim()
    .slice(0, 32);
}

function truncateStr(val: string, maxLen: number): string {
  return String(val || '').slice(0, maxLen);
}

function computeWatchlistHash(docData: {
  name: string;
  isFavorite: boolean;
  isFlagged: boolean;
  flagColor?: string;
  position: number;
  sections: WatchlistSectionPayload[];
  symbols: string[];
}): string {
  const raw = JSON.stringify({
    n: docData.name,
    f: docData.isFavorite,
    fl: docData.isFlagged,
    fc: docData.flagColor || '',
    p: docData.position,
    s: docData.sections.map((sec) => [sec.name, sec.position, sec.tickers]),
    sym: docData.symbols,
  });
  let hash = 2166136261;
  for (let i = 0; i < raw.length; i++) {
    hash ^= raw.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `v2_${(hash >>> 0).toString(16)}_${raw.length}`;
}

function normalizeLocalWatchlist(
  uid: string,
  wl: LocalWatchlistItem,
  fallbackIndex: number,
  existingCreatedAt?: string
): CloudWatchlistDoc | null {
  const listId = sanitizeDocId(wl.id || `wl_${fallbackIndex}`);
  const name = truncateStr(String(wl.name || '').trim() || 'Watchlist', 128);
  if (!listId || !name) return null;

  const seenTickers = new Set<string>();
  const sections: WatchlistSectionPayload[] = [];
  const rawSections = Array.isArray(wl.sections) ? wl.sections.slice(0, 50) : [];

  for (let sIdx = 0; sIdx < rawSections.length; sIdx++) {
    const sec = rawSections[sIdx];
    const secId = sanitizeDocId(sec?.id || `sec_${listId}_${sIdx}`) || `sec_${sIdx}`;
    const secName = truncateStr(String(sec?.name || 'General').trim() || 'General', 80);
    const rawList = Array.isArray(sec?.tickers)
      ? sec.tickers
      : (Array.isArray(sec?.stocks) ? sec.stocks : []);
    const tickers: string[] = [];
    for (const t of rawList) {
      if (seenTickers.size >= 250) break;
      const cleaned = cleanTicker(t);
      if (cleaned && !seenTickers.has(cleaned)) {
        seenTickers.add(cleaned);
        tickers.push(cleaned);
      }
    }
    sections.push({
      id: secId,
      name: secName,
      position: typeof sec?.position === 'number' && Number.isFinite(sec.position) ? Math.max(0, Math.floor(sec.position)) : sIdx,
      tickers,
    });
  }

  // Fallback if backend returned flat symbols without sections
  if (sections.length === 0 && Array.isArray(wl.symbols)) {
    const tickers: string[] = [];
    for (const t of wl.symbols) {
      if (seenTickers.size >= 250) break;
      const cleaned = cleanTicker(t);
      if (cleaned && !seenTickers.has(cleaned)) {
        seenTickers.add(cleaned);
        tickers.push(cleaned);
      }
    }
    sections.push({
      id: sanitizeDocId(`sec_${listId}_0`) || 'sec_0',
      name: 'General',
      position: 0,
      tickers,
    });
  }

  const symbols = Array.from(seenTickers).slice(0, 250);
  const position =
    typeof wl.position === 'number' && Number.isFinite(wl.position)
      ? Math.max(0, Math.min(10000, Math.floor(wl.position)))
      : fallbackIndex;
  const flagColor =
    typeof wl.flagColor === 'string' && wl.flagColor.trim()
      ? truncateStr(wl.flagColor.trim(), 32)
      : undefined;
  const now = new Date().toISOString();

  const contentHash = truncateStr(
    computeWatchlistHash({
      name,
      isFavorite: !!wl.isFavorite,
      isFlagged: !!wl.isFlagged,
      flagColor,
      position,
      sections,
      symbols,
    }),
    64
  );

  const payload: CloudWatchlistDoc = {
    userId: uid,
    listId,
    name,
    isFavorite: !!wl.isFavorite,
    isFlagged: !!wl.isFlagged,
    position,
    symbolCount: symbols.length,
    symbols,
    sections,
    contentHash,
    createdAt: existingCreatedAt && existingCreatedAt.length <= 64 ? existingCreatedAt : now,
    updatedAt: now,
  };
  if (flagColor) payload.flagColor = flagColor;
  return payload;
}

let currentUser: User | null = null;
let cloudWatchlistsMap = new Map<string, CloudWatchlistDoc>();
let cloudWatchlistCount = 0; // total stocks across all synced lists
let cloudListCount = 0; // total number of synced watchlists
let cloudUniqueCount = 0; // unique symbols across all synced lists
let isSyncing = false;
let popoverOpen = false;
let authBusy = false;
let syncDebounceTimer: ReturnType<typeof setTimeout> | null = null;

function recomputeCloudCounts(): void {
  const unique = new Set<string>();
  let totalStocks = 0;
  cloudWatchlistsMap.forEach((wl) => {
    const syms = Array.isArray(wl.symbols) ? wl.symbols : [];
    totalStocks += syms.length;
    syms.forEach((s) => unique.add(s));
  });
  cloudListCount = cloudWatchlistsMap.size;
  cloudWatchlistCount = totalStocks;
  cloudUniqueCount = unique.size;
}

async function syncUserProfile(user: User): Promise<void> {
  const uid = user.uid;
  if (!uid || !/^[a-zA-Z0-9_-]{1,128}$/.test(uid)) return;
  const email = truncateStr(user.email || `${uid}@users.local`, 256);
  const displayName = truncateStr(user.displayName || email.split('@')[0] || 'Trader', 128);
  const photoURL = truncateStr(user.photoURL || '', 512);
  const path = `users/${uid}`;
  const ref = doc(db, 'users', uid);

  let snap;
  try {
    snap = await getDoc(ref);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }

  const now = new Date().toISOString();
  if (!snap.exists()) {
    const payload: Record<string, string> = {
      userId: uid,
      email,
      displayName,
      createdAt: now,
      updatedAt: now,
    };
    if (photoURL) payload.photoURL = photoURL;
    try {
      await setDoc(ref, payload);
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
    }
    return;
  }

  const existing = snap.data() || {};
  const existingEmail = typeof existing.email === 'string' && existing.email ? existing.email : email;
  const needsUpdate =
    existing.displayName !== displayName || (photoURL && existing.photoURL !== photoURL);
  if (!needsUpdate) return;

  const updatePayload: Record<string, string> = {
    userId: uid,
    email: existingEmail,
    displayName,
    createdAt: typeof existing.createdAt === 'string' && existing.createdAt ? existing.createdAt : now,
    updatedAt: now,
  };
  if (photoURL) updatePayload.photoURL = photoURL;
  else if (typeof existing.photoURL === 'string' && existing.photoURL) {
    updatePayload.photoURL = truncateStr(existing.photoURL, 512);
  }

  try {
    await setDoc(ref, updatePayload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

async function fetchLocalWatchlists(): Promise<LocalWatchlistItem[]> {
  try {
    const res = await fetch('/api/v1/watchlist/lists?fresh=1', {
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return [];
    const json = await res.json();
    if (json && json.success && Array.isArray(json.data)) {
      return json.data;
    }
  } catch (err) {
    console.warn('[Firebase Sync] Could not read local watchlists:', err);
  }
  return [];
}

async function fetchCloudWatchlists(uid: string): Promise<Map<string, CloudWatchlistDoc>> {
  const path = `users/${uid}/watchlists`;
  try {
    const q = query(
      collection(db, 'users', uid, 'watchlists'),
      where('userId', '==', uid),
      limit(100)
    );
    const snap = await getDocs(q);
    const map = new Map<string, CloudWatchlistDoc>();
    snap.forEach((d) => {
      const data = d.data() as CloudWatchlistDoc;
      if (data && typeof data.name === 'string' && data.listId) {
        map.set(data.listId, data);
      }
    });
    cloudWatchlistsMap = map;
    recomputeCloudCounts();
    return map;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

async function upsertCloudWatchlistCollection(
  uid: string,
  payload: CloudWatchlistDoc,
  isUpdate: boolean
): Promise<void> {
  const path = `users/${uid}/watchlists/${payload.listId}`;
  try {
    await setDoc(doc(db, 'users', uid, 'watchlists', payload.listId), payload);
  } catch (error) {
    handleFirestoreError(error, isUpdate ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

async function deleteCloudWatchlistCollection(uid: string, rawListId: string): Promise<void> {
  const listId = sanitizeDocId(rawListId);
  if (!listId) return;
  const path = `users/${uid}/watchlists/${listId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'watchlists', listId));
    cloudWatchlistsMap.delete(listId);
    recomputeCloudCounts();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

async function syncWatchlistToCloud(silent = false): Promise<void> {
  if (!currentUser || isSyncing) return;
  isSyncing = true;
  renderAuthUI();

  try {
    const uid = currentUser.uid;
    const [localLists, cloudMap] = await Promise.all([
      fetchLocalWatchlists(),
      fetchCloudWatchlists(uid),
    ]);

    const localById = new Map<string, LocalWatchlistItem>();
    const localByName = new Map<string, LocalWatchlistItem>();
    for (const l of localLists) {
      const sid = sanitizeDocId(l.id);
      if (sid) localById.set(sid, l);
      const nKey = String(l.name || '').trim().toLowerCase();
      if (nKey) localByName.set(nKey, l);
    }

    // 1. Restore any cloud watchlists missing locally (or hydrate empty local placeholder)
    const cloudToRestore: CloudWatchlistDoc[] = [];
    cloudMap.forEach((cloudWl) => {
      const localMatch =
        localById.get(cloudWl.listId) ||
        localByName.get(String(cloudWl.name || '').trim().toLowerCase());
      if (!localMatch) {
        cloudToRestore.push(cloudWl);
      } else {
        const localCount = Number(localMatch.symbolCount ?? (localMatch.symbols || []).length) || 0;
        if (localCount === 0 && (cloudWl.symbols || []).length > 0) {
          cloudToRestore.push(cloudWl);
        }
      }
    });

    let restoredCount = 0;
    if (cloudToRestore.length > 0) {
      try {
        const res = await fetch('/api/v1/watchlist/cloud-import', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ watchlists: cloudToRestore }),
        });
        if (res.ok) {
          const json = await res.json();
          restoredCount = (Number(json?.importedCount) || 0) + (Number(json?.updatedCount) || 0);
        }
      } catch (err) {
        console.warn('[Firebase Sync] Cloud restore skipped:', err);
      }
    }

    // 2. Push all local watchlists whose content is new or changed in Firestore
    const freshLocalLists = restoredCount > 0 ? await fetchLocalWatchlists() : localLists;
    let pushedLists = 0;
    const writeTasks: Array<() => Promise<void>> = [];

    for (let i = 0; i < freshLocalLists.length; i++) {
      const localWl = freshLocalLists[i];
      const existingCloud = cloudMap.get(sanitizeDocId(localWl.id));
      const normalized = normalizeLocalWatchlist(uid, localWl, i, existingCloud?.createdAt);
      if (!normalized) continue;

      const isUnchanged =
        existingCloud &&
        existingCloud.contentHash === normalized.contentHash &&
        existingCloud.name === normalized.name;

      if (!isUnchanged) {
        const isUpdate = Boolean(existingCloud);
        writeTasks.push(async () => {
          await upsertCloudWatchlistCollection(uid, normalized, isUpdate);
          cloudMap.set(normalized.listId, normalized);
          pushedLists++;
        });
      }
    }

    // Execute in bounded parallel batches for fast, reliable sync
    const BATCH_SIZE = 6;
    for (let i = 0; i < writeTasks.length; i += BATCH_SIZE) {
      await Promise.all(writeTasks.slice(i, i + BATCH_SIZE).map((fn) => fn()));
    }

    cloudWatchlistsMap = cloudMap;
    recomputeCloudCounts();

    // Refresh app watchlist UI if new watchlists were restored from cloud
    if (restoredCount > 0) {
      const win = window as any;
      if (typeof win.fetchWatchlistsList === 'function') {
        try {
          await win.fetchWatchlistsList();
        } catch (_) {}
      }
      window.dispatchEvent(
        new CustomEvent('watchlist-updated', { detail: { fromCloudRestore: true, restoredCount } })
      );
    }

    if (!silent) {
      const summary = `${cloudListCount} watchlist${cloudListCount === 1 ? '' : 's'} (${cloudWatchlistCount} stocks, ${cloudUniqueCount} unique)`;
      if (pushedLists > 0 && restoredCount > 0) {
        notifyUser(`Synced ${pushedLists} updated and restored ${restoredCount} from cloud — ${summary}.`, 'success');
      } else if (pushedLists > 0) {
        notifyUser(`Synced all ${summary} to your cloud profile.`, 'success');
      } else if (restoredCount > 0) {
        notifyUser(`Restored ${restoredCount} watchlist${restoredCount === 1 ? '' : 's'} from cloud — ${summary}.`, 'success');
      } else {
        notifyUser(`All ${summary} are up to date in the cloud.`, 'success');
      }
    }
  } catch (err) {
    console.warn('[Firebase Sync] Watchlist sync failed:', err);
    if (!silent) {
      notifyUser('Could not sync watchlists to cloud right now.', 'warning');
    }
  } finally {
    isSyncing = false;
    renderAuthUI();
  }
}

function scheduleAutoSync(delayMs = 1500): void {
  if (!currentUser) return;
  if (syncDebounceTimer) clearTimeout(syncDebounceTimer);
  syncDebounceTimer = setTimeout(() => {
    syncDebounceTimer = null;
    syncWatchlistToCloud(true);
  }, delayMs);
}

async function signInWithGoogle(): Promise<void> {
  if (authBusy) return;
  authBusy = true;
  renderAuthUI();
  try {
    const result = await signInWithPopup(auth, googleProvider);
    if (result?.user) {
      const name = result.user.displayName || result.user.email || 'Trader';
      notifyUser(`Signed in as ${name}`, 'success');
    }
  } catch (error: any) {
    const code = error?.code || '';
    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
      // User dismissed popup; stay quiet
    } else if (code === 'auth/unauthorized-domain') {
      notifyUser(
        `Domain "${window.location.hostname}" must be added in Firebase Console → Authentication → Settings → Authorized domains.`,
        'error'
      );
    } else if (code === 'auth/popup-blocked') {
      notifyUser('Sign-in popup was blocked by your browser. Please allow popups for this site.', 'warning');
    } else {
      notifyUser(`Sign-in failed: ${error?.message || code || 'Unknown error'}`, 'error');
    }
  } finally {
    authBusy = false;
    renderAuthUI();
  }
}

async function signOutFirebase(): Promise<void> {
  popoverOpen = false;
  if (syncDebounceTimer) {
    clearTimeout(syncDebounceTimer);
    syncDebounceTimer = null;
  }
  try {
    await signOut(auth);
    cloudWatchlistsMap = new Map();
    recomputeCloudCounts();
    notifyUser('Signed out.', 'info');
  } catch (error: any) {
    notifyUser(`Sign-out failed: ${error?.message || 'Unknown error'}`, 'error');
  }
}

function injectAuthStyles(): void {
  if (document.getElementById('ms-firebase-auth-styles')) return;
  const style = document.createElement('style');
  style.id = 'ms-firebase-auth-styles';
  style.textContent = `
    .ms-auth-container {
      position: relative;
      display: inline-flex;
      align-items: center;
      flex-shrink: 0;
    }
    .ms-auth-signin-btn {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      height: 30px;
      padding: 0 11px;
      border-radius: 7px;
      border: 1px solid rgba(255, 255, 255, 0.14);
      background: rgba(255, 255, 255, 0.05);
      color: var(--text-institutional-primary, #f1f5f9);
      font-family: inherit;
      font-size: 0.74rem;
      font-weight: 600;
      letter-spacing: 0.01em;
      cursor: pointer;
      white-space: nowrap;
      transition: background 140ms ease, border-color 140ms ease, transform 120ms ease;
    }
    .ms-auth-landing .ms-auth-signin-btn {
      height: 36px;
      padding: 0 14px;
      font-size: 0.8rem;
      border-radius: 8px;
    }
    .ms-auth-signin-btn:hover:not(:disabled) {
      background: rgba(255, 255, 255, 0.11);
      border-color: rgba(255, 255, 255, 0.28);
    }
    .ms-auth-signin-btn:disabled {
      opacity: 0.6;
      cursor: wait;
    }
    .ms-auth-user-btn {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      height: 30px;
      padding: 2px 9px 2px 4px;
      border-radius: 999px;
      border: 1px solid rgba(255, 255, 255, 0.14);
      background: rgba(255, 255, 255, 0.05);
      color: var(--text-institutional-primary, #f1f5f9);
      font-family: inherit;
      font-size: 0.73rem;
      font-weight: 600;
      cursor: pointer;
      white-space: nowrap;
      transition: background 140ms ease, border-color 140ms ease;
    }
    .ms-auth-landing .ms-auth-user-btn {
      height: 36px;
      padding: 3px 12px 3px 5px;
      font-size: 0.78rem;
    }
    .ms-auth-user-btn:hover {
      background: rgba(255, 255, 255, 0.1);
      border-color: rgba(255, 255, 255, 0.26);
    }
    .ms-auth-avatar {
      width: 22px;
      height: 22px;
      border-radius: 50%;
      object-fit: cover;
      border: 1px solid rgba(255, 255, 255, 0.2);
      flex-shrink: 0;
    }
    .ms-auth-avatar-fallback {
      width: 22px;
      height: 22px;
      border-radius: 50%;
      background: linear-gradient(135deg, #f59e0b, #ea580c);
      color: #0b0f16;
      font-size: 0.68rem;
      font-weight: 800;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
    .ms-auth-name {
      max-width: 110px;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .ms-auth-popover {
      position: absolute;
      top: calc(100% + 8px);
      right: 0;
      width: 276px;
      background: var(--surface-card, #111622);
      border: 1px solid rgba(255, 255, 255, 0.14);
      border-radius: 10px;
      box-shadow: 0 18px 42px rgba(0, 0, 0, 0.65);
      padding: 12px;
      z-index: 10050;
      color: var(--text-institutional-primary, #f1f5f9);
    }
    .ms-auth-pop-hdr {
      display: flex;
      align-items: center;
      gap: 10px;
      padding-bottom: 10px;
      border-bottom: 1px solid rgba(255, 255, 255, 0.08);
      margin-bottom: 10px;
    }
    .ms-auth-pop-name {
      font-size: 0.8rem;
      font-weight: 700;
      color: #f8fafc;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .ms-auth-pop-email {
      font-size: 0.69rem;
      color: #94a3b8;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .ms-auth-pop-meta {
      font-size: 0.7rem;
      color: #94a3b8;
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-bottom: 8px;
      gap: 8px;
    }
    .ms-auth-pop-lists {
      max-height: 136px;
      overflow-y: auto;
      display: flex;
      flex-direction: column;
      gap: 4px;
      margin-bottom: 10px;
      padding: 6px 8px;
      border-radius: 7px;
      background: rgba(255, 255, 255, 0.03);
      border: 1px solid rgba(255, 255, 255, 0.07);
    }
    .ms-auth-pop-list-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      font-size: 0.69rem;
      color: #cbd5e1;
      line-height: 1.35;
    }
    .ms-auth-pop-list-name {
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .ms-auth-pop-list-cnt {
      color: #94a3b8;
      font-variant-numeric: tabular-nums;
      flex-shrink: 0;
      font-weight: 600;
    }
    .ms-auth-pop-actions {
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .ms-auth-pop-btn {
      width: 100%;
      padding: 7px 10px;
      border-radius: 7px;
      border: 1px solid rgba(255, 255, 255, 0.12);
      background: rgba(255, 255, 255, 0.04);
      color: #e2e8f0;
      font-size: 0.74rem;
      font-weight: 600;
      text-align: left;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: space-between;
      transition: background 120ms ease, border-color 120ms ease;
    }
    .ms-auth-pop-btn:hover:not(:disabled) {
      background: rgba(255, 255, 255, 0.09);
      border-color: rgba(255, 255, 255, 0.22);
    }
    .ms-auth-pop-btn:disabled {
      opacity: 0.6;
      cursor: wait;
    }
    .ms-auth-pop-btn.danger {
      color: #fca5a5;
      border-color: rgba(239, 68, 68, 0.25);
    }
    .ms-auth-pop-btn.danger:hover {
      background: rgba(239, 68, 68, 0.12);
      border-color: rgba(239, 68, 68, 0.45);
    }
    @media (max-width: 720px) {
      .ms-auth-name { display: none; }
    }
  `;
  document.head.appendChild(style);
}

const GOOGLE_G_SVG = `<svg width="14" height="14" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>`;

function renderSyncedListsPreview(): string {
  if (cloudWatchlistsMap.size === 0) return '';
  const sorted = Array.from(cloudWatchlistsMap.values()).sort(
    (a, b) => (a.position ?? 0) - (b.position ?? 0) || a.name.localeCompare(b.name)
  );
  const rows = sorted
    .map(
      (wl) => `
      <div class="ms-auth-pop-list-row">
        <span class="ms-auth-pop-list-name">${wl.isFavorite ? '★ ' : ''}${escapeHtml(wl.name)}</span>
        <span class="ms-auth-pop-list-cnt">${wl.symbolCount ?? (wl.symbols || []).length}</span>
      </div>`
    )
    .join('');
  return `<div class="ms-auth-pop-lists" aria-label="Synced cloud watchlists">${rows}</div>`;
}

function renderAuthUI(): void {
  const containers = document.querySelectorAll('#firebase-auth-container, [data-firebase-auth-slot]');
  if (!containers.length) return;

  containers.forEach((el) => {
    const container = el as HTMLElement;
    container.style.display = 'inline-flex';
    container.classList.add('ms-auth-container');

    if (!currentUser) {
      container.innerHTML = `
        <button type="button" class="ms-auth-signin-btn" data-ms-auth-action="signin" ${authBusy ? 'disabled' : ''} title="Sign in with Google">
          ${GOOGLE_G_SVG}
          <span>${authBusy ? 'Signing in…' : 'Sign In'}</span>
        </button>
      `;
    } else {
      const displayName = currentUser.displayName || currentUser.email?.split('@')[0] || 'Account';
      const firstName = displayName.split(/\s+/)[0];
      const initial = firstName.charAt(0).toUpperCase() || 'U';
      const avatarHtml = currentUser.photoURL
        ? `<img class="ms-auth-avatar" src="${escapeHtml(currentUser.photoURL)}" alt="" referrerpolicy="no-referrer" />`
        : `<span class="ms-auth-avatar-fallback">${escapeHtml(initial)}</span>`;

      const statusLabel = isSyncing
        ? 'Syncing…'
        : cloudListCount > 0
          ? `${cloudListCount} list${cloudListCount === 1 ? '' : 's'} · ${cloudWatchlistCount} stocks`
          : 'Not synced yet';

      container.innerHTML = `
        <button type="button" class="ms-auth-user-btn" data-ms-auth-action="toggle-menu" aria-haspopup="true" aria-expanded="${popoverOpen ? 'true' : 'false'}" title="${escapeHtml(currentUser.email || displayName)}">
          ${avatarHtml}
          <span class="ms-auth-name">${escapeHtml(firstName)}</span>
        </button>
        ${
          popoverOpen
            ? `<div class="ms-auth-popover" role="dialog" aria-label="Account menu">
                <div class="ms-auth-pop-hdr">
                  ${avatarHtml}
                  <div style="min-width:0; flex:1;">
                    <div class="ms-auth-pop-name">${escapeHtml(displayName)}</div>
                    <div class="ms-auth-pop-email">${escapeHtml(currentUser.email || '')}</div>
                  </div>
                </div>
                <div class="ms-auth-pop-meta">
                  <span>Cloud Watchlists</span>
                  <strong style="color:#34d399;">${escapeHtml(statusLabel)}</strong>
                </div>
                ${renderSyncedListsPreview()}
                <div class="ms-auth-pop-actions">
                  <button type="button" class="ms-auth-pop-btn" data-ms-auth-action="sync-wl" ${isSyncing ? 'disabled' : ''}>
                    <span>${isSyncing ? 'Syncing All Lists…' : 'Sync All Watchlists'}</span>
                    <span style="color:#38bdf8;">↻</span>
                  </button>
                  <button type="button" class="ms-auth-pop-btn danger" data-ms-auth-action="signout">
                    <span>Sign Out</span>
                    <span>→</span>
                  </button>
                </div>
              </div>`
            : ''
        }
      `;
    }

    container.querySelectorAll('[data-ms-auth-action]').forEach((btn) => {
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const act = btn.getAttribute('data-ms-auth-action');
        if (act === 'signin') {
          signInWithGoogle();
        } else if (act === 'toggle-menu') {
          popoverOpen = !popoverOpen;
          renderAuthUI();
        } else if (act === 'sync-wl') {
          syncWatchlistToCloud(false);
        } else if (act === 'signout') {
          signOutFirebase();
        }
      });
    });
  });
}

function bootFirebaseAuth(): void {
  injectAuthStyles();
  renderAuthUI();
  testConnection();

  document.addEventListener('click', (e) => {
    if (!popoverOpen) return;
    const target = e.target as HTMLElement | null;
    if (target && target.closest('.ms-auth-container')) return;
    popoverOpen = false;
    renderAuthUI();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && popoverOpen) {
      popoverOpen = false;
      renderAuthUI();
    }
  });

  window.addEventListener('watchlist-updated', (ev: Event) => {
    if (!currentUser) return;
    const detail = (ev as CustomEvent)?.detail || {};
    if (detail.fromCloudRestore) return;

    if (detail.deletedListId) {
      deleteCloudWatchlistCollection(currentUser.uid, String(detail.deletedListId))
        .then(() => renderAuthUI())
        .catch(() => {});
      return;
    }

    // Debounced multi-watchlist cloud sync on any stock/section/list mutation
    scheduleAutoSync(1500);
  });

  onIdTokenChanged(auth, async (user) => {
    const win = window as any;
    currentUser = user;
    win.firebaseUser = user
      ? {
          uid: user.uid,
          email: user.email,
          displayName: user.displayName,
          photoURL: user.photoURL,
        }
      : null;
    win.firebaseAuthReady = true;

    if (user) {
      try {
        win.firebaseToken = await user.getIdToken();
      } catch {
        win.firebaseToken = null;
      }
      renderAuthUI();
      try {
        await syncUserProfile(user);
        // Automatically sync all watchlists (upload local lists & restore any missing cloud lists)
        await syncWatchlistToCloud(true);
      } catch (err) {
        console.warn('[Firebase Auth] Profile/watchlist sync error:', err);
      }
    } else {
      win.firebaseToken = null;
      cloudWatchlistsMap = new Map();
      recomputeCloudCounts();
      popoverOpen = false;
      renderAuthUI();
    }

    window.dispatchEvent(new CustomEvent('firebase-auth-changed', { detail: { user: win.firebaseUser } }));
  });
}

const winAny = window as any;
winAny.signInWithGoogle = signInWithGoogle;
winAny.signOutFirebase = signOutFirebase;
winAny.syncWatchlistToCloud = syncWatchlistToCloud;

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bootFirebaseAuth);
} else {
  bootFirebaseAuth();
}
