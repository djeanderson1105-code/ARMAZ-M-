import React, { createContext, useContext, useState, useEffect, ReactNode, useCallback, useRef } from "react";
import {
  PendingRequest,
  ExchangeRecord,
  ImportBatch,
  CrewMember,
  PdvInfo,
  DEFAULT_LISTA_CREW,
  DEFAULT_REPRESENTATIVOS_SETOR,
  DEFAULT_MOTORISTAS_ROTAS
} from "../types";
import { ValeEntry } from "../components/ValesHistoryDashboard";
import {
  safeGetItem,
  safeSetItem,
  setFirestoreDoc,
  deleteFirestoreDoc,
  initializeSync,
  syncExchangeRecordsConsolidated,
  saveCatalogBundle
} from "../utils/apiSync";
import { restoreImagesFromCache } from "../utils/indexedDbCache";
import { getProductsDatabase, setProductsCache, ProductInfo } from "../data/products";
import { normalizePdvInfo, clearPdvCache } from "../data/pdvData";
import {
  HISTORICAL_RECORDS_JAN_JUL_2026,
  combineBaselineWithDynamic
} from "../data/historicalRecordsJul2026";
import {
  combineShortagesWithDynamic,
  combineValesWithDynamic
} from "../data/historicalShortages2026";

export interface SstrDataContextType {
  // Collections State
  pendingRequests: PendingRequest[];
  records: ExchangeRecord[];
  batches: ImportBatch[];
  managers: any[];
  crewList: CrewMember[];
  repsList: Record<string, any>;
  motoristasList: Record<string, any>;
  vales: ValeEntry[];
  products: ProductInfo[];
  customPdvs: PdvInfo[];
  shiftMode: "dia" | "noite";
  setShiftMode: (mode: "dia" | "noite") => void;

  // Status flags
  isInitialLoading: boolean;
  isHeavyLoading: boolean;

  // Granular mutation actions
  savePendingRequest: (req: PendingRequest) => Promise<void>;
  deletePendingRequest: (requestId: string) => Promise<void>;
  saveValeEntry: (vale: ValeEntry) => Promise<void>;
  deleteValeEntry: (valeId: string) => Promise<void>;
  saveManager: (manager: any) => Promise<void>;
  deleteManager: (username: string) => Promise<void>;
  saveCrewMember: (crew: CrewMember) => Promise<void>;
  deleteCrewMember: (id: string) => Promise<void>;
  saveRepsSetor: (key: string, data: any) => Promise<void>;
  deleteRepsSetor: (key: string) => Promise<void>;
  saveMotoristaRota: (key: string, data: any) => Promise<void>;
  deleteMotoristaRota: (key: string) => Promise<void>;
  saveCustomPdv: (pdv: PdvInfo, replaceOldCodigo?: string) => Promise<void>;
  saveCustomPdvsBulk: (pdvs: PdvInfo[]) => Promise<number>;
  deleteCustomPdv: (codigo: string) => Promise<void>;
  saveProductsList: (products: ProductInfo[]) => Promise<void>;
  saveRecordsAndBatches: (
    newRecords: ExchangeRecord[],
    newBatches: ImportBatch[],
    mode?: "append" | "overwrite"
  ) => Promise<void>;

  // Refetch helpers
  refreshData: () => void;
}

const SstrDataContext = createContext<SstrDataContextType | undefined>(undefined);

