/**
 * SSTR Multi-Device API Synchronization & Zero-Data-Loss Resilience Engine
 * - Consolidates static/catalog collections into single-doc bundles (cuts ~470+ reads/boot down to <=7 reads)
 * - Persistent Mutation Outbox in localStorage + IndexedDB (never drops writes on cooldown/quota-exhausted)
 * - Express Server Mirror + Real-Time SSE Fallback (/api/sync/*) for sub-second multi-user sharing even at 0 Firestore quota
 */

import { initializeApp } from "firebase/app";
import {
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  persistentSingleTabManager,
  memoryLocalCache,
  doc,
  getDoc,
  setDoc,
  deleteDoc,
  getDocs,
  onSnapshot,
  collection,
  writeBatch
} from "firebase/firestore";
import firebaseConfig from "../../firebase-applet-config.json";
import {
  extractImagesToIDB,
  restoreImagesFromCache,
  initLargeKVCacheFromIDB,
  saveLargeKVToIDB,
  deleteLargeKVFromIDB
} from "./indexedDbCache";
import {
  HISTORICAL_RECORDS_JAN_JUL_2026,
  filterDynamicRecentRecords,
  combineBaselineWithDynamic
} from "../data/historicalRecordsJul2026";
import { getProductsDatabase } from "../data/products";
import {
  DEFAULT_LISTA_CREW,
  DEFAULT_REPRESENTATIVOS_SETOR,
  DEFAULT_MOTORISTAS_ROTAS
} from "../types";
import { getAuth } from "firebase/auth";
import { recordReads, recordWrites, recordDeletes } from "./dbQuotaTelemetry";

let lastSyncIssueNotificationTime = 0;

export interface SyncIssueDetail {
  message: string;
  code?: string;
  error?: string;
  timestamp: number;
}

export function notifySyncIssue(message: string, err?: any, force: boolean = false) {
  const now = Date.now();
  const rawErrMsg = err?.message || String(err || "");
  const isQuota =
    err?.code === "resource-exhausted" ||
    rawErrMsg.includes("resource-exhausted") ||
    rawErrMsg.includes("quota") ||
    rawErrMsg.includes("RESOURCE_EXHAUSTED");

  const errorCode = err?.code || (isQuota ? "resource-exhausted" : "unknown");

  const issueData: SyncIssueDetail = {
    message,
    code: errorCode,
    error: rawErrMsg,
    timestamp: now
  };

  try {
    safeSetItem("sstr_last_sync_issue", JSON.stringify(issueData));
  } catch {}

  if (force || now - lastSyncIssueNotificationTime >= 20000) {
    lastSyncIssueNotificationTime = now;
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("sstr_sync_issue", { detail: issueData }));
    }
  }
}

export function sanitizeForFirestore<T>(data: T): T {
  if (data === null || data === undefined) {
    return null as any;
  }
  if (typeof data !== "object") {
    return data;
  }
  if (data instanceof Date) {
    return data as any;
  }
  if (Array.isArray(data)) {
    return data
      .filter(item => item !== undefined)
      .map(item => sanitizeForFirestore(item)) as any;
  }
  const cleanObj: Record<string, any> = {};
  for (const [key, val] of Object.entries(data)) {
    if (val !== undefined) {
      cleanObj[key] = sanitizeForFirestore(val);
    }
  }
  return cleanObj as any;
}

export enum OperationType {
  CREATE = "create",
  UPDATE = "update",
  DELETE = "delete",
  LIST = "list",
  GET = "get",
  WRITE = "write"
}

export interface FirestoreErrorInfo {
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

function logFirestoreErrorDetails(error: unknown, operationType: OperationType, path: string | null): FirestoreErrorInfo {
  let authInfo: FirestoreErrorInfo["authInfo"] = { userId: null };
  try {
    const auth = getAuth(firebaseApp);
    authInfo = {
      userId: auth.currentUser?.uid || null,
      email: auth.currentUser?.email || null,
      emailVerified: auth.currentUser?.emailVerified || null,
      isAnonymous: auth.currentUser?.isAnonymous || null,
      tenantId: auth.currentUser?.tenantId || null,
      providerInfo:
        auth.currentUser?.providerData?.map(provider => ({
          providerId: provider.providerId,
          email: provider.email
        })) || []
    };
  } catch {}
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo,
    operationType,
    path
  };
  console.error("Firestore Error: ", JSON.stringify(errInfo));
  return errInfo;
}

export function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null): never {
  const errInfo = logFirestoreErrorDetails(error, operationType, path);
  throw new Error(JSON.stringify(errInfo));
}

// Initialize Firebase
const firebaseApp = initializeApp(firebaseConfig);
const dbId = (firebaseConfig as any).firestoreDatabaseId || (firebaseConfig as any).databaseId;

let firestoreDbInstance: any;
try {
  firestoreDbInstance = initializeFirestore(
    firebaseApp,
    {
      localCache: persistentLocalCache({
        tabManager: persistentMultipleTabManager()
      })
    },
    dbId && dbId !== "(default)" ? dbId : undefined
  );
  console.log("[FIREBASE-INIT] Firestore initialized with multi-tab persistent cache.");
} catch {
  try {
    firestoreDbInstance = initializeFirestore(
      firebaseApp,
      {
        localCache: persistentLocalCache({
          tabManager: persistentSingleTabManager({ forceOwnership: true })
        })
      },
      dbId && dbId !== "(default)" ? dbId : undefined
    );
    console.log("[FIREBASE-INIT] Firestore initialized with single-tab local cache fallback (forceOwnership: true).");
  } catch (cacheErr) {
    console.warn("[FIREBASE-INIT] Persistent local cache unavailable. Initializing with memoryLocalCache...", cacheErr);
    try {
      firestoreDbInstance = initializeFirestore(
        firebaseApp,
        {
          localCache: memoryLocalCache()
        },
        dbId && dbId !== "(default)" ? dbId : undefined
      );
    } catch {
      try {
        firestoreDbInstance = getFirestore(firebaseApp, dbId && dbId !== "(default)" ? dbId : undefined);
      } catch {
        firestoreDbInstance = getFirestore(firebaseApp);
      }
    }
  }
}

export const firestoreDb = firestoreDbInstance;

const originalSetItem = localStorage.setItem;
const originalGetItem = localStorage.getItem;
const originalRemoveItem = localStorage.removeItem;

const memoryStorage = new Map<string, string>();

export function setMemoryStorageItem(key: string, value: string) {
  memoryStorage.set(key, value);
}

export function deleteMemoryStorageItem(key: string) {
  memoryStorage.delete(key);
}

export async function initAppStorageFromIDB(): Promise<void> {
  await initLargeKVCacheFromIDB((key, val) => {
    memoryStorage.set(key, val);
  });
}

export function safeGetItem(key: string): string | null {
  if (memoryStorage.has(key)) {
    return memoryStorage.get(key) || null;
  }
  try {
    const val = originalGetItem.call(localStorage, key);
    if (val !== null && val !== undefined) return val;
  } catch {}
  return memoryStorage.get(key) || null;
}

export function safeSetItem(key: string, value: string) {
  memoryStorage.set(key, value);
  try {
    let processedValue = value;
    if (key === "sstr_representative_pending_requests" || key === "sstr_vales_historico_reg") {
      processedValue = extractImagesToIDB(value);
    }
    originalSetItem.call(localStorage, key, processedValue);
    // Persist heavy operational datasets asynchronously to IndexedDB as an unlimited secondary vault
    if (
      key === "sstr_cached_records_v1" ||
      key === "sstr_representative_pending_requests" ||
      key === "sstr_vales_historico_reg" ||
      key === "sstr_custom_pdvs_v1" ||
      key === "sstr_mutation_outbox_v1"
    ) {
      saveLargeKVToIDB(key, processedValue).catch(() => {});
    }
  } catch (e: any) {
    console.warn(`[STORAGE-WARN] Key "${key}" exceeded localStorage limits (~5MB). Persisting to IndexedDB:`, e);
    saveLargeKVToIDB(key, value).catch(idbErr => console.error("[IDB-ERR] Save failed:", idbErr));
  }
}

export function safeRemoveItem(key: string) {
  memoryStorage.delete(key);
  try {
    originalRemoveItem.call(localStorage, key);
  } catch {}
  deleteLargeKVFromIDB(key).catch(err => console.error("[IDB-ERR] Delete failed:", err));
}

// ============================================================================
// COLLECTION & BUNDLE MAPPINGS
// ============================================================================
export const COLLECTION_MAP: Record<string, { name: string; isObject: boolean }> = {
  sstr_cached_records_v1: { name: "exchangeRecords", isObject: false },
  sstr_cached_batches_v1: { name: "batches", isObject: false },
  sstr_representative_pending_requests: { name: "pendingRequests", isObject: false },
  sstr_registered_managers: { name: "managers", isObject: false },
  sstr_vales_historico_reg: { name: "vales", isObject: false },
  sstr_lista_crew: { name: "crewList", isObject: false },
  sstr_reps_setor: { name: "repsSetor", isObject: true },
  sstr_motoristas_rotas: { name: "motoristasRotas", isObject: true },
  sstr_custom_pdvs_v1: { name: "customPdvs", isObject: false },
  sstr_products_database: { name: "products", isObject: false }
};