const DEFAULT_MANAGERS = [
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

const normalizeManagerUsername = (username: any) => String(username || "").toLowerCase().trim().replace(/^@+/, "");

export const SstrDataProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const [pendingRequests, setPendingRequests] = useState<PendingRequest[]>([]);
  const [records, setRecords] = useState<ExchangeRecord[]>([]);
  const [batches, setBatches] = useState<ImportBatch[]>([]);
  const [managers, setManagers] = useState<any[]>([]);
  const [crewList, setCrewList] = useState<CrewMember[]>([]);
  const [repsList, setRepsList] = useState<Record<string, any>>({});
  const [motoristasList, setMotoristasList] = useState<Record<string, any>>({});
  const [vales, setVales] = useState<ValeEntry[]>([]);
  const [products, setProducts] = useState<ProductInfo[]>([]);
  const [customPdvs, setCustomPdvs] = useState<PdvInfo[]>([]);
  const [shiftMode, setShiftModeState] = useState<"dia" | "noite">(() => {
    return (safeGetItem("sstr_shift_mode") as "dia" | "noite") || "dia";
  });

  // Always up-to-date refs to avoid React batching stale closures on rapid sequential writes
  const pendingRequestsRef = useRef<PendingRequest[]>([]);
  const valesRef = useRef<ValeEntry[]>([]);
  const managersRef = useRef<any[]>([]);
  const crewRef = useRef<CrewMember[]>([]);
  const repsRef = useRef<Record<string, any>>({});
  const motoristasRef = useRef<Record<string, any>>({});
  const customPdvsRef = useRef<PdvInfo[]>([]);
  const recordsRef = useRef<ExchangeRecord[]>([]);
  const batchesRef = useRef<ImportBatch[]>([]);

  const setShiftMode = (mode: "dia" | "noite") => {
    setShiftModeState(mode);
    safeSetItem("sstr_shift_mode", mode);
  };

  const [isInitialLoading, setIsInitialLoading] = useState(true);
  const [isHeavyLoading, setIsHeavyLoading] = useState(true);

  const readLocal = useCallback((key: string, fallback: any) => {
    try {
      const val = safeGetItem(key);
      if (!val) return fallback;
      if (key === "sstr_representative_pending_requests" || key === "sstr_vales_historico_reg") {
        const restored = restoreImagesFromCache(val);
        return JSON.parse(restored);
      }
      return JSON.parse(val);
    } catch {
      return fallback;
    }
  }, []);

  const hydratePendingRequestsSlice = useCallback(
    (data?: any[]) => {
      const raw = data !== undefined ? data : readLocal("sstr_representative_pending_requests", []);
      const unified = combineShortagesWithDynamic(Array.isArray(raw) ? raw : []);
      pendingRequestsRef.current = unified;
      setPendingRequests(unified);
    },
    [readLocal]
  );

  const hydrateRecordsSlice = useCallback(
    (data?: any[]) => {
      const raw = data !== undefined ? data : readLocal("sstr_cached_records_v1", []);
      const unified = combineBaselineWithDynamic(Array.isArray(raw) ? raw : []);
      recordsRef.current = unified;
      setRecords(unified);
    },
    [readLocal]
  );

  const hydrateBatchesSlice = useCallback(
    (data?: any[]) => {
      const raw = data !== undefined ? data : readLocal("sstr_cached_batches_v1", []);
      if (!Array.isArray(raw) || raw.length === 0) {
        const defaultBatch: ImportBatch = {
          id: "batch_default_hist",
          timestamp: Date.now(),
          fileName: "Base Promax 03.18.05 (Jan-Jul 2026 Congelada)",
          recordCount: HISTORICAL_RECORDS_JAN_JUL_2026.length,
          totalValue: HISTORICAL_RECORDS_JAN_JUL_2026.reduce((acc, r) => acc + (r.valorTotal || 0), 0)
        };
        batchesRef.current = [defaultBatch];
        setBatches([defaultBatch]);
      } else {
        batchesRef.current = raw;
        setBatches(raw);
      }
    },
    [readLocal]
  );

  const hydrateManagersSlice = useCallback(
    (data?: any[]) => {
      const raw = data !== undefined ? data : readLocal("sstr_registered_managers", DEFAULT_MANAGERS);
      const mgrMap = new Map<string, any>();
      DEFAULT_MANAGERS.forEach(m => {
        const norm = normalizeManagerUsername(m.username);
        if (norm) mgrMap.set(norm, { ...m, username: norm });
      });
      if (Array.isArray(raw)) {
        raw.forEach(m => {
          const norm = normalizeManagerUsername(m.username || m.id);
          if (norm) mgrMap.set(norm, { ...m, username: norm });
        });
      }
      const list = Array.from(mgrMap.values());
      managersRef.current = list;
      setManagers(list);
    },
    [readLocal]
  );

  const hydrateCrewSlice = useCallback(
    (data?: any[]) => {
      const raw = data !== undefined ? data : readLocal("sstr_lista_crew", DEFAULT_LISTA_CREW);
      const list = Array.isArray(raw) && raw.length > 0 ? raw : DEFAULT_LISTA_CREW;
      crewRef.current = list;
      setCrewList(list);
    },
    [readLocal]
  );

  const hydrateRepsSlice = useCallback(
    (data?: any) => {
      const raw = data !== undefined ? data : readLocal("sstr_reps_setor", DEFAULT_REPRESENTATIVOS_SETOR);
      const merged: Record<string, any> = { ...DEFAULT_REPRESENTATIVOS_SETOR, ...(raw || {}) };
      Object.keys(DEFAULT_REPRESENTATIVOS_SETOR).forEach(k => {
        if (!merged[k] || !merged[k].cpf || merged[k].nome !== DEFAULT_REPRESENTATIVOS_SETOR[k].nome) {
          merged[k] = { ...merged[k], ...DEFAULT_REPRESENTATIVOS_SETOR[k] };
        }
      });
      repsRef.current = merged;
      setRepsList(merged);
    },
    [readLocal]
  );

  const hydrateMotoristasSlice = useCallback(
    (data?: any) => {
      const raw = data !== undefined ? data : readLocal("sstr_motoristas_rotas", DEFAULT_MOTORISTAS_ROTAS);
      const obj = raw && typeof raw === "object" ? raw : DEFAULT_MOTORISTAS_ROTAS;
      motoristasRef.current = obj;
      setMotoristasList(obj);
    },
    [readLocal]
  );

  const hydrateValesSlice = useCallback(
    (data?: any[]) => {
      const raw = data !== undefined ? data : readLocal("sstr_vales_historico_reg", []);
      const unified = combineValesWithDynamic(Array.isArray(raw) ? raw : []);
      valesRef.current = unified;
      setVales(unified);
    },
    [readLocal]
  );

  const hydrateProductsSlice = useCallback(
    (data?: any[]) => {
      const raw = data !== undefined ? data : readLocal("sstr_products_database", getProductsDatabase());
      setProducts(Array.isArray(raw) ? raw : getProductsDatabase());
    },
    [readLocal]
  );

  const hydrateCustomPdvsSlice = useCallback(
    (data?: any[]) => {
      const raw = data !== undefined ? data : readLocal("sstr_custom_pdvs_v1", []);
      const list = Array.isArray(raw) ? raw.map(normalizePdvInfo) : [];
      customPdvsRef.current = list;
      setCustomPdvs(list);
      clearPdvCache();
    },
    [readLocal]
  );

  const hydrateSliceByKey = useCallback(
    (key: string, data?: any) => {
      switch (key) {
        case "sstr_representative_pending_requests":
          hydratePendingRequestsSlice(data);
          break;
        case "sstr_cached_records_v1":
          hydrateRecordsSlice(data);
          break;
        case "sstr_cached_batches_v1":
          hydrateBatchesSlice(data);
          break;
        case "sstr_registered_managers":
          hydrateManagersSlice(data);
          break;
        case "sstr_lista_crew":
          hydrateCrewSlice(data);
          break;
        case "sstr_reps_setor":
          hydrateRepsSlice(data);
          break;
        case "sstr_motoristas_rotas":
          hydrateMotoristasSlice(data);
          break;
        case "sstr_vales_historico_reg":
          hydrateValesSlice(data);
          break;
        case "sstr_products_database":
          hydrateProductsSlice(data);
          break;
        case "sstr_custom_pdvs_v1":
          hydrateCustomPdvsSlice(data);
          break;
        default:
          break;
      }
    },
    [
      hydratePendingRequestsSlice,
      hydrateRecordsSlice,
      hydrateBatchesSlice,
      hydrateManagersSlice,
      hydrateCrewSlice,
      hydrateRepsSlice,
      hydrateMotoristasSlice,
      hydrateValesSlice,
      hydrateProductsSlice,
      hydrateCustomPdvsSlice
    ]
  );

  const hydrateFromLocalStorage = useCallback(() => {
    hydratePendingRequestsSlice();
    hydrateRecordsSlice();
    hydrateBatchesSlice();
    hydrateManagersSlice();
    hydrateCrewSlice();
    hydrateRepsSlice();
    hydrateMotoristasSlice();
    hydrateValesSlice();
    hydrateProductsSlice();
    hydrateCustomPdvsSlice();
  }, [
    hydratePendingRequestsSlice,
    hydrateRecordsSlice,
    hydrateBatchesSlice,
    hydrateManagersSlice,
    hydrateCrewSlice,
    hydrateRepsSlice,
    hydrateMotoristasSlice,
    hydrateValesSlice,
    hydrateProductsSlice,
    hydrateCustomPdvsSlice
  ]);

  useEffect(() => {
    hydrateFromLocalStorage();

    const handleCollectionUpdate = (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      if (detail && detail.key) {
        hydrateSliceByKey(detail.key, detail.data);
      }
    };

    const handleStorageEvent = (e: StorageEvent) => {
      if (e.key) {
        hydrateSliceByKey(e.key);
      } else {
        hydrateFromLocalStorage();
      }
    };

    window.addEventListener("sstr_collection_updated", handleCollectionUpdate);
    window.addEventListener("storage", handleStorageEvent);

    const { fastSyncPromise, heavySyncPromise } = initializeSync();

    fastSyncPromise
      .then(() => setIsInitialLoading(false))
      .catch(() => setIsInitialLoading(false));

    heavySyncPromise
      .then(() => setIsHeavyLoading(false))
      .catch(() => setIsHeavyLoading(false));

    return () => {
      window.removeEventListener("sstr_collection_updated", handleCollectionUpdate);
      window.removeEventListener("storage", handleStorageEvent);
    };
  }, [hydrateFromLocalStorage, hydrateSliceByKey]);

  // =========================================================================
  // DURABLE GRANULAR MUTATIONS (OUTBOX + SERVER MIRROR + FIRESTORE)
  // =========================================================================
  const savePendingRequest = async (req: PendingRequest) => {
    const prev = pendingRequestsRef.current;
    const idx = prev.findIndex(r => r.id === req.id);
    const updated = idx >= 0 ? prev.map((r, i) => (i === idx ? req : r)) : [req, ...prev];
    pendingRequestsRef.current = updated;
    setPendingRequests(updated);
    safeSetItem("sstr_representative_pending_requests", JSON.stringify(updated));
    await setFirestoreDoc("pendingRequests", req.id, req);
  };

  const deletePendingRequest = async (requestId: string) => {
    const updated = pendingRequestsRef.current.filter(r => r.id !== requestId);
    pendingRequestsRef.current = updated;
    setPendingRequests(updated);
    safeSetItem("sstr_representative_pending_requests", JSON.stringify(updated));
    await deleteFirestoreDoc("pendingRequests", requestId);
  };

  const saveValeEntry = async (vale: ValeEntry) => {
    const prev = valesRef.current;
    const idx = prev.findIndex(v => v.id === vale.id);
    const updated = idx >= 0 ? prev.map((v, i) => (i === idx ? vale : v)) : [vale, ...prev];
    valesRef.current = updated;
    setVales(updated);
    safeSetItem("sstr_vales_historico_reg", JSON.stringify(updated));
    await setFirestoreDoc("vales", vale.id, vale);
  };

  const deleteValeEntry = async (valeId: string) => {
    const updated = valesRef.current.filter(v => v.id !== valeId);
    valesRef.current = updated;
    setVales(updated);
    safeSetItem("sstr_vales_historico_reg", JSON.stringify(updated));
    await deleteFirestoreDoc("vales", valeId);
  };

  const saveManager = async (manager: any) => {
    const key = normalizeManagerUsername(manager.username || manager.id);
    const normalizedManager = { ...manager, username: key };
    const updated = [
      ...managersRef.current.filter(m => normalizeManagerUsername(m.username || m.id) !== key),
      normalizedManager
    ];
    managersRef.current = updated;
    setManagers(updated);
    await saveCatalogBundle("managers", updated);
  };

  const deleteManager = async (username: string) => {
    const key = normalizeManagerUsername(username);
    const updated = managersRef.current.filter(m => normalizeManagerUsername(m.username || m.id) !== key);
    managersRef.current = updated;
    setManagers(updated);
    await saveCatalogBundle("managers", updated);
  };

  const saveCrewMember = async (crew: CrewMember) => {
    const key = crew.cpf || (crew as any).id || crew.nome;
    const updated = [...crewRef.current.filter(c => (c.cpf || (c as any).id || c.nome) !== key), crew];
    crewRef.current = updated;
    setCrewList(updated);
    await saveCatalogBundle("crewList", updated);
  };

  const deleteCrewMember = async (id: string) => {
    const updated = crewRef.current.filter(c => (c.cpf || (c as any).id || c.nome) !== id);
    crewRef.current = updated;
    setCrewList(updated);
    await saveCatalogBundle("crewList", updated);
  };

  const saveRepsSetor = async (key: string, data: any) => {
    const updated = { ...repsRef.current, [key]: data };
    repsRef.current = updated;
    setRepsList(updated);
    await saveCatalogBundle("repsSetor", updated);
  };

  const deleteRepsSetor = async (key: string) => {
    const updated = { ...repsRef.current };
    delete updated[key];
    repsRef.current = updated;
    setRepsList(updated);
    await saveCatalogBundle("repsSetor", updated);
  };

  const saveMotoristaRota = async (key: string, data: any) => {
    const updated = { ...motoristasRef.current, [key]: data };
    motoristasRef.current = updated;
    setMotoristasList(updated);
    await saveCatalogBundle("motoristasRotas", updated);
  };

  const deleteMotoristaRota = async (key: string) => {
    const updated = { ...motoristasRef.current };
    delete updated[key];
    motoristasRef.current = updated;
    setMotoristasList(updated);
    await saveCatalogBundle("motoristasRotas", updated);
  };

  const saveCustomPdv = async (pdv: PdvInfo, replaceOldCodigo?: string) => {
    const normalized = normalizePdvInfo(pdv);
    const filtered = customPdvsRef.current.filter(p => {
      const code = String(p.codigo || "").trim();
      return code !== normalized.codigo && (!replaceOldCodigo || code !== replaceOldCodigo.trim());
    });
    const updated = [...filtered, normalized];
    customPdvsRef.current = updated;
    setCustomPdvs(updated);
    clearPdvCache();
    await saveCatalogBundle("customPdvs", updated);
  };

  const saveCustomPdvsBulk = async (pdvs: PdvInfo[]): Promise<number> => {
    const map = new Map<string, PdvInfo>();
    customPdvsRef.current.forEach(p => {
      if (p && p.codigo) map.set(String(p.codigo).trim(), normalizePdvInfo(p));
    });
    let count = 0;
    pdvs.forEach(pdv => {
      const normalized = normalizePdvInfo(pdv);
      if (!normalized.codigo || !normalized.razaoSocial || !normalized.nomeFantasia || !normalized.municipio) return;
      map.set(normalized.codigo, normalized);
      count++;
    });
    const updated = Array.from(map.values());
    customPdvsRef.current = updated;
    setCustomPdvs(updated);
    clearPdvCache();
    await saveCatalogBundle("customPdvs", updated);
    return count;
  };

  const deleteCustomPdv = async (codigo: string) => {
    const cleanCode = String(codigo || "").trim();
    const updated = customPdvsRef.current.filter(p => String(p.codigo || "").trim() !== cleanCode);
    customPdvsRef.current = updated;
    setCustomPdvs(updated);
    clearPdvCache();
    await saveCatalogBundle("customPdvs", updated);
  };

  const saveProductsList = async (newList: ProductInfo[]) => {
    setProductsCache(newList);
    setProducts(newList);
    await saveCatalogBundle("products", newList);
  };

  const saveRecordsAndBatches = async (
    newRecords: ExchangeRecord[],
    newBatches: ImportBatch[],
    mode: "append" | "overwrite" = "append"
  ) => {
    const finalRecs = mode === "overwrite" ? newRecords : [...recordsRef.current, ...newRecords];
    const finalBatches = mode === "overwrite" ? newBatches : [...batchesRef.current, ...newBatches];

    recordsRef.current = finalRecs;
    batchesRef.current = finalBatches;
    setRecords(finalRecs);
    setBatches(finalBatches);

    safeSetItem("sstr_cached_records_v1", JSON.stringify(finalRecs));
    await saveCatalogBundle("batches", finalBatches);
    await syncExchangeRecordsConsolidated(finalRecs);
  };

  const refreshData = () => {
    hydrateFromLocalStorage();
  };

  return (
    <SstrDataContext.Provider
      value={{
        pendingRequests,
        records,
        batches,
        managers,
        crewList,
        repsList,
        motoristasList,
        vales,
        products,
        customPdvs,
        shiftMode,
        setShiftMode,
        isInitialLoading,
        isHeavyLoading,
        savePendingRequest,
        deletePendingRequest,
        saveValeEntry,
        deleteValeEntry,
        saveManager,
        deleteManager,
        saveCrewMember,
        deleteCrewMember,
        saveRepsSetor,
        deleteRepsSetor,
        saveMotoristaRota,
        deleteMotoristaRota,
        saveCustomPdv,
        saveCustomPdvsBulk,
        deleteCustomPdv,
        saveProductsList,
        saveRecordsAndBatches,
        refreshData
      }}
    >
      {children}
    </SstrDataContext.Provider>
  );
};

export const useSstrData = (): SstrDataContextType => {
  const context = useContext(SstrDataContext);
  if (!context) {
    throw new Error("useSstrData must be used within an SstrDataProvider");
  }
  return context;
};