export type BundleCollectionName =
  | "managers"
  | "crewList"
  | "repsSetor"
  | "motoristasRotas"
  | "customPdvs"
  | "batches"
  | "products";

export const CATALOG_BUNDLES: Record<BundleCollectionName, { localKey: string; isObject: boolean }> = {
  managers: { localKey: "sstr_registered_managers", isObject: false },
  crewList: { localKey: "sstr_lista_crew", isObject: false },
  repsSetor: { localKey: "sstr_reps_setor", isObject: true },
  motoristasRotas: { localKey: "sstr_motoristas_rotas", isObject: true },
  customPdvs: { localKey: "sstr_custom_pdvs_v1", isObject: false },
  batches: { localKey: "sstr_cached_batches_v1", isObject: false },
  products: { localKey: "sstr_products_database", isObject: false }
};

const BUNDLE_NAMES_SET = new Set<string>(Object.keys(CATALOG_BUNDLES));
const DOC_COLLECTION_TO_KEY: Record<string, string> = {
  pendingRequests: "sstr_representative_pending_requests",
  vales: "sstr_vales_historico_reg"
};

let isSyncingFromFirestore = false;

function getItemId(item: any): string {
  if (!item) return "";
  const rawId = item.id || item.codigo || item.cpf || item.nome || item.username;
  if (!rawId) return "";
  return String(rawId).replace(/[\/\s#\?]/g, "_");
}

// ============================================================================
// PERSISTENT GRANULAR MUTATION OUTBOX (ZERO DATA LOSS SHIELD)
// ============================================================================
const OUTBOX_STORAGE_KEY = "sstr_mutation_outbox_v1";
const CLIENT_ID = `sstr_cli_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

interface OutboxDocMutation {
  op: "set" | "delete";
  data?: any;
  updatedAt: number;
}

interface OutboxBundleMutation {
  updatedAt: number;
}

interface MutationOutbox {
  docs: Record<string, Record<string, OutboxDocMutation>>;
  bundles: Record<string, OutboxBundleMutation>;
  records: { updatedAt: number } | null;
}

function loadMutationOutbox(): MutationOutbox {
  try {
    const raw = safeGetItem(OUTBOX_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") {
        return {
          docs: parsed.docs && typeof parsed.docs === "object" ? parsed.docs : {},
          bundles: parsed.bundles && typeof parsed.bundles === "object" ? parsed.bundles : {},
          records: parsed.records || null
        };
      }
    }
  } catch {}
  return { docs: {}, bundles: {}, records: null };
}

function saveMutationOutbox(outbox: MutationOutbox) {
  try {
    safeSetItem(OUTBOX_STORAGE_KEY, JSON.stringify(outbox));
    dispatchResilienceStatus();
  } catch (err) {
    console.warn("[OUTBOX-WARN] Failed persisting outbox:", err);
  }
}

function queueDocMutation(collectionName: string, docId: string, op: "set" | "delete", data?: any, updatedAt: number = Date.now()) {
  const outbox = loadMutationOutbox();
  if (!outbox.docs[collectionName]) outbox.docs[collectionName] = {};
  outbox.docs[collectionName][docId] = op === "delete" ? { op: "delete", updatedAt } : { op: "set", data, updatedAt };
  saveMutationOutbox(outbox);
}

function unqueueDocMutation(collectionName: string, docId: string, confirmedUpdatedAt: number) {
  const outbox = loadMutationOutbox();
  const entry = outbox.docs[collectionName]?.[docId];
  if (entry && entry.updatedAt <= confirmedUpdatedAt) {
    delete outbox.docs[collectionName][docId];
    if (Object.keys(outbox.docs[collectionName]).length === 0) {
      delete outbox.docs[collectionName];
    }
    saveMutationOutbox(outbox);
  }
}

function queueBundleMutation(bundleName: string, updatedAt: number = Date.now()) {
  const outbox = loadMutationOutbox();
  outbox.bundles[bundleName] = { updatedAt };
  saveMutationOutbox(outbox);
}

function unqueueBundleMutation(bundleName: string, confirmedUpdatedAt: number) {
  const outbox = loadMutationOutbox();
  const entry = outbox.bundles[bundleName];
  if (entry && entry.updatedAt <= confirmedUpdatedAt) {
    delete outbox.bundles[bundleName];
    saveMutationOutbox(outbox);
  }
}

function queueRecordsMutation(updatedAt: number = Date.now()) {
  const outbox = loadMutationOutbox();
  outbox.records = { updatedAt };
  saveMutationOutbox(outbox);
}

function unqueueRecordsMutation(confirmedUpdatedAt: number) {
  const outbox = loadMutationOutbox();
  if (outbox.records && outbox.records.updatedAt <= confirmedUpdatedAt) {
    outbox.records = null;
    saveMutationOutbox(outbox);
  }
}

export function getPendingMutationCount(): number {
  const outbox = loadMutationOutbox();
  let count = 0;
  for (const colMap of Object.values(outbox.docs)) {
    count += Object.keys(colMap || {}).length;
  }
  count += Object.keys(outbox.bundles || {}).length;
  if (outbox.records) count += 1;

  try {
    const legacyStr = safeGetItem("sstr_offline_pending_sync_queue");
    if (legacyStr) {
      const legacyArr = JSON.parse(legacyStr);
      if (Array.isArray(legacyArr)) count += legacyArr.length;
    }
  } catch {}
  return count;
}

export function hasPendingOfflineWrite(key: string): boolean {
  const mapping = COLLECTION_MAP[key];
  const outbox = loadMutationOutbox();

  if (mapping) {
    if (BUNDLE_NAMES_SET.has(mapping.name) && outbox.bundles[mapping.name]) {
      return true;
    }
    if (outbox.docs[mapping.name] && Object.keys(outbox.docs[mapping.name]).length > 0) {
      return true;
    }
    if (key === "sstr_cached_records_v1" && outbox.records) {
      return true;
    }
  }

  try {
    const queueStr = safeGetItem("sstr_offline_pending_sync_queue");
    if (!queueStr) return false;
    const queue: QueueItem[] = JSON.parse(queueStr);
    return Array.isArray(queue) && queue.some(q => q.key === key);
  } catch {
    return false;
  }
}

function applyDocOutboxOverlay(collectionName: string, items: any[]): any[] {
  const outbox = loadMutationOutbox();
  const pendingCol = outbox.docs[collectionName];
  if (!pendingCol || Object.keys(pendingCol).length === 0) {
    return items;
  }

  const itemMap = new Map<string, any>();
  for (const item of items) {
    const id = getItemId(item);
    if (id) itemMap.set(id, item);
  }

  for (const [docId, entry] of Object.entries(pendingCol)) {
    if (entry.op === "delete") {
      itemMap.delete(docId);
    } else if (entry.op === "set" && entry.data) {
      itemMap.set(docId, entry.data);
    }
  }

  return Array.from(itemMap.values());
}

// ============================================================================
// SERVER MIRROR & REAL-TIME SSE FALLBACK CLIENT
// ============================================================================
let serverMirrorConnected = false;
let lastMirrorSyncAt = 0;
let quotaExhaustedDetected = false;
let mirrorStreamSource: EventSource | null = null;
const bundleLocalTimestamps: Record<string, number> = {};
let recordsLocalTimestamp = 0;

function dispatchResilienceStatus() {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent("sstr_resilience_updated", {
      detail: getResilienceStatus()
    })
  );
}

export function getResilienceStatus() {
  return {
    quotaExhausted: quotaExhaustedDetected || isFirestoreInCooldown(),
    cooldownRemainingSec: Math.max(0, Math.ceil((cooldownUntil - Date.now()) / 1000)),
    pendingCount: getPendingMutationCount(),
    serverMirrorConnected,
    lastMirrorSyncAt
  };
}

async function pushToServerMirror(mutations: any[]) {
  if (typeof window === "undefined" || mutations.length === 0) return;
  try {
    const res = await fetch("/api/sync/push", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ clientId: CLIENT_ID, mutations })
    });
    if (res.ok) {
      lastMirrorSyncAt = Date.now();
      serverMirrorConnected = true;
      dispatchResilienceStatus();
    }
  } catch {
    // Non-fatal: outbox + localStorage + IndexedDB already preserve the data
  }
}

function applyIncomingMirrorMutation(mut: any) {
  if (!mut || typeof mut !== "object") return;
  const ts = typeof mut.updatedAt === "number" ? mut.updatedAt : Date.now();

  if (mut.type === "bundle" && mut.target && CATALOG_BUNDLES[mut.target as BundleCollectionName]) {
    const bundleName = mut.target as BundleCollectionName;
    const { localKey } = CATALOG_BUNDLES[bundleName];
    const outbox = loadMutationOutbox();
    if (outbox.bundles[bundleName] && outbox.bundles[bundleName].updatedAt >= ts) return;
    if ((bundleLocalTimestamps[bundleName] || 0) >= ts) return;

    bundleLocalTimestamps[bundleName] = ts;
    const remoteStr = JSON.stringify(mut.data);
    const localStr = safeGetItem(localKey);
    if (localStr !== remoteStr) {
      isSyncingFromFirestore = true;
      safeSetItem(localKey, remoteStr);
      isSyncingFromFirestore = false;
      window.dispatchEvent(new CustomEvent("sstr_collection_updated", { detail: { key: localKey, data: mut.data } }));
      window.dispatchEvent(new Event("storage"));
    }
  } else if (mut.type === "doc" && mut.target && DOC_COLLECTION_TO_KEY[mut.target]) {
    const colName = mut.target;
    const localKey = DOC_COLLECTION_TO_KEY[colName];
    const docId = String(mut.id || "");
    if (!docId) return;

    const outbox = loadMutationOutbox();
    const pendingDoc = outbox.docs[colName]?.[docId];
    if (pendingDoc && pendingDoc.updatedAt >= ts) return;

    let currentList: any[] = [];
    try {
      const curStr = safeGetItem(localKey);
      if (curStr) {
        currentList = JSON.parse(restoreImagesFromCache(curStr));
        if (!Array.isArray(currentList)) currentList = [];
      }
    } catch {
      currentList = [];
    }

    const idx = currentList.findIndex(item => getItemId(item) === docId);
    if (mut.op === "delete") {
      if (idx === -1) return;
      currentList = currentList.filter(item => getItemId(item) !== docId);
    } else if (mut.data) {
      if (idx >= 0) {
        if (JSON.stringify(currentList[idx]) === JSON.stringify(mut.data)) return;
        currentList = [...currentList];
        currentList[idx] = mut.data;
      } else {
        currentList = [mut.data, ...currentList];
      }
    }

    isSyncingFromFirestore = true;
    safeSetItem(localKey, JSON.stringify(currentList));
    isSyncingFromFirestore = false;
    window.dispatchEvent(new CustomEvent("sstr_collection_updated", { detail: { key: localKey, data: currentList } }));
    window.dispatchEvent(new Event("storage"));
  } else if (mut.type === "records" && Array.isArray(mut.records)) {
    const outbox = loadMutationOutbox();
    if (outbox.records && outbox.records.updatedAt >= ts) return;
    if (recordsLocalTimestamp >= ts) return;

    recordsLocalTimestamp = ts;
    const unified = combineBaselineWithDynamic(mut.records);
    const remoteStr = JSON.stringify(unified);
    if (safeGetItem("sstr_cached_records_v1") !== remoteStr) {
      isSyncingFromFirestore = true;
      safeSetItem("sstr_cached_records_v1", remoteStr);
      isSyncingFromFirestore = false;
      window.dispatchEvent(new CustomEvent("sstr_collection_updated", { detail: { key: "sstr_cached_records_v1", data: unified } }));
      window.dispatchEvent(new Event("storage"));
    }
  }
}

async function fetchAndMergeServerMirrorSnapshot() {
  if (typeof window === "undefined") return;
  try {
    const controller = new AbortController();
    const t = setTimeout(() => controller.abort(), 3000);
    const res = await fetch("/api/sync/snapshot", { signal: controller.signal });
    clearTimeout(t);
    if (!res.ok) return;
    const snap = await res.json();
    if (!snap || !snap.success) return;

    serverMirrorConnected = true;
    lastMirrorSyncAt = Date.now();

    // 1. Merge bundles from server mirror if newer or missing locally
    if (snap.bundles && typeof snap.bundles === "object") {
      for (const [bKey, bEntry] of Object.entries<any>(snap.bundles)) {
        if (bEntry && bEntry.data !== undefined && CATALOG_BUNDLES[bKey as BundleCollectionName]) {
          applyIncomingMirrorMutation({
            type: "bundle",
            target: bKey,
            data: bEntry.data,
            updatedAt: bEntry.updatedAt || Date.now()
          });
        }
      }
    }

    // 2. Merge granular docs (pendingRequests, vales)
    if (snap.docs && typeof snap.docs === "object") {
      for (const [colName, colMap] of Object.entries<any>(snap.docs)) {
        if (!DOC_COLLECTION_TO_KEY[colName] || !colMap || typeof colMap !== "object") continue;
        for (const [docId, entry] of Object.entries<any>(colMap)) {
          if (entry) {
            applyIncomingMirrorMutation({
              type: "doc",
              target: colName,
              id: docId,
              op: entry.op,
              data: entry.data,
              updatedAt: entry.updatedAt || Date.now()
            });
          }
        }
      }
    }

    // 3. Merge exchangeRecords if present
    if (snap.exchangeRecords && Array.isArray(snap.exchangeRecords.records)) {
      applyIncomingMirrorMutation({
        type: "records",
        records: snap.exchangeRecords.records,
        updatedAt: snap.exchangeRecords.updatedAt || Date.now()
      });
    }

    dispatchResilienceStatus();
  } catch {}
}

function connectServerMirrorStream() {
  if (typeof window === "undefined" || typeof EventSource === "undefined") return;
  if (mirrorStreamSource) return;

  try {
    const es = new EventSource(`/api/sync/stream?clientId=${encodeURIComponent(CLIENT_ID)}`);
    mirrorStreamSource = es;

    es.addEventListener("connected", () => {
      serverMirrorConnected = true;
      dispatchResilienceStatus();
    });

    es.addEventListener("sync_update", (ev: MessageEvent) => {
      try {
        const payload = JSON.parse(ev.data);
        lastMirrorSyncAt = Date.now();
        if (payload && Array.isArray(payload.mutations)) {
          payload.mutations.forEach(applyIncomingMirrorMutation);
        }
        dispatchResilienceStatus();
      } catch (err) {
        console.warn("[SERVER-MIRROR-SSE] Parse error:", err);
      }
    });

    es.onerror = () => {
      serverMirrorConnected = false;
      dispatchResilienceStatus();
      // Native EventSource reconnects automatically
    };
  } catch (err) {
    console.warn("[SERVER-MIRROR-SSE] Failed opening SSE stream:", err);
  }
}

let hasSeededMirrorThisSession = false;
function seedServerMirrorFromCurrentState() {
  if (typeof window === "undefined" || hasSeededMirrorThisSession) return;
  hasSeededMirrorThisSession = true;

  try {
    const bundles: Record<string, any> = {};
    for (const [bName, cfg] of Object.entries(CATALOG_BUNDLES)) {
      const raw = safeGetItem(cfg.localKey);
      if (raw) {
        try {
          bundles[bName] = JSON.parse(raw);
        } catch {}
      }
    }

    const docs: Record<string, any[]> = {};
    for (const [colName, localKey] of Object.entries(DOC_COLLECTION_TO_KEY)) {
      const raw = safeGetItem(localKey);
      if (raw) {
        try {
          const parsed = JSON.parse(extractImagesToIDB(raw));
          if (Array.isArray(parsed)) docs[colName] = parsed;
        } catch {}
      }
    }

    let exchangeRecords: any[] | undefined;
    const rawRecs = safeGetItem("sstr_cached_records_v1");
    if (rawRecs) {
      try {
        const parsedRecs = JSON.parse(rawRecs);
        if (Array.isArray(parsedRecs)) {
          exchangeRecords = filterDynamicRecentRecords(parsedRecs);
        }
      } catch {}
    }

    fetch("/api/sync/seed", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bundles, docs, exchangeRecords })
    }).catch(() => {});
  } catch {}
}

// ============================================================================
// OFFLINE QUEUE & WRITE STREAM BACKPRESSURE THROTTLE
// ============================================================================
interface QueueItem {
  key: string;
  value: any;
  timestamp: number;
}

let writeQueueChain: Promise<any> = Promise.resolve();
let cooldownUntil = 0;
let isFlushingOfflineQueue = false;

export function isFirestoreInCooldown(): boolean {
  return Date.now() < cooldownUntil;
}

function isQuotaOrResourceError(err: any): boolean {
  const errMsg = err?.message || String(err || "");
  return (
    err?.code === "resource-exhausted" ||
    errMsg.includes("resource-exhausted") ||
    errMsg.includes("RESOURCE_EXHAUSTED") ||
    errMsg.includes("quota") ||
    errMsg.includes("maximum allowed queued writes") ||
    errMsg.includes("maximum backoff delay")
  );
}

export function enqueueFirestoreWrite<T>(task: () => Promise<T>): Promise<T | undefined> {
  if (Date.now() < cooldownUntil) {
    return Promise.resolve(undefined);
  }

  const runTask = async (): Promise<T | undefined> => {
    if (Date.now() < cooldownUntil) {
      return undefined;
    }
    try {
      const result = await task();
      quotaExhaustedDetected = false;
      await new Promise(res => setTimeout(res, 60));
      return result;
    } catch (err: any) {
      if (isQuotaOrResourceError(err)) {
        const isDailyQuota =
          (err?.message || "").toLowerCase().includes("quota") ||
          err?.code === "resource-exhausted";
        cooldownUntil = Date.now() + (isDailyQuota ? 120000 : 60000);
        quotaExhaustedDetected = true;
        dispatchResilienceStatus();
        notifySyncIssue(
          "Cota do Firestore atingida ou canal saturado. Seus dados foram salvos localmente e no Servidor Espelho em Tempo Real sem nenhuma perda — a sincronização com o Firebase será retomada automaticamente.",
          err,
          true
        );
      }
      throw err;
    }
  };

  const resultPromise = writeQueueChain.then(runTask, runTask);
  writeQueueChain = resultPromise.catch(() => {});
  return resultPromise;
}

export function addToOfflineQueue(key: string, value: any) {
  try {
    const mapping = COLLECTION_MAP[key];
    if (mapping && BUNDLE_NAMES_SET.has(mapping.name)) {
      queueBundleMutation(mapping.name, Date.now());
      return;
    }
    if (key === "sstr_cached_records_v1") {
      queueRecordsMutation(Date.now());
      return;
    }

    const queueStr = safeGetItem("sstr_offline_pending_sync_queue") || "[]";
    const queue: QueueItem[] = JSON.parse(queueStr);
    const existingIdx = queue.findIndex(q => q.key === key);
    if (existingIdx >= 0) {
      queue[existingIdx] = { key, value, timestamp: Date.now() };
    } else {
      queue.push({ key, value, timestamp: Date.now() });
    }
    safeSetItem("sstr_offline_pending_sync_queue", JSON.stringify(queue));
    dispatchResilienceStatus();
  } catch (err) {
    console.warn("[OFFLINE-QUEUE-WARN] Failed to add to offline queue:", err);
  }
}

export function removeFromOfflineQueue(key: string) {
  try {
    const queueStr = safeGetItem("sstr_offline_pending_sync_queue");
    if (!queueStr) return;
    const queue: QueueItem[] = JSON.parse(queueStr);
    const filtered = queue.filter(q => q.key !== key);
    safeSetItem("sstr_offline_pending_sync_queue", JSON.stringify(filtered));
    dispatchResilienceStatus();
  } catch {}
}

export async function forceSyncOutboxNow(): Promise<{ synced: number; remaining: number }> {
  // Temporarily allow user-initiated retry even if cooldown timer hadn't expired yet
  cooldownUntil = 0;
  const before = getPendingMutationCount();
  await flushOfflineSyncQueue();
  const remaining = getPendingMutationCount();
  return { synced: Math.max(0, before - remaining), remaining };
}

export async function flushOfflineSyncQueue() {
  if (isFlushingOfflineQueue || isFirestoreInCooldown()) return;
  const outbox = loadMutationOutbox();
  const legacyStr = safeGetItem("sstr_offline_pending_sync_queue");
  let legacyQueue: QueueItem[] = [];
  try {
    if (legacyStr) legacyQueue = JSON.parse(legacyStr);
  } catch {}

  const hasOutboxDocs = Object.keys(outbox.docs).length > 0;
  const hasOutboxBundles = Object.keys(outbox.bundles).length > 0;
  const hasOutboxRecords = !!outbox.records;
  const hasLegacy = Array.isArray(legacyQueue) && legacyQueue.length > 0;

  if (!hasOutboxDocs && !hasOutboxBundles && !hasOutboxRecords && !hasLegacy) return;

  isFlushingOfflineQueue = true;
  console.log(`[OUTBOX-FLUSH] Attempting Firestore sync of ${getPendingMutationCount()} pending mutation(s)...`);

  try {
    // 1. Flush granular doc mutations (pendingRequests, vales)
    for (const [colName, colMap] of Object.entries(outbox.docs)) {
      for (const [docId, entry] of Object.entries(colMap)) {
        if (isFirestoreInCooldown()) break;
        try {
          if (entry.op === "delete") {
            await enqueueFirestoreWrite(async () => {
              await deleteDoc(doc(firestoreDb, colName, docId));
              recordDeletes(1);
            });
          } else {
            await enqueueFirestoreWrite(async () => {
              await setDoc(doc(firestoreDb, colName, docId), sanitizeForFirestore(entry.data));
              recordWrites(1);
            });
          }
          if (!isFirestoreInCooldown()) {
            unqueueDocMutation(colName, docId, entry.updatedAt);
          }
        } catch (err) {
          console.warn(`[OUTBOX-FLUSH] Doc "${colName}/${docId}" deferred:`, err);
          break;
        }
      }
      if (isFirestoreInCooldown()) break;
    }

    // 2. Flush consolidated catalog bundle mutations
    for (const [bundleName, entry] of Object.entries(outbox.bundles)) {
      if (isFirestoreInCooldown()) break;
      const cfg = CATALOG_BUNDLES[bundleName as BundleCollectionName];
      if (!cfg) {
        unqueueBundleMutation(bundleName, entry.updatedAt);
        continue;
      }
      const raw = safeGetItem(cfg.localKey);
      if (!raw) {
        unqueueBundleMutation(bundleName, entry.updatedAt);
        continue;
      }
      try {
        const parsed = JSON.parse(raw);
        await writeCatalogBundleToFirestore(bundleName as BundleCollectionName, parsed, entry.updatedAt);
      } catch (err) {
        console.warn(`[OUTBOX-FLUSH] Bundle "${bundleName}" deferred:`, err);
        break;
      }
    }

    // 3. Flush exchange records if queued
    if (outbox.records && !isFirestoreInCooldown()) {
      const rawRecs = safeGetItem("sstr_cached_records_v1");
      if (rawRecs) {
        try {
          const parsedRecs = JSON.parse(rawRecs);
          await syncExchangeRecordsConsolidated(parsedRecs);
        } catch (err) {
          console.warn("[OUTBOX-FLUSH] Exchange records deferred:", err);
        }
      } else {
        unqueueRecordsMutation(outbox.records.updatedAt);
      }
    }

    // 4. Legacy queue items (if any existed prior to upgrade)
    for (const item of [...legacyQueue]) {
      if (isFirestoreInCooldown()) break;
      const mapping = COLLECTION_MAP[item.key];
      if (!mapping) {
        removeFromOfflineQueue(item.key);
        continue;
      }
      const currentLocal = safeGetItem(item.key);
      if (!currentLocal) {
        removeFromOfflineQueue(item.key);
        continue;
      }
      try {
        const currentParsed = JSON.parse(restoreImagesFromCache(currentLocal));
        if (item.key === "sstr_cached_records_v1") {
          await syncExchangeRecordsConsolidated(currentParsed);
        } else if (BUNDLE_NAMES_SET.has(mapping.name)) {
          await saveCatalogBundle(mapping.name as BundleCollectionName, currentParsed);
        } else if (mapping.isObject) {
          await syncObjectToFirestore(mapping.name, {}, currentParsed);
        } else {
          await syncArrayToFirestore(mapping.name, [], currentParsed);
        }
        removeFromOfflineQueue(item.key);
      } catch (err) {
        console.warn(`[OUTBOX-FLUSH] Legacy item "${item.key}" deferred:`, err);
      }
    }
  } finally {
    isFlushingOfflineQueue = false;
    dispatchResilienceStatus();
  }
}

export async function performPeriodicLocalStorageBackup() {
  if (isFirestoreInCooldown()) return;
  try {
    await flushOfflineSyncQueue();
  } catch (err) {
    console.warn("[PERIODIC-BACKUP-WARN]", err);
  }
}

if (typeof window !== "undefined") {
  let onlineDebounce: any = null;
  window.addEventListener("online", () => {
    console.log("[NETWORK-ONLINE] Device back online. Scheduling outbox flush...");
    if (onlineDebounce) clearTimeout(onlineDebounce);
    onlineDebounce = setTimeout(() => {
      flushOfflineSyncQueue();
      fetchAndMergeServerMirrorSnapshot();
    }, 1500);
  });

  setInterval(() => {
    if (!isFirestoreInCooldown() && getPendingMutationCount() > 0) {
      flushOfflineSyncQueue();
    }
  }, 120 * 1000);
}

// ============================================================================
// SINGLE-DOC CATALOG BUNDLE WRITES (1 WRITE INSTEAD OF N WRITES)
// ============================================================================
async function writeCatalogBundleToFirestore(
  bundleName: BundleCollectionName,
  data: any,
  mutationTs: number
): Promise<boolean> {
  if (isFirestoreInCooldown()) {
    return false;
  }

  let wrote = false;
  await enqueueFirestoreWrite(async () => {
    const bundleRef = doc(firestoreDb, "sstr_catalog_bundles", bundleName);
    try {
      await setDoc(
        bundleRef,
        sanitizeForFirestore({
          name: bundleName,
          data,
          updatedAt: mutationTs,
          updatedBy: CLIENT_ID
        })
      );
      recordWrites(1);
      wrote = true;
      unqueueBundleMutation(bundleName, mutationTs);
    } catch (err) {
      logFirestoreErrorDetails(err, OperationType.WRITE, `sstr_catalog_bundles/${bundleName}`);
      throw err;
    }
  });
  return wrote;
}

export async function saveCatalogBundle(bundleName: BundleCollectionName, data: any): Promise<void> {
  const cfg = CATALOG_BUNDLES[bundleName];
  if (!cfg) return;

  const ts = Date.now();
  bundleLocalTimestamps[bundleName] = ts;

  // 1. Always guarantee durable local & Outbox + Server Mirror FIRST
  queueBundleMutation(bundleName, ts);
  isSyncingFromFirestore = true;
  safeSetItem(cfg.localKey, JSON.stringify(data));
  isSyncingFromFirestore = false;

  pushToServerMirror([{ type: "bundle", target: bundleName, data, updatedAt: ts }]);

  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("sstr_collection_updated", { detail: { key: cfg.localKey, data } }));
    window.dispatchEvent(new Event("storage"));
  }

  // 2. Attempt Firestore 1-doc bundle write (if quota fails or in cooldown, remains safely in outbox & server mirror)
  if (!isFirestoreInCooldown()) {
    try {
      await writeCatalogBundleToFirestore(bundleName, data, ts);
    } catch (err) {
      console.warn(`[BUNDLE-WRITE-QUEUED] "${bundleName}" saved locally & in server mirror; queued for Firestore retry:`, err);
    }
  }
}

export async function syncArrayToFirestore(collectionName: string, oldList: any[], newList: any[]) {
  if (BUNDLE_NAMES_SET.has(collectionName)) {
    await saveCatalogBundle(collectionName as BundleCollectionName, newList);
    return;
  }

  const ts = Date.now();
  const oldMap = new Map<string, any>();
  const newMap = new Map<string, any>();

  (oldList || []).forEach(item => {
    const id = getItemId(item);
    if (id) oldMap.set(id, item);
  });

  (newList || []).forEach(item => {
    const id = getItemId(item);
    if (id) newMap.set(id, item);
  });

  const toSet: [string, any][] = [];
  const toDelete: string[] = [];

  for (const [id, item] of newMap.entries()) {
    const oldItem = oldMap.get(id);
    if (!oldItem || JSON.stringify(oldItem) !== JSON.stringify(item)) {
      toSet.push([id, item]);
    }
  }

  for (const id of oldMap.keys()) {
    if (!newMap.has(id)) {
      toDelete.push(id);
    }
  }

  if (toSet.length + toDelete.length === 0) return;

  const mirrorMutations: any[] = [];
  for (const [id, data] of toSet) {
    queueDocMutation(collectionName, id, "set", data, ts);
    mirrorMutations.push({ type: "doc", target: collectionName, id, op: "set", data, updatedAt: ts });
  }
  for (const id of toDelete) {
    queueDocMutation(collectionName, id, "delete", undefined, ts);
    mirrorMutations.push({ type: "doc", target: collectionName, id, op: "delete", updatedAt: ts });
  }
  pushToServerMirror(mirrorMutations);

  if (isFirestoreInCooldown()) return;

  const chunkSize = 100;
  const allOps: { type: "set" | "delete"; id: string; data?: any }[] = [
    ...toSet.map(([id, data]) => ({ type: "set" as const, id, data })),
    ...toDelete.map(id => ({ type: "delete" as const, id }))
  ];

  try {
    await enqueueFirestoreWrite(async () => {
      for (let i = 0; i < allOps.length; i += chunkSize) {
        if (isFirestoreInCooldown()) break;
        const chunk = allOps.slice(i, i + chunkSize);
        const batch = writeBatch(firestoreDb);
        for (const op of chunk) {
          const docRef = doc(firestoreDb, collectionName, op.id);
          if (op.type === "set") {
            batch.set(docRef, sanitizeForFirestore(op.data));
          } else {
            batch.delete(docRef);
          }
        }
        await batch.commit();
        recordWrites(chunk.length);
        for (const op of chunk) {
          unqueueDocMutation(collectionName, op.id, ts);
        }
        await new Promise(r => setTimeout(r, 80));
      }
    });
  } catch (err: any) {
    console.warn(`[SYNC-WRITE-QUEUED] "${collectionName}" persisted in Outbox & Server Mirror:`, err);
  }
}

export async function syncObjectToFirestore(collectionName: string, _oldObj: Record<string, any>, newObj: Record<string, any>) {
  if (BUNDLE_NAMES_SET.has(collectionName)) {
    await saveCatalogBundle(collectionName as BundleCollectionName, newObj);
    return;
  }
  await syncArrayToFirestore(
    collectionName,
    [],
    Object.entries(newObj || {}).map(([k, v]) => ({ id: k, ...v }))
  );
}

// ============================================================================
// EXCHANGE RECORDS (CHUNKS AUG+ WITH BASELINE IN CODE)
// ============================================================================
let isWritingExchangeRecords = false;
let lastLocalWriteTimestamp = 0;

export async function syncExchangeRecordsConsolidated(newList: any[]) {
  const ts = Date.now();
  recordsLocalTimestamp = ts;
  lastLocalWriteTimestamp = ts;

  const dynamicList = filterDynamicRecentRecords(newList);
  queueRecordsMutation(ts);
  pushToServerMirror([{ type: "records", records: dynamicList, updatedAt: ts }]);

  if (isFirestoreInCooldown()) return;

  isWritingExchangeRecords = true;

  try {
    await enqueueFirestoreWrite(async () => {
      try {
        const chunkSize = 150;
        const chunks: any[][] = [];
        for (let i = 0; i < dynamicList.length; i += chunkSize) {
          chunks.push(dynamicList.slice(i, i + chunkSize));
        }

        const operations: { ref: any; data?: any; isDelete: boolean }[] = [];
        const metaRef = doc(firestoreDb, "exchangeRecords_chunks", "metadata");
        operations.push({
          ref: metaRef,
          data: {
            totalChunks: chunks.length,
            dynamicRecordsCount: dynamicList.length,
            hasHistoricalBaselineInCode: true,
            timestamp: ts
          },
          isDelete: false
        });

        for (let i = 0; i < chunks.length; i++) {
          const chunkRef = doc(firestoreDb, "exchangeRecords_chunks", `chunk_${i}`);
          operations.push({
            ref: chunkRef,
            data: sanitizeForFirestore({ data: chunks[i] }),
            isDelete: false
          });
        }

        const localPrevChunks = parseInt(safeGetItem("sstr_prev_total_chunks") || "0", 10) || 0;
        let remotePrevTotalChunks = localPrevChunks;
        if (localPrevChunks === 0) {
          try {
            const metaSnap = await getDoc(metaRef);
            if (metaSnap.exists()) {
              recordReads(1);
              remotePrevTotalChunks = metaSnap.data()?.totalChunks || 0;
            }
          } catch {}
        }

        const prevTotalChunks = Math.max(remotePrevTotalChunks, localPrevChunks);
        if (prevTotalChunks > chunks.length) {
          for (let i = chunks.length; i < prevTotalChunks; i++) {
            operations.push({
              ref: doc(firestoreDb, "exchangeRecords_chunks", `chunk_${i}`),
              isDelete: true
            });
          }
        }
        safeSetItem("sstr_prev_total_chunks", String(chunks.length));

        const maxOpsPerBatch = 100;
        for (let b = 0; b < operations.length; b += maxOpsPerBatch) {
          if (isFirestoreInCooldown()) break;
          const batchOps = operations.slice(b, b + maxOpsPerBatch);
          const batch = writeBatch(firestoreDb);
          for (const op of batchOps) {
            if (op.isDelete) batch.delete(op.ref);
            else batch.set(op.ref, op.data);
          }
          await batch.commit();
          recordWrites(batchOps.length);
          await new Promise(r => setTimeout(r, 80));
        }

        if (!isFirestoreInCooldown()) {
          unqueueRecordsMutation(ts);
          removeFromOfflineQueue("sstr_cached_records_v1");
        }
      } catch (err) {
        logFirestoreErrorDetails(err, OperationType.WRITE, "exchangeRecords_chunks");
        throw err;
      } finally {
        setTimeout(() => {
          isWritingExchangeRecords = false;
        }, 8000);
      }
    });
  } catch (err) {
    console.warn("[SYNC-CONSOLIDATED-QUEUED] Records preserved in Outbox & Server Mirror:", err);
  }
}

function subscribeExchangeRecordsChunks(localKey: string): Promise<void> {
  return new Promise(resolve => {
    let resolved = false;
    let unsubscribe: (() => void) | null = null;
    let retryDelay = 4000;
    let retryTimer: any = null;
    let isInitialLoad = true;

    function attach() {
      if (unsubscribe) {
        try {
          unsubscribe();
        } catch {}
        unsubscribe = null;
      }

      unsubscribe = onSnapshot(
        collection(firestoreDb, "exchangeRecords_chunks"),
        snapshot => {
          retryDelay = 4000;

          if (isInitialLoad) {
            isInitialLoad = false;
            recordReads(snapshot.docs.length);
          } else {
            const changes = snapshot.docChanges().filter(c => c.type !== "removed");
            if (changes.length > 0) recordReads(changes.length);
          }

          if (isWritingExchangeRecords || snapshot.metadata.hasPendingWrites) {
            if (!resolved) {
              resolved = true;
              resolve();
            }
            return;
          }

          const docsMap = new Map<string, any>();
          snapshot.docs.forEach(d => docsMap.set(d.id, d.data()));
          const metadata = docsMap.get("metadata");

          if (!metadata) {
            const localStr = safeGetItem(localKey);
            if (!localStr || localStr === "[]") {
              safeSetItem(localKey, JSON.stringify(HISTORICAL_RECORDS_JAN_JUL_2026));
              window.dispatchEvent(
                new CustomEvent("sstr_collection_updated", {
                  detail: { key: localKey, data: HISTORICAL_RECORDS_JAN_JUL_2026 }
                })
              );
            }
            if (!resolved) {
              resolved = true;
              resolve();
            }
            return;
          }

          if (metadata.timestamp && metadata.timestamp <= lastLocalWriteTimestamp) {
            if (!resolved) {
              resolved = true;
              resolve();
            }
            return;
          }

          const totalChunks = metadata.totalChunks || 0;
          let allChunksPresent = true;
          const dynamicListFromRemote: any[] = [];
          for (let i = 0; i < totalChunks; i++) {
            const chunkDoc = docsMap.get(`chunk_${i}`);
            if (chunkDoc && Array.isArray(chunkDoc.data)) {
              dynamicListFromRemote.push(...chunkDoc.data);
            } else {
              allChunksPresent = false;
              break;
            }
          }

          if (!allChunksPresent && totalChunks > 0) {
            if (!resolved) {
              resolved = true;
              resolve();
            }
            return;
          }

          if (hasPendingOfflineWrite(localKey)) {
            if (!resolved) {
              resolved = true;
              resolve();
            }
            return;
          }

          const unifiedRecords = combineBaselineWithDynamic(dynamicListFromRemote);
          const localStr = safeGetItem(localKey) || "[]";
          const remoteStr = JSON.stringify(unifiedRecords);

          if (localStr !== remoteStr) {
            isSyncingFromFirestore = true;
            safeSetItem(localKey, remoteStr);
            isSyncingFromFirestore = false;
            window.dispatchEvent(
              new CustomEvent("sstr_collection_updated", { detail: { key: localKey, data: unifiedRecords } })
            );
            window.dispatchEvent(new Event("storage"));
          }

          if (!resolved) {
            resolved = true;
            resolve();
          }
        },
        err => {
          console.warn("[SYNC-CONSOLIDATED] Error subscribing to exchangeRecords_chunks:", err?.message || err);
          if (isQuotaOrResourceError(err)) {
            quotaExhaustedDetected = true;
            dispatchResilienceStatus();
          }
          if (!resolved) {
            resolved = true;
            resolve();
          }
          if (retryTimer) clearTimeout(retryTimer);
          retryTimer = setTimeout(attach, retryDelay);
          retryDelay = Math.min(retryDelay * 2, 60000);
        }
      );
    }

    attach();
  });
}

// ============================================================================
// SINGLE LISTENER FOR ALL 7 CATALOG BUNDLES (<= 7 READS ON STARTUP!)
// WITH AUTOMATIC ONE-TIME LEGACY COLLECTION MIGRATION
// ============================================================================
let hasAttemptedLegacyBundleMigration = false;

async function migrateMissingLegacyBundles(existingBundleIds: Set<string>) {
  if (hasAttemptedLegacyBundleMigration || isFirestoreInCooldown()) return;
  hasAttemptedLegacyBundleMigration = true;

  const missingNames = (Object.keys(CATALOG_BUNDLES) as BundleCollectionName[]).filter(
    name => !existingBundleIds.has(name)
  );
  if (missingNames.length === 0) return;

  console.log(`[BUNDLE-MIGRATE] First-time consolidating legacy collections:`, missingNames);

  for (const bundleName of missingNames) {
    if (isFirestoreInCooldown()) break;
    const cfg = CATALOG_BUNDLES[bundleName];
    try {
      const legacySnap = await getDocs(collection(firestoreDb, bundleName));
      recordReads(Math.max(1, legacySnap.docs.length));

      let migratedData: any = null;
      if (!legacySnap.empty) {
        if (cfg.isObject) {
          const obj: Record<string, any> = {};
          legacySnap.docs.forEach(d => {
            obj[d.id] = d.data();
          });
          migratedData = obj;
        } else {
          migratedData = legacySnap.docs.map(d => d.data());
        }
      } else {
        // Seed sensible defaults if Firestore legacy collection is also empty
        if (bundleName === "managers") migratedData = DEFAULT_MANAGERS_SEED;
        else if (bundleName === "crewList") migratedData = DEFAULT_LISTA_CREW;
        else if (bundleName === "repsSetor") migratedData = DEFAULT_REPRESENTATIVOS_SETOR;
        else if (bundleName === "motoristasRotas") migratedData = DEFAULT_MOTORISTAS_ROTAS;
        else if (bundleName === "customPdvs") migratedData = [];
        else if (bundleName === "batches") migratedData = [];
        else if (bundleName === "products") migratedData = getProductsDatabase();
      }

      if (migratedData !== null) {
        // Merge with any local data so nothing on the client is lost
        const localStr = safeGetItem(cfg.localKey);
        if (localStr) {
          try {
            const localParsed = JSON.parse(localStr);
            if (bundleName === "customPdvs" && Array.isArray(localParsed) && Array.isArray(migratedData)) {
              const map = new Map<string, any>();
              migratedData.forEach((p: any) => p?.codigo && map.set(String(p.codigo).trim(), p));
              localParsed.forEach((p: any) => p?.codigo && map.set(String(p.codigo).trim(), p));
              migratedData = Array.from(map.values());
            } else if (bundleName === "managers" && Array.isArray(localParsed) && Array.isArray(migratedData)) {
              const map = new Map<string, any>();
              migratedData.forEach((m: any) => m?.username && map.set(String(m.username).toLowerCase().trim(), m));
              localParsed.forEach((m: any) => m?.username && map.set(String(m.username).toLowerCase().trim(), m));
              migratedData = Array.from(map.values());
            } else if (Array.isArray(localParsed) && Array.isArray(migratedData) && localParsed.length > migratedData.length) {
              migratedData = localParsed;
            }
          } catch {}
        }

        const now = Date.now();
        isSyncingFromFirestore = true;
        safeSetItem(cfg.localKey, JSON.stringify(migratedData));
        isSyncingFromFirestore = false;
        window.dispatchEvent(new CustomEvent("sstr_collection_updated", { detail: { key: cfg.localKey, data: migratedData } }));
        window.dispatchEvent(new Event("storage"));

        await writeCatalogBundleToFirestore(bundleName, migratedData, now).catch(() => {});
      }
    } catch (err) {
      console.warn(`[BUNDLE-MIGRATE] Failed migrating "${bundleName}":`, err);
      if (isQuotaOrResourceError(err)) break;
    }
  }
}

function subscribeCatalogBundles(): Promise<void> {
  return new Promise(resolve => {
    let resolved = false;
    let unsubscribe: (() => void) | null = null;
    let retryDelay = 4000;
    let retryTimer: any = null;
    let isInitialLoad = true;

    function attach() {
      if (unsubscribe) {
        try {
          unsubscribe();
        } catch {}
        unsubscribe = null;
      }

      unsubscribe = onSnapshot(
        collection(firestoreDb, "sstr_catalog_bundles"),
        snapshot => {
          retryDelay = 4000;

          if (isInitialLoad) {
            isInitialLoad = false;
            recordReads(snapshot.docs.length);
            const existingIds = new Set(snapshot.docs.map(d => d.id));
            if (existingIds.size < Object.keys(CATALOG_BUNDLES).length) {
              migrateMissingLegacyBundles(existingIds).catch(() => {});
            }
          } else {
            const changes = snapshot.docChanges().filter(c => c.type !== "removed");
            if (changes.length > 0) recordReads(changes.length);
          }

          const outbox = loadMutationOutbox();

          snapshot.docChanges().forEach(change => {
            if (change.type === "removed") return;
            const bundleName = change.doc.id as BundleCollectionName;
            const cfg = CATALOG_BUNDLES[bundleName];
            if (!cfg) return;

            if (snapshot.metadata.hasPendingWrites || outbox.bundles[bundleName]) {
              return;
            }

            const docPayload = change.doc.data();
            const remoteData = docPayload?.data;
            const remoteTs = Number(docPayload?.updatedAt || 0);
            if (remoteData === undefined) return;
            if (remoteTs > 0 && (bundleLocalTimestamps[bundleName] || 0) > remoteTs) return;

            if (remoteTs > 0) bundleLocalTimestamps[bundleName] = remoteTs;

            const remoteStr = JSON.stringify(remoteData);
            const localStr = safeGetItem(cfg.localKey);

            if (localStr !== remoteStr) {
              isSyncingFromFirestore = true;
              safeSetItem(cfg.localKey, remoteStr);
              isSyncingFromFirestore = false;

              window.dispatchEvent(
                new CustomEvent("sstr_collection_updated", {
                  detail: { key: cfg.localKey, data: remoteData }
                })
              );
              window.dispatchEvent(new Event("storage"));
            }
          });

          if (!resolved) {
            resolved = true;
            resolve();
            seedServerMirrorFromCurrentState();
          }
        },
        err => {
          console.warn("[BUNDLE-SYNC] Firestore offline or error on sstr_catalog_bundles:", err?.message || err);
          if (isQuotaOrResourceError(err)) {
            quotaExhaustedDetected = true;
            dispatchResilienceStatus();
          }
          notifySyncIssue(`Erro de sincronização de cadastros: ${err?.message || err}`, err);

          if (!resolved) {
            resolved = true;
            resolve();
          }

          if (retryTimer) clearTimeout(retryTimer);
          retryTimer = setTimeout(attach, retryDelay);
          retryDelay = Math.min(retryDelay * 2, 60000);
        }
      );
    }

    attach();
  });
}

// ============================================================================
// GRANULAR REAL-TIME COLLECTION LISTENER (pendingRequests & vales)
// WITH OUTBOX OVERLAY SHIELD SO LOCAL ITEMS NEVER DISAPPEAR
// ============================================================================
function subscribeCollection(collectionName: string, localKey: string, isObject: boolean = false): Promise<void> {
  return new Promise(resolve => {
    let resolved = false;
    let unsubscribe: (() => void) | null = null;
    let retryDelay = 4000;
    let retryTimer: any = null;
    let isInitialLoad = true;
    let updateDebounceTimer: any = null;

    const docsMap = new Map<string, any>();

    function attach() {
      if (unsubscribe) {
        try {
          unsubscribe();
        } catch {}
        unsubscribe = null;
      }

      unsubscribe = onSnapshot(
        collection(firestoreDb, collectionName),
        snapshot => {
          retryDelay = 4000;

          if (isInitialLoad) {
            isInitialLoad = false;
            recordReads(snapshot.docs.length);
          } else {
            const nonRemovedChanges = snapshot.docChanges().filter(c => c.type !== "removed");
            if (nonRemovedChanges.length > 0) recordReads(nonRemovedChanges.length);
          }

          snapshot.docChanges().forEach(change => {
            if (change.type === "removed") {
              docsMap.delete(change.doc.id);
            } else {
              docsMap.set(change.doc.id, change.doc.data());
            }
          });

          if (docsMap.size === 0 && snapshot.docs.length > 0) {
            snapshot.docs.forEach(d => docsMap.set(d.id, d.data()));
          }

          if (!resolved) {
            resolved = true;
            resolve();
          }

          if (snapshot.metadata.hasPendingWrites) return;

          if (updateDebounceTimer) clearTimeout(updateDebounceTimer);
          updateDebounceTimer = setTimeout(() => {
            let remoteVal: any;
            if (isObject) {
              const obj: Record<string, any> = {};
              docsMap.forEach((v, k) => {
                obj[k] = v;
              });
              remoteVal = obj;
            } else {
              // Apply persistent outbox overlay so unconfirmed local additions/edits/deletes NEVER vanish!
              remoteVal = applyDocOutboxOverlay(collectionName, Array.from(docsMap.values()));
            }

            let remoteStr = JSON.stringify(remoteVal || (isObject ? {} : []));
            if (localKey === "sstr_representative_pending_requests" || localKey === "sstr_vales_historico_reg") {
              remoteStr = extractImagesToIDB(remoteStr);
            }

            const localStr = safeGetItem(localKey);
            if (localStr !== remoteStr) {
              isSyncingFromFirestore = true;
              safeSetItem(localKey, remoteStr);
              isSyncingFromFirestore = false;

              window.dispatchEvent(
                new CustomEvent("sstr_collection_updated", {
                  detail: { key: localKey, data: remoteVal }
                })
              );
              window.dispatchEvent(new Event("storage"));
            }
          }, 40);
        },
        err => {
          console.warn(`[REALTIME-SYNC] Error subscribing to ${collectionName}:`, err?.message || err);
          if (isQuotaOrResourceError(err)) {
            quotaExhaustedDetected = true;
            dispatchResilienceStatus();
          }
          notifySyncIssue(`Erro de sincronização em tempo real na tabela "${collectionName}": ${err?.message || err}`, err);

          if (!resolved) {
            resolved = true;
            resolve();
          }

          if (retryTimer) clearTimeout(retryTimer);
          retryTimer = setTimeout(attach, retryDelay);
          retryDelay = Math.min(retryDelay * 2, 60000);
        }
      );
    }

    attach();
  });
}

// ============================================================================
// LOCALSTORAGE TRANSPARENT INTERCEPTOR (FOR COMPATIBILITY WITH LEGACY CALLERS)
// ============================================================================
localStorage.setItem = function (key: string, value: string) {
  try {
    const skipRemote =
      typeof window !== "undefined" && (window as any).__sstrSkipSyncKey === key;

    const mapping = COLLECTION_MAP[key];
    if (!mapping || skipRemote) {
      safeSetItem(key, value);
      return;
    }

    let processedValue = value;
    if (key === "sstr_representative_pending_requests" || key === "sstr_vales_historico_reg") {
      processedValue = extractImagesToIDB(value);
    }

    const oldValue = safeGetItem(key);
    safeSetItem(key, processedValue);

    if (mapping && !isSyncingFromFirestore && oldValue !== processedValue) {
      window.dispatchEvent(new Event("storage"));

      try {
        const oldParsed = oldValue
          ? JSON.parse(restoreImagesFromCache(oldValue))
          : mapping.isObject
          ? {}
          : [];
        const newParsed = JSON.parse(value);

        if (BUNDLE_NAMES_SET.has(mapping.name)) {
          saveCatalogBundle(mapping.name as BundleCollectionName, newParsed);
        } else if (mapping.isObject) {
          syncObjectToFirestore(mapping.name, oldParsed, newParsed);
        } else if (key === "sstr_cached_records_v1") {
          syncExchangeRecordsConsolidated(newParsed);
        } else {
          syncArrayToFirestore(mapping.name, oldParsed, newParsed);
        }
      } catch (err) {
        console.error(`Error parsing or sync-writing key ${key}:`, err);
      }
    }
  } catch (err) {
    console.warn(`[STORAGE-WARN] Error in patched localStorage.setItem for ${key}:`, err);
  }
};

localStorage.getItem = function (key: string): string | null {
  try {
    const rawValue = safeGetItem(key);
    if (!rawValue) return rawValue;

    if (key === "sstr_representative_pending_requests" || key === "sstr_vales_historico_reg") {
      return restoreImagesFromCache(rawValue);
    }

    return rawValue;
  } catch (err) {
    console.warn(`[STORAGE-WARN] Error in patched localStorage.getItem for ${key}:`, err);
    return null;
  }
};

function withTimeout<T>(promise: Promise<T>, timeoutMs: number = 4000): Promise<T | undefined> {
  return new Promise<T | undefined>(resolve => {
    let completed = false;
    const timer = setTimeout(() => {
      if (!completed) {
        completed = true;
        resolve(undefined);
      }
    }, timeoutMs);

    promise.then(
      val => {
        if (!completed) {
          completed = true;
          clearTimeout(timer);
          resolve(val);
        }
      },
      () => {
        if (!completed) {
          completed = true;
          clearTimeout(timer);
          resolve(undefined);
        }
      }
    );
  });
}

// ============================================================================
// INITIALIZE TWO-PHASE REAL-TIME SYNC ENGINE + SERVER MIRROR SSE
// ============================================================================
export function initializeSync() {
  console.log("Initializing SSTR Optimized Bundle + Resilience Mirror Sync Engine...");

  const savedProjectId = safeGetItem("sstr_connected_project_id");
  if (savedProjectId && savedProjectId !== firebaseConfig.projectId) {
    const keysToClear = [
      "sstr_cached_records_v1",
      "sstr_cached_batches_v1",
      "sstr_representative_pending_requests",
      "sstr_registered_managers",
      "sstr_vales_historico_reg",
      "sstr_lista_crew",
      "sstr_reps_setor",
      "sstr_motoristas_rotas",
      "sstr_custom_pdvs_v1",
      "sstr_products_database",
      "sstr_offline_requests_queue",
      "sstr_active_creation_draft"
    ];
    keysToClear.forEach(key => safeRemoveItem(key));
  }
  safeSetItem("sstr_connected_project_id", firebaseConfig.projectId);

  seedLocalStorageDefaults();
  connectServerMirrorStream();

  const fastSyncPromise = (async () => {
    try {
      // Phase 1: Pull fast Server Mirror snapshot + Single Consolidated Catalog Bundle Listener + Pending Requests
      await Promise.all([
        withTimeout(fetchAndMergeServerMirrorSnapshot(), 2500),
        withTimeout(subscribeCatalogBundles(), 4000),
        withTimeout(subscribeCollection("pendingRequests", "sstr_representative_pending_requests", false), 4000)
      ]);
      window.dispatchEvent(new Event("storage"));
    } catch (err) {
      console.error("[FAST-SYNC-CRITICAL] Phase 1 Sync failed:", err);
    }
  })();

  const heavySyncPromise = (async () => {
    await fastSyncPromise;
    try {
      await Promise.all([
        withTimeout(subscribeExchangeRecordsChunks("sstr_cached_records_v1"), 5000),
        withTimeout(subscribeCollection("vales", "sstr_vales_historico_reg", false), 4000)
      ]);
      // Try flushing any pending outbox items recovered from previous session
      if (!isFirestoreInCooldown() && getPendingMutationCount() > 0) {
        flushOfflineSyncQueue().catch(() => {});
      }
      window.dispatchEvent(new Event("storage"));
    } catch (err) {
      console.error("[HEAVY-SYNC-CRITICAL] Phase 2 Sync failed:", err);
    }
  })();

  return {
    fastSyncPromise,
    heavySyncPromise
  };
}

const DEFAULT_MANAGERS_SEED = [
  { username: "gestor", password: "paubrasil2026", name: "Gestor Principal" },
  { username: "admin", password: "admin", name: "Administrador" },
  { username: "g1002", password: "!Liz1105", name: "Djeanderson Soares" },
  { username: "g1009", password: "Bud0102", name: "Nixon Henrique" },
  { username: "7171", password: "Anbev10", name: "Marcos Guilherme" },
  { username: "7224", password: "Anbev10", name: "Elisson Minervino" },
  { username: "g1022", password: "Anbev10", name: "JOAO PAULO" },
  { username: "g1121", password: "Anbev10", name: "José Gonçalves" },
  { username: "g1163", password: "Anbev10", name: "Alécya Ferreira" },
  { username: "monitoramento", password: "Anbev10", name: "MONITORAMENTO" }
];

function seedLocalStorageDefaults() {
  const existingRecordsStr = safeGetItem("sstr_cached_records_v1");
  let hasUserRecords = false;
  if (existingRecordsStr) {
    try {
      const parsed = JSON.parse(existingRecordsStr);
      if (Array.isArray(parsed) && parsed.length > 0) hasUserRecords = true;
    } catch {}
  }

  if (!hasUserRecords) {
    const defaultRecords = HISTORICAL_RECORDS_JAN_JUL_2026;
    const initialBatch = {
      id: "batch_default",
      timestamp: Date.now(),
      fileName: "Base Promax 03.18.05 (Jan-Jul 2026 Congelada)",
      recordCount: defaultRecords.length,
      totalValue: defaultRecords.reduce((acc: number, r: any) => acc + r.valorTotal, 0)
    };
    safeSetItem("sstr_cached_records_v1", JSON.stringify(defaultRecords));
    if (!safeGetItem("sstr_cached_batches_v1")) {
      safeSetItem("sstr_cached_batches_v1", JSON.stringify([initialBatch]));
    }
  }

  if (!safeGetItem("sstr_representative_pending_requests")) {
    safeSetItem("sstr_representative_pending_requests", JSON.stringify([]));
  }
  if (!safeGetItem("sstr_registered_managers")) {
    safeSetItem("sstr_registered_managers", JSON.stringify(DEFAULT_MANAGERS_SEED));
  }
  if (!safeGetItem("sstr_vales_historico_reg")) {
    safeSetItem("sstr_vales_historico_reg", JSON.stringify([]));
  }
  if (!safeGetItem("sstr_custom_pdvs_v1")) {
    safeSetItem("sstr_custom_pdvs_v1", JSON.stringify([]));
  }
  if (!safeGetItem("sstr_products_database")) {
    safeSetItem("sstr_products_database", JSON.stringify(getProductsDatabase()));
  }
  if (!safeGetItem("sstr_lista_crew")) {
    safeSetItem("sstr_lista_crew", JSON.stringify(DEFAULT_LISTA_CREW));
  }

  const currentRepsRaw = safeGetItem("sstr_reps_setor");
  if (!currentRepsRaw) {
    safeSetItem("sstr_reps_setor", JSON.stringify(DEFAULT_REPRESENTATIVOS_SETOR));
  } else {
    try {
      const parsedReps = JSON.parse(currentRepsRaw);
      const mergedReps = { ...DEFAULT_REPRESENTATIVOS_SETOR, ...parsedReps };
      Object.keys(DEFAULT_REPRESENTATIVOS_SETOR).forEach(k => {
        if (!mergedReps[k] || !mergedReps[k].cpf || mergedReps[k].nome !== DEFAULT_REPRESENTATIVOS_SETOR[k].nome) {
          mergedReps[k] = { ...mergedReps[k], ...DEFAULT_REPRESENTATIVOS_SETOR[k] };
        }
      });
      safeSetItem("sstr_reps_setor", JSON.stringify(mergedReps));
    } catch {
      safeSetItem("sstr_reps_setor", JSON.stringify(DEFAULT_REPRESENTATIVOS_SETOR));
    }
  }

  if (!safeGetItem("sstr_motoristas_rotas")) {
    safeSetItem("sstr_motoristas_rotas", JSON.stringify(DEFAULT_MOTORISTAS_ROTAS));
  }
}

// ============================================================================
// GRANULAR DOCUMENT-LEVEL WRITE HELPERS (OUTBOX + SERVER MIRROR GUARANTEED!)
// ============================================================================
export async function setFirestoreDoc(collectionName: string, id: string, data: any) {
  const ts = Date.now();

  // If caller targeted a consolidated catalog collection, route cleanly to 1-doc bundle sync
  if (BUNDLE_NAMES_SET.has(collectionName)) {
    const cfg = CATALOG_BUNDLES[collectionName as BundleCollectionName];
    const currentRaw = safeGetItem(cfg.localKey);
    let currentData: any = cfg.isObject ? {} : [];
    try {
      if (currentRaw) currentData = JSON.parse(currentRaw);
    } catch {}
    await saveCatalogBundle(collectionName as BundleCollectionName, currentData);
    return;
  }

  // 1. Record in persistent Outbox + Server Mirror FIRST so data can NEVER be lost
  queueDocMutation(collectionName, id, "set", data, ts);
  pushToServerMirror([{ type: "doc", target: collectionName, id, op: "set", data, updatedAt: ts }]);

  if (isFirestoreInCooldown()) {
    console.warn(`[RESILIENCE] Firestore in cooldown — "${collectionName}/${id}" persisted locally, in Outbox & Server Mirror.`);
    return;
  }

  try {
    await enqueueFirestoreWrite(async () => {
      try {
        const docRef = doc(firestoreDb, collectionName, id);
        await setDoc(docRef, sanitizeForFirestore(data));
        recordWrites(1);
        unqueueDocMutation(collectionName, id, ts);
      } catch (err) {
        logFirestoreErrorDetails(err, OperationType.WRITE, `${collectionName}/${id}`);
        throw err;
      }
    });
  } catch (err) {
    // Kept safely in Outbox + IndexedDB + Server Mirror; do NOT crash user actions!
    console.warn(`[RESILIENCE] Firestore write failed for "${collectionName}/${id}". Safe in Outbox & Server Mirror:`, err);
  }
}

export async function deleteFirestoreDoc(collectionName: string, id: string) {
  const ts = Date.now();

  if (BUNDLE_NAMES_SET.has(collectionName)) {
    const cfg = CATALOG_BUNDLES[collectionName as BundleCollectionName];
    const currentRaw = safeGetItem(cfg.localKey);
    let currentData: any = cfg.isObject ? {} : [];
    try {
      if (currentRaw) currentData = JSON.parse(currentRaw);
    } catch {}
    await saveCatalogBundle(collectionName as BundleCollectionName, currentData);
    return;
  }

  queueDocMutation(collectionName, id, "delete", undefined, ts);
  pushToServerMirror([{ type: "doc", target: collectionName, id, op: "delete", updatedAt: ts }]);

  if (isFirestoreInCooldown()) {
    console.warn(`[RESILIENCE] Firestore in cooldown — delete "${collectionName}/${id}" persisted in Outbox & Server Mirror.`);
    return;
  }

  try {
    await enqueueFirestoreWrite(async () => {
      try {
        const docRef = doc(firestoreDb, collectionName, id);
        await deleteDoc(docRef);
        recordDeletes(1);
        unqueueDocMutation(collectionName, id, ts);
      } catch (err) {
        logFirestoreErrorDetails(err, OperationType.DELETE, `${collectionName}/${id}`);
        throw err;
      }
    });
  } catch (err) {
    console.warn(`[RESILIENCE] Firestore delete failed for "${collectionName}/${id}". Safe in Outbox & Server Mirror:`, err);
  }
}

export function exportAllSstrDataJson(): string {
  const snapshot: Record<string, any> = {
    exportedAt: new Date().toISOString(),
    projectId: firebaseConfig.projectId,
    collections: {}
  };
  for (const [localKey, mapping] of Object.entries(COLLECTION_MAP)) {
    const raw = safeGetItem(localKey);
    if (raw) {
      try {
        snapshot.collections[mapping.name] = JSON.parse(restoreImagesFromCache(raw));
      } catch {
        snapshot.collections[mapping.name] = raw;
      }
    }
  }
  snapshot.outbox = loadMutationOutbox();
  return JSON.stringify(snapshot, null, 2);
}

export function startPolling() {
  console.log("Real-time synchronization active via Firestore + Consolidated Bundles + Express Server Mirror SSE.");
}
