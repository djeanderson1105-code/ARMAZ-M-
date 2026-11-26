import React, { useState, useEffect } from "react";
import { safeSetItem, syncExchangeRecordsConsolidated, syncArrayToFirestore } from "../utils/apiSync";
import { useSstrData } from "../context/SstrDataContext";
import { isFaltaOrInversaoReq, isInversaoOrSwapReq } from "../types";
import * as XLSX from "xlsx";
import { parseProductExcel, recalculateAllRecordsWithProducts } from "../utils/productExcelImport";
import { calculateItemValue } from "../data/products";
import { 
  UserPlus, 
  Shield, 
  Trash2, 
  Key, 
  Users, 
  AlertCircle, 
  CheckCircle,
  Search,
  UserCheck,
  PlusCircle,
  Briefcase,
  MapPin,
  X,
  Database,
  Download,
  Calendar,
  RefreshCw,
  Camera,
  FileText,
  Printer,
  Plus,
  Upload,
  Pencil,
  Store
} from "lucide-react";
import { 
  getListaCrew, 
  getRepresentativosSetor, 
  getMotoristasRotas,
  clearMotoristasRotasCache,
  clearRepresentativosCache,
  CrewMember, 
  RepresentativeInfo,
  RouteDriverInfo,
  PendingRequest,
  RequestItem
} from "../types";
import { PRODUCT_DATABASE, ProductInfo, calculateHectolitros, calculateItemHL, getProductsDatabase, clearProductsCache, setProductsCache, extractFatorFromDescricao } from "../data/products";
import { getPdvDatabase, clearPdvCache } from "../data/pdvData";

interface ManagerUser {
  username: string;
  password: string;
  name: string;
}

interface ManagersTabProps {
  initialSubTabRequest?: {
    subTab: "gestores" | "crew" | "rns" | "rotas" | "otimizacao" | "pdvs" | "produtos";
    prefillNb?: string;
    ts: number;
  } | null;
}

export default function ManagersTab({ initialSubTabRequest }: ManagersTabProps = {}) {
  const { 
    pendingRequests, 
    savePendingRequest, 
    saveProductsList,
    crewList, 
    saveCrewMember, 
    deleteCrewMember,
    repsList, 
    saveRepsSetor,
    deleteRepsSetor,
    motoristasList: motoristasRotasList, 
    saveMotoristaRota,
    deleteMotoristaRota,
    managers, 
    saveManager, 
    deleteManager,
    vales,
    saveValeEntry,
    records,
    customPdvs,
    saveCustomPdv,
    saveCustomPdvsBulk,
    deleteCustomPdv
  } = useSstrData();
  const requests = pendingRequests;
  const [activeSubTab, setActiveSubTab] = useState<"gestores" | "crew" | "rns" | "rotas" | "otimizacao" | "pdvs" | "produtos">(
    initialSubTabRequest?.subTab || "gestores"
  );

  // PDV States
  const [pdvCode, setPdvCode] = useState("");
  const [pdvDocumento, setPdvDocumento] = useState("");
  const [pdvRazaoSocial, setPdvRazaoSocial] = useState("");
  const [pdvNomeFantasia, setPdvNomeFantasia] = useState("");
  const [pdvEndereco, setPdvEndereco] = useState("");
  const [pdvComplemento, setPdvComplemento] = useState("");
  const [pdvBairro, setPdvBairro] = useState("");
  const [pdvMunicipio, setPdvMunicipio] = useState("");
  const [pdvUf, setPdvUf] = useState("PB");
  const [pdvCep, setPdvCep] = useState("");
  const [searchPdv, setSearchPdv] = useState("");
  const [pdvDb, setPdvDb] = useState<Record<string, any>>({});
  const [customPdvKeys, setCustomPdvKeys] = useState<Set<string>>(new Set());
  const [dragActive, setDragActive] = useState(false);

  // Approved Replacements Mirror States
  const [searchEspelho, setSearchEspelho] = useState("");
  const [filterEspelhoDate, setFilterEspelhoDate] = useState(() => {
    return new Date().toLocaleDateString("pt-BR");
  });
  const [isPrintingEspelho, setIsPrintingEspelho] = useState(false);

  // Storage Stats (calculated on tab focus)
  const [storageReport, setStorageReport] = useState({
    limitPercent: 0,
    usedKb: 0,
    requestsCount: 0,
    requestsWithImagesCount: 0,
    valesCount: 0,
    recordsCount: 0,
    batchesCount: 0,
  });

  // Annual Export and Purge Workflow States
  const [backupDone, setBackupDone] = useState(false);
  const [confirmCheckbox, setConfirmCheckbox] = useState(false);
  const [confirmInputText, setConfirmInputText] = useState("");

  // Request creation states
  const [reqSetor, setReqSetor] = useState("");
  const [reqMotorista, setReqMotorista] = useState("");
  const [reqAjudante1, setReqAjudante1] = useState("");
  const [reqAjudante2, setReqAjudante2] = useState("");
  const [reqNf, setReqNf] = useState("");
  const [reqNb, setReqNb] = useState("");
  const [reqMapa, setReqMapa] = useState("");
  const [reqDataEntrega, setReqDataEntrega] = useState("");
  const [reqMotiveType, setReqMotiveType] = useState<string>("Produto Avariado");
  const [reqMotiveText, setReqMotiveText] = useState("");
  const [reqFotoUrl, setReqFotoUrl] = useState("");
  const [reqObservacao, setReqObservacao] = useState("");
  
  // Single item entry states
  const [reqItem, setReqItem] = useState("");
  const [reqQuantidade, setReqQuantidade] = useState("");
  const [reqUnidade, setReqUnidade] = useState<"sku" | "und">("sku");
  const [showItemSuggestions, setShowItemSuggestions] = useState(false);

  // Inversion fields
  const [reqInversaoIr, setReqInversaoIr] = useState("");
  const [reqInversaoRecolher, setReqInversaoRecolher] = useState("");
  const [reqInversaoIrQtd, setReqInversaoIrQtd] = useState("");
  const [reqInversaoRecolherQtd, setReqInversaoRecolherQtd] = useState("");
  const [showIrSuggestions, setShowIrSuggestions] = useState(false);
  const [showRecolherSuggestions, setShowRecolherSuggestions] = useState(false);

  // Draft items list
  const [reqDraftItems, setReqDraftItems] = useState<any[]>([]);

  // Filtered lists for suggestions inside Manager Request form
  const itemSuggestions = React.useMemo(() => {
    const q = reqItem.trim().toLowerCase();
    if (!q) {
      return PRODUCT_DATABASE.slice(0, 10);
    }
    return PRODUCT_DATABASE.filter(
      p => p.codigo.toLowerCase().includes(q) || p.descricao.toLowerCase().includes(q)
    ).slice(0, 10);
  }, [reqItem]);

  const irSuggestions = React.useMemo(() => {
    const q = reqInversaoIr.trim().toLowerCase();
    if (!q) {
      return PRODUCT_DATABASE.slice(0, 10);
    }
    return PRODUCT_DATABASE.filter(
      p => p.codigo.toLowerCase().includes(q) || p.descricao.toLowerCase().includes(q)
    ).slice(0, 10);
  }, [reqInversaoIr]);

  const recolherSuggestions = React.useMemo(() => {
    const q = reqInversaoRecolher.trim().toLowerCase();
    if (!q) {
      return PRODUCT_DATABASE.slice(0, 10);
    }
    return PRODUCT_DATABASE.filter(
      p => p.codigo.toLowerCase().includes(q) || p.descricao.toLowerCase().includes(q)
    ).slice(0, 10);
  }, [reqInversaoRecolher]);

  const handleAddReqDraftItem = () => {
    setError(null);
    if (reqMotiveType === "Inversão") {
      if (!reqInversaoIr.trim() || !reqInversaoRecolher.trim()) {
        setError("Especifique o Produto que deve ir e o Produto que deve ser recolhido para Inversão.");
        return;
      }
      const qty = parseInt(reqInversaoIrQtd) || parseInt(reqQuantidade) || 1;
      const irQtd = parseInt(reqInversaoIrQtd) || qty;
      const recolherQtd = parseInt(reqInversaoRecolherQtd) || qty;
      const um = reqUnidade === "und" ? "und" : "cx";
      const unitLabel = um === "und" ? "un" : "sku";

      // try to locate code
      const prodCode = reqItem.trim() || (reqInversaoIr.match(/^#?(\d+)/)?.[1]) || "INVERSÃO";
      const productDef = PRODUCT_DATABASE.find(p => p.codigo === prodCode || p.codigo === prodCode.replace(/^0+/, ""));
      const factor = productDef?.fatorHecto || 0.0800;
      const calculatedHl = Number((qty * factor).toFixed(4));

      const newItem = {
        id: `req_draft_${Date.now()}_${Math.random()}`,
        itemCode: prodCode,
        itemDesc: productDef ? productDef.descricao : `Inversão: ${reqInversaoIr.trim()} 🔄 ${reqInversaoRecolher.trim()}`,
        quantidade: qty,
        unidadeMedida: um,
        motivo: "Inversão",
        fatorHecto: factor,
        hectolitros: calculatedHl,
        produtoAhEnviar: `${reqInversaoIr.trim()} (Qtd: ${irQtd} ${unitLabel})`,
        produtoARecolher: `${reqInversaoRecolher.trim()} (Qtd: ${recolherQtd} ${unitLabel})`
      };

      setReqDraftItems([...reqDraftItems, newItem]);
      
      // Clear item fields
      setReqInversaoIr("");
      setReqInversaoRecolher("");
      setReqInversaoIrQtd("");
      setReqInversaoRecolherQtd("");
      setReqItem("");
      setReqQuantidade("");
    } else {
      if (!reqItem.trim()) {
        setError("Por favor, digite ou selecione um código SKU de produto.");
        return;
      }
      const qty = parseInt(reqQuantidade);
      if (isNaN(qty) || qty <= 0) {
        setError("A quantidade deve ser maior do que zero.");
        return;
      }

      const productDef = PRODUCT_DATABASE.find(p => p.codigo === reqItem.trim());
      if (!productDef) {
        setError(`Produto com código "${reqItem.trim()}" não encontrado.`);
        return;
      }

      const factor = productDef?.fatorHecto || 0.0800;
      const calculatedHl = productDef ? calculateItemHL({
        codigo: productDef.codigo,
        quantidade: qty,
        unidadeMedida: "un",
        fatorEmbalagem: productDef.fator,
        fatorHecto: productDef.fatorHecto,
        descricao: productDef.descricao
      }) : 0;

      let finalMotive = reqMotiveType;
      if (reqMotiveType === "Falta de SKU Completo") {
        finalMotive = reqMotiveText.trim() ? `Falta de SKU Completo - ${reqMotiveText.trim()}` : "Falta de SKU Completo";
      } else if (reqMotiveType === "Falta no SKU") {
        finalMotive = reqMotiveText.trim() ? `Falta no SKU - ${reqMotiveText.trim()}` : "Falta no SKU";
      } else if (reqMotiveType === "Outros") {
        finalMotive = reqMotiveText.trim() || "Outros";
      } else {
        finalMotive = reqMotiveText.trim() ? `${reqMotiveType} - ${reqMotiveText.trim()}` : reqMotiveType;
      }

      const newItem = {
        id: `req_draft_${Date.now()}_${Math.random()}`,
        itemCode: productDef.codigo,
        itemDesc: productDef.descricao,
        quantidade: qty,
        motivo: finalMotive,
        fatorHecto: factor,
        hectolitros: calculatedHl
      };

      setReqDraftItems([...reqDraftItems, newItem]);
      
      // Clear fields
      setReqItem("");
      setReqQuantidade("");
    }
  };

  const handleRemoveReqDraftItem = (id: string) => {
    setReqDraftItems(reqDraftItems.filter(item => item.id !== id));
  };

  const handleCreateRequestSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);

    if (!reqSetor) {
      setError("Selecione o Setor / RN para o qual deseja criar a solicitação.");
      return;
    }

    if (!reqNf.trim()) {
      setError("A Nota Fiscal (NF) é obrigatória.");
      return;
    }

    const isFaltaSkuCompleto = reqMotiveType === "Falta de SKU Completo";
    if (!reqFotoUrl && !isFaltaSkuCompleto) {
      setError("É obrigatório tirar foto ou anexar comprovante, exceto para solicitações de Falta de SKU Completo.");
      return;
    }

    // Check if Map or NB are empty when Lack/Inversion
    const isLackOrInversion = reqMotiveType === "Inversão" || reqMotiveType.includes("Falta");
    if (isLackOrInversion) {
      if (!reqMapa.trim()) {
        setError("O número do Mapa de Carga é obrigatório para falta ou inversão.");
        return;
      }
      if (!reqNb.trim()) {
        setError("O código do cliente (NB) é obrigatório para falta ou inversão.");
        return;
      }
    }

    let finalDrafts = [...reqDraftItems];
    // Auto-add current input if list is empty and user has filled out fields
    if (finalDrafts.length === 0) {
      if (reqMotiveType === "Inversão") {
        if (!reqInversaoIr.trim() || !reqInversaoRecolher.trim()) {
          setError("Sua lista de itens está vazia. Adicione o item à lista ou complete os campos de Inversão.");
          return;
        }
        const qty = parseInt(reqInversaoIrQtd) || parseInt(reqQuantidade) || 1;
        const irQtd = parseInt(reqInversaoIrQtd) || qty;
        const recolherQtd = parseInt(reqInversaoRecolherQtd) || qty;
        const um = reqUnidade === "und" ? "und" : "cx";
        const unitLabel = um === "und" ? "un" : "sku";
        const prodCode = reqItem.trim() || (reqInversaoIr.match(/^#?(\d+)/)?.[1]) || "INVERSÃO";
        const productDef = PRODUCT_DATABASE.find(p => p.codigo === prodCode || p.codigo === prodCode.replace(/^0+/, ""));
        const factor = productDef?.fatorHecto || 0.0800;
        const calculatedHl = Number((qty * factor).toFixed(4));

        finalDrafts.push({
          id: `req_draft_${Date.now()}`,
          itemCode: prodCode,
          itemDesc: productDef ? productDef.descricao : `Inversão: ${reqInversaoIr.trim()} 🔄 ${reqInversaoRecolher.trim()}`,
          quantidade: qty,
          unidadeMedida: um,
          motivo: "Inversão",
          fatorHecto: factor,
          hectolitros: calculatedHl,
          produtoAhEnviar: `${reqInversaoIr.trim()} (Qtd: ${irQtd} ${unitLabel})`,
          produtoARecolher: `${reqInversaoRecolher.trim()} (Qtd: ${recolherQtd} ${unitLabel})`
        });
      } else {
        if (!reqItem.trim() || !reqQuantidade.trim()) {
          setError("Adicione pelo menos um SKU à lista de produtos.");
          return;
        }
        const qty = parseInt(reqQuantidade);
        const productDef = PRODUCT_DATABASE.find(p => p.codigo === reqItem.trim());
        if (!productDef || isNaN(qty) || qty <= 0) {
          setError("O SKU ou quantidade digitados são inválidos. Adicione o item de forma válida.");
          return;
        }
        const factor = productDef.fatorHecto || 0.0800;
        const calculatedHl = calculateItemHL({
          codigo: productDef.codigo,
          quantidade: qty,
          unidadeMedida: "un",
          fatorEmbalagem: productDef.fator,
          fatorHecto: productDef.fatorHecto,
          descricao: productDef.descricao
        });
        let finalMotive = reqMotiveType;
        if (reqMotiveType === "Falta de SKU Completo") {
          finalMotive = reqMotiveText.trim() ? `Falta de SKU Completo - ${reqMotiveText.trim()}` : "Falta de SKU Completo";
        } else if (reqMotiveType === "Falta no SKU") {
          finalMotive = reqMotiveText.trim() ? `Falta no SKU - ${reqMotiveText.trim()}` : "Falta no SKU";
        } else if (reqMotiveType === "Outros") {
          finalMotive = reqMotiveText.trim() || "Outros";
        } else {
          finalMotive = reqMotiveText.trim() ? `${reqMotiveType} - ${reqMotiveText.trim()}` : reqMotiveType;
        }

        finalDrafts.push({
          id: `req_draft_${Date.now()}`,
          itemCode: productDef.codigo,
          itemDesc: productDef.descricao,
          quantidade: qty,
          motivo: finalMotive,
          fatorHecto: factor,
          hectolitros: calculatedHl
        });
      }
    }

    try {
      const now = new Date();
      const dataFormatada = `${now.toLocaleDateString("pt-BR")} às ${now.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}`;

      const firstItem = finalDrafts[0];
      const totalAccumulatedHl = Number(finalDrafts.reduce((acc, curr) => acc + curr.hectolitros, 0).toFixed(4));

      // Retrieve driver detail
      let driverCpf = "";
      if (reqMotorista) {
        const found = crewList.find(c => c.nome === reqMotorista);
        if (found) driverCpf = found.cpf;
      }

      // Calculate contingency status and total value
      const isFaltaSkuCompletoOrInversao = 
        reqMotiveType.toLowerCase().includes("falta de sku completo") || 
        reqMotiveType.toLowerCase().includes("falta de sku fechado") || 
        reqMotiveType.toLowerCase().includes("invers");
      const isContingencia = !isFaltaSkuCompletoOrInversao;

      const calcTotalVal = finalDrafts.reduce((acc, curr) => {
        const val = calculateItemValue({
          ...curr,
          unidadeMedida: curr.unidadeMedida || "cx"
        });
        if (val > 0) return acc + val;
        if (curr.precoCalculated !== undefined && curr.precoCalculated > 0) return acc + curr.precoCalculated;
        if (curr.precoSugerido !== undefined && curr.precoSugerido > 0) {
          const rawUm = (curr.unidadeMedida || "").toLowerCase().trim();
          const isUnd = rawUm === "un" || rawUm === "und" || rawUm === "unidade" || rawUm === "unidades";
          const unitVal = isUnd ? (curr.precoSugerido / (curr.fatorEmbalagem || 12)) : curr.precoSugerido;
          return acc + (unitVal * curr.quantidade);
        }
        return acc;
      }, 0);

      const loggedManager = sessionStorage.getItem("sstr_current_manager_name");
      const rotInfo = reqSetor ? getMotoristasRotas()[reqSetor.trim()] : undefined;
      const repInfo = reqSetor ? getRepresentativosSetor()[reqSetor.trim()] : undefined;
      const cadastroUserStr = (() => {
        if (loggedManager && loggedManager.trim()) {
          return loggedManager;
        }
        if (rotInfo?.nome) return `Motorista ${rotInfo.nome} (Rota ${reqSetor})`;
        if (repInfo?.nome) return `RN ${repInfo.nome} (Setor ${reqSetor})`;
        return "Gestor";
      })();

      const newRequest: PendingRequest = {
        id: `pending_req_${Date.now()}`,
        timestamp: Date.now(),
        data: dataFormatada,
        setor: reqSetor,
        mapa: reqMapa.trim(),
        nb: reqNb.trim() || "000000",
        nf: reqNf.trim(),
        fotoUrl: reqFotoUrl || "",
        observacao: reqObservacao.trim(),
        // Non-motorista trocas go directly to history (cadastrado) and bypass pending
        statusPromax: (!!(reqMotorista && reqMotorista !== "Não Informado" && reqMotorista !== "Equipe Operacional / Outros") || isFaltaOrInversaoReq({ motivo: firstItem.motivo, items: finalDrafts as any } as PendingRequest)) ? "pendente" : "cadastrado",
        notified: false,
        cadastroUser: cadastroUserStr,
        cadastroDate: dataFormatada,
        dataEntrega: reqDataEntrega.trim() || undefined,
        emContingencia: isContingencia,
        contingenciaBaixada: false,
        valorTotal: calcTotalVal > 0 ? calcTotalVal : undefined,
        
        // Shortage fields
        ...(reqMotorista ? { faltaMotorista: reqMotorista } : {}),
        ...(driverCpf ? { faltaMotoristaCpf: driverCpf } : {}),
        ...([reqAjudante1, reqAjudante2].filter(Boolean).length > 0 ? { faltaAjudantes: [reqAjudante1, reqAjudante2].filter(Boolean).join(", ") } : {}),
        ...(reqAjudante1 ? { faltaAjudante1: reqAjudante1 } : {}),
        ...(reqAjudante2 ? { faltaAjudante2: reqAjudante2 } : {}),

        // Compat fallbacks
        item: firstItem.itemCode,
        quantidade: finalDrafts.reduce((sum, current) => sum + current.quantidade, 0),
        unidadeMedida: (firstItem as any).unidadeMedida || reqUnidade || "cx",
        fatorHecto: firstItem.fatorHecto,
        hectolitros: totalAccumulatedHl,
        motivo: firstItem.motivo,
        ...(firstItem.produtoAhEnviar ? { produtoAhEnviar: firstItem.produtoAhEnviar } : {}),
        ...(firstItem.produtoARecolher ? { produtoARecolher: firstItem.produtoARecolher } : {}),
        
        items: finalDrafts.map(d => ({
          id: d.id,
          item: d.itemCode,
          descricao: d.itemDesc,
          quantidade: d.quantidade,
          unidadeMedida: (d as any).unidadeMedida || reqUnidade || "cx",
          motivo: d.motivo,
          fatorHecto: d.fatorHecto,
          hectolitros: d.hectolitros,
          produtoAhEnviar: d.produtoAhEnviar,
          produtoARecolher: d.produtoARecolher
        }))
      };

      await savePendingRequest(newRequest);

      // Clear all form states
      setReqNf("");
      setReqNb("");
      setReqMapa("");
      setReqObservacao("");
      setReqFotoUrl("");
      setReqDraftItems([]);
      setReqItem("");
      setReqQuantidade("");
      setReqInversaoIr("");
      setReqInversaoRecolher("");
      
      setSuccess(`SUCESSO! Solicitação criada com sucesso para o Setor ${reqSetor} (NF: ${newRequest.nf}). Ela já está disponível no controle para aprovação.`);
      
      // Scroll to top to see feedback
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (e: any) {
      setError("Erro ao salvar nova solicitação: " + e.message);
    }
  };

  const handleImageCaptureInForm = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.size > 2.5 * 1024 * 1024) {
      setError("A imagem é muito grande. Escolha uma foto menor (máximo de 2.5MB) para evitar falta de memória.");
      return;
    }

    const reader = new FileReader();
    reader.onloadend = () => {
      setReqFotoUrl(reader.result as string);
    };
    reader.readAsDataURL(file);
  };

  const loadStorageReport = () => {
    try {
      const dbStr = JSON.stringify(localStorage);
      const usedKb = Math.round(dbStr.length / 1024);
      const limitPercent = Math.min(100, Math.round((dbStr.length / (5 * 1024 * 1024)) * 100));

      const reqsJson = localStorage.getItem("sstr_representative_pending_requests") || "[]";
      const rList = JSON.parse(reqsJson);
      const requestsCount = rList.length;
      const requestsWithImagesCount = rList.filter((r: any) => r.fotoUrl && r.fotoUrl.startsWith("data:image")).length;

      const valesJson = localStorage.getItem("sstr_vales_historico_reg") || "[]";
      const valesCount = JSON.parse(valesJson).length;

      const recordsJson = localStorage.getItem("sstr_cached_records_v1") || "[]";
      const recordsCount = JSON.parse(recordsJson).length;

      const batchesJson = localStorage.getItem("sstr_cached_batches_v1") || "[]";
      const batchesCount = JSON.parse(batchesJson).length;

      setStorageReport({
        limitPercent,
        usedKb,
        requestsCount,
        requestsWithImagesCount,
        valesCount,
        recordsCount,
        batchesCount
      });
    } catch (e) {
      console.error(e);
    }
  };

  const handleOptimizeStorage = () => {
    setError(null);
    setSuccess(null);
    
    // Optimize Pending Requests
    const reqsJson = localStorage.getItem("sstr_representative_pending_requests");
    let optimizedReqsCount = 0;
    if (reqsJson) {
      try {
        const list = JSON.parse(reqsJson);
        const updated = list.map((r: any) => {
          const isProcessed = r.statusPromax === "cadastrado" || r.statusPromax === "reprovado" || r.statusPromax === "concluido";
          if (isProcessed && r.fotoUrl && r.fotoUrl.startsWith("data:image")) {
            optimizedReqsCount++;
            return { ...r, fotoUrl: "imagem_purgada" };
          }
          return r;
        });
        localStorage.setItem("sstr_representative_pending_requests", JSON.stringify(updated));
      } catch (e) {
        console.error(e);
      }
    }

    // Optimize Vales requests too
    const valesJson = localStorage.getItem("sstr_vales_historico_reg");
    let optimizedValesCount = 0;
    if (valesJson) {
      try {
        const list = JSON.parse(valesJson);
        const updated = list.map((v: any) => {
          if (v.originalRequest && v.originalRequest.fotoUrl && v.originalRequest.fotoUrl.startsWith("data:image")) {
            optimizedValesCount++;
            v.originalRequest.fotoUrl = "imagem_no_vale_detalhes";
          }
          return v;
        });
        localStorage.setItem("sstr_vales_historico_reg", JSON.stringify(updated));
      } catch (e) {
        console.error(e);
      }
    }

    // Trigger storage event to synchronize tabs
    window.dispatchEvent(new Event("storage"));
    loadStorageReport();

    if (optimizedReqsCount > 0 || optimizedValesCount > 0) {
      setSuccess(`Otimização Executada! Limpamos ${optimizedReqsCount} fotos de solicitações finalizadas e ${optimizedValesCount} vínculos pesados no histórico de vales. Memória liberada!`);
    } else {
      setSuccess("O banco de dados já está totalmente otimizado! Não há fotos armazenadas desnecessariamente.");
    }
  };

  const handleDeleteApprovedItemInManagers = (requestId: string, productCode?: string) => {
    try {
      const targetReq = requests.find(r => r.id === requestId);
      if (!targetReq) return;

      if (targetReq.items && targetReq.items.length > 1 && productCode) {
        const filteredItems = targetReq.items.filter((it: any) => (it.item || it.itemCode) !== productCode);
        if (filteredItems.length > 0) {
          savePendingRequest({
            ...targetReq,
            items: filteredItems,
            statusPromax: "pendente",
            rejeitadoObs: undefined,
            notified: false
          });
          setSuccess("Item do Espelho retornado para Pendente com sucesso!");
          return;
        }
      }
      savePendingRequest({
        ...targetReq,
        statusPromax: "pendente",
        rejeitadoObs: undefined,
        notified: false
      });
      setSuccess("Solicitação excluída do Espelho e retornada para Pendente com sucesso!");
    } catch (e) {
      console.error(e);
    }
  };

  const handleExportAnnualReport = () => {
    try {
      setError(null);
      setSuccess(null);
      const year = new Date().getFullYear();
      const filename = `SSTR_RELATORIO_ANUAL_${year}.json`;

      const reqs = JSON.parse(localStorage.getItem("sstr_representative_pending_requests") || "[]");
      const vales = JSON.parse(localStorage.getItem("sstr_vales_historico_reg") || "[]");
      const records = JSON.parse(localStorage.getItem("sstr_cached_records_v1") || "[]");
      const batches = JSON.parse(localStorage.getItem("sstr_cached_batches_v1") || "[]");

      const exportData = {
        nome_relatorio: "SSTR - Relatório Anual de Movimentações",
        data_geracao: new Date().toISOString(),
        ano_exercicio: year,
        usuario_responsavel: "Gestor do Armazém",
        estatisticas: {
          total_solicitacoes_representantes: reqs.length,
          total_vales_faturamento: vales.length,
          total_registros_troca_devolucao: records.length,
          total_lotes_fechados: batches.length
        },
        dados: {
          solicitacoes_representantes: reqs,
          vales_faturamento: vales,
          registros_trocas_devolucoes: records,
          lotes_fechados: batches
        }
      };

      const jsonStr = JSON.stringify(exportData, null, 2);
      const blob = new Blob([jsonStr], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
      
      setBackupDone(true);
      setSuccess(`Sucesso! Relatório Anual baixado como "${filename}". Prossiga para o Passo 2.`);
    } catch (e: any) {
      setError("Falha ao gerar e baixar o relatório anual: " + e.message);
    }
  };

  const handleResetAnnualCycle = () => {
    setError(null);
    setSuccess(null);

    if (!backupDone) {
      setError("Bloqueado: você deve clicar no Passo 1 para gerar e baixar o Relatório Anual antes de efetuar a limpeza.");
      return;
    }
    if (!confirmCheckbox) {
      setError("Bloqueado: marque a caixa de confirmação no Passo 2 declarando que o arquivo está salvo com segurança.");
      return;
    }
    if (confirmInputText.trim().toUpperCase() !== "ZERAR-SSTR") {
      setError("Código de segurança incorreto. Digite exatamente ZERAR-SSTR.");
      return;
    }

    try {
      // Clear data arrays safely and replicate clear command to Firestore
      safeSetItem("sstr_representative_pending_requests", "[]");
      safeSetItem("sstr_vales_historico_reg", "[]");
      safeSetItem("sstr_cached_records_v1", "[]");
      safeSetItem("sstr_cached_batches_v1", "[]");
      
      syncExchangeRecordsConsolidated([]);
      syncArrayToFirestore("batches", [], []);

      // Dispatch to synchronize
      window.dispatchEvent(new Event("storage"));
      
      setSuccess("🚨 BANCO DE DADOS ZERADO! Histórico anual arquivado e reiniciado. A plataforma está pronta para o próximo ano faturando 100% limpa e ágil.");
      setBackupDone(false);
      setConfirmCheckbox(false);
      setConfirmInputText("");
      loadStorageReport();
    } catch (e: any) {
      setError("Erro ao zerar dados locais: " + e.message);
    }
  };

  useEffect(() => {
    if (activeSubTab === "otimizacao") {
      loadStorageReport();
    }
  }, [activeSubTab]);

  // Manager accounts state
  const [newName, setNewName] = useState("");
  const [newUsername, setNewUsername] = useState("");
  const [newPassword, setNewPassword] = useState("");

  // Crew (Drivers/Helpers) state
  const [searchCrew, setSearchCrew] = useState("");
  const [newCrewNome, setNewCrewNome] = useState("");
  const [newCrewCargo, setNewCrewCargo] = useState("MOTORISTA DE DISTRIBUICAO");
  const [newCrewCpf, setNewCrewCpf] = useState("");

  // Representative (RN) states
  const [searchRep, setSearchRep] = useState("");
  const [newRepSetor, setNewRepSetor] = useState("");
  const [newRepNome, setNewRepNome] = useState("");
  const [newRepCpf, setNewRepCpf] = useState("");
  const [newRepGv, setNewRepGv] = useState("DIEGO");
  const [rnDragActive, setRnDragActive] = useState(false);
  const [rnPasteText, setRnPasteText] = useState("");

  // Route Driver (SSTR Rotas) states
  const [searchRoute, setSearchRoute] = useState("");
  const [newRouteCode, setNewRouteCode] = useState("");
  const [newRouteDriverName, setNewRouteDriverName] = useState("");
  const [newRouteVehicle, setNewRouteVehicle] = useState("Motorista de Distribuição");

  const [editingRouteCode, setEditingRouteCode] = useState<string | null>(null);
  const [confirmDeleteRoute, setConfirmDeleteRoute] = useState<string | null>(null);
  const [routeDragActive, setRouteDragActive] = useState(false);
  const [routePasteText, setRoutePasteText] = useState("");

  // Crew drag states
  const [crewDragActive, setCrewDragActive] = useState(false);
  const [crewPasteText, setCrewPasteText] = useState("");

  // Product states
  const [productsList, setProductsList] = useState<ProductInfo[]>([]);
  const [searchProduct, setSearchProduct] = useState("");
  const [productDragActive, setProductDragActive] = useState(false);
  const [productPasteText, setProductPasteText] = useState("");
  const [newProductCodigo, setNewProductCodigo] = useState("");
  const [newProductDescricao, setNewProductDescricao] = useState("");
  const [newProductFator, setNewProductFator] = useState("12");
  const [newProductValor, setNewProductValor] = useState("0");
  const [newProductFatorHecto, setNewProductFatorHecto] = useState("0.05");
  const [editingProductCodigo, setEditingProductCodigo] = useState<string | null>(null);
  const [confirmDeleteProduct, setConfirmDeleteProduct] = useState<string | null>(null);
  const [selectedProductCodes, setSelectedProductCodes] = useState<Set<string>>(new Set());
  const [confirmClearAllProducts, setConfirmClearAllProducts] = useState(false);

  // Editing state trackers
  const [editingRepId, setEditingRepId] = useState<string | null>(null);
  const [editingCrewCpf, setEditingCrewCpf] = useState<string | null>(null);
  const [editingManagerUsername, setEditingManagerUsername] = useState<string | null>(null);
  const [editingPdvCode, setEditingPdvCode] = useState<string | null>(null);

  // Custom inline confirms (iframe safe, no window.confirm!)
  const [confirmDeleteManager, setConfirmDeleteManager] = useState<string | null>(null);
  const [confirmDeleteCrew, setConfirmDeleteCrew] = useState<string | null>(null); // holds CPF
  const [confirmDeleteRep, setConfirmDeleteRep] = useState<string | null>(null); // holds Setor

  // General feedback messages
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  // Function to load PDVs
  const loadPdvDatabase = () => {
    clearPdvCache();
    const db = getPdvDatabase();
    setPdvDb(db);

    const keys = new Set<string>(
      (customPdvs || [])
        .map((p: any) => String(p?.codigo || "").trim())
        .filter(Boolean)
    );
    if (keys.size === 0) {
      const customPdvsRaw = localStorage.getItem("sstr_custom_pdvs_v1");
      if (customPdvsRaw) {
        try {
          const parsed: any[] = JSON.parse(customPdvsRaw);
          parsed.forEach((p: any) => {
            if (p?.codigo) keys.add(String(p.codigo).trim());
          });
        } catch {}
      }
    }
    setCustomPdvKeys(keys);
  };

  useEffect(() => {
    loadPdvDatabase();
  }, [activeSubTab, customPdvs]);

  useEffect(() => {
    if (initialSubTabRequest) {
      setActiveSubTab(initialSubTabRequest.subTab);
      if (initialSubTabRequest.subTab === "pdvs" && initialSubTabRequest.prefillNb) {
        const cleanPrefill = initialSubTabRequest.prefillNb.trim();
        const db = getPdvDatabase();
        const existing = db[cleanPrefill] || Object.values(db).find((p: any) => parseInt(p.codigo, 10) === parseInt(cleanPrefill, 10));
        if (existing) {
          setEditingPdvCode(existing.codigo);
          setPdvCode(existing.codigo);
          setPdvDocumento(existing.documento || "");
          setPdvRazaoSocial(existing.razaoSocial || "");
          setPdvNomeFantasia(existing.nomeFantasia || "");
          setPdvEndereco(existing.endereco || "");
          setPdvComplemento(existing.complemento || "");
          setPdvBairro(existing.bairro || "");
          setPdvMunicipio(existing.municipio || "");
          setPdvUf(existing.uf || "PB");
          setPdvCep(existing.cep || "");
        } else {
          setEditingPdvCode(null);
          setPdvCode(cleanPrefill);
          setPdvDocumento("");
          setPdvRazaoSocial("");
          setPdvNomeFantasia("");
          setPdvEndereco("");
          setPdvComplemento("");
          setPdvBairro("");
          setPdvMunicipio("");
          setPdvUf("PB");
          setPdvCep("");
        }
      }
      setError(null);
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  }, [initialSubTabRequest]);

  // Load everything on mount and register storage listener for real-time updates
  useEffect(() => {
    const handleLoadData = () => {
      setProductsList(getProductsDatabase());
      loadPdvDatabase();
    };

    handleLoadData();

    window.addEventListener("storage", handleLoadData);
    window.addEventListener("sstr_collection_updated", handleLoadData as EventListener);
    return () => {
      window.removeEventListener("storage", handleLoadData);
      window.removeEventListener("sstr_collection_updated", handleLoadData as EventListener);
    };
  }, []);

  // Manager Handlers
  const handleAddManager = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);

    // Strip any leading "@" characters and convert to lowercase (e.g. @G1002 -> g1002, @1234 -> 1234)
    const normUser = newUsername.trim().toLowerCase().replace(/^@+/, "");
    const normName = newName.trim();
    const normPass = newPassword.trim();

    if (!normUser || !normName || !normPass) {
      setError("Favor preencher todos os campos.");
      return;
    }

    if (normUser.length < 3) {
      setError("O nome de usuário deve conter pelo menos 3 caracteres.");
      return;
    }

    if (editingManagerUsername) {
      if (normUser.toLowerCase() !== editingManagerUsername.toLowerCase() && managers.some(m => m.username.toLowerCase() === normUser.toLowerCase())) {
        setError("Este nome de usuário já está cadastrado.");
        return;
      }

      await saveManager({ username: normUser, password: normPass, name: normName });

      setNewName("");
      setNewUsername("");
      setNewPassword("");
      setEditingManagerUsername(null);
      setSuccess(`Gestor "${normName}" atualizado com sucesso!`);
    } else {
      const exists = managers.some(m => m.username.toLowerCase() === normUser.toLowerCase());
      if (exists) {
        setError("Este nome de usuário já está cadastrado.");
        return;
      }

      await saveManager({ username: normUser, password: normPass, name: normName });

      setNewName("");
      setNewUsername("");
      setNewPassword("");
      setSuccess(`Gestor "${normName}" cadastrado com sucesso!`);
    }

    setTimeout(() => setSuccess(null), 4000);
  };

  const executeDeleteManager = async (usernameToDelete: string) => {
    setError(null);
    setSuccess(null);
    const normUser = usernameToDelete.toLowerCase();
    
    if (managers.length <= 1) {
      setError("Não é permitido excluir o único gestor existente.");
      setConfirmDeleteManager(null);
      return;
    }

    await deleteManager(normUser);
    setSuccess("Acesso de gestor excluído com sucesso.");
    setConfirmDeleteManager(null);
    setTimeout(() => setSuccess(null), 3000);
  };

  // Crew Member Handlers
  const handleAddCrew = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);

    const nome = newCrewNome.trim().toUpperCase();
    const cargo = newCrewCargo.trim().toUpperCase();
    const cpf = newCrewCpf.trim();

    if (!nome || !cargo || !cpf) {
      setError("Favor preencher todos os campos do colaborador.");
      return;
    }

    // Basic CPF validation format check
    if (!/^\d{3}\.\d{3}\.\d{3}-\d{2}$/.test(cpf) && !/^\d{11}$/.test(cpf)) {
      setError("Formato de CPF inválido. Use 123.456.789-00 ou apenas números.");
      return;
    }

    // Format CPF if typed raw
    let formattedCpf = cpf;
    if (/^\d{11}$/.test(cpf)) {
      formattedCpf = `${cpf.substring(0, 3)}.${cpf.substring(3, 6)}.${cpf.substring(6, 9)}-${cpf.substring(9, 11)}`;
    }

    if (editingCrewCpf) {
      if (formattedCpf !== editingCrewCpf && crewList.some(c => c.cpf === formattedCpf)) {
        setError("Este CPF já está cadastrado para outro colaborador.");
        return;
      }

      await saveCrewMember({ nome, cargo, cpf: formattedCpf });

      setNewCrewNome("");
      setNewCrewCpf("");
      setEditingCrewCpf(null);
      setSuccess(`Colaborador "${nome}" atualizado com sucesso!`);
    } else {
      if (crewList.some(c => c.cpf === formattedCpf)) {
        setError("Este CPF já está cadastrado para outro colaborador.");
        return;
      }

      await saveCrewMember({ nome, cargo, cpf: formattedCpf });

      setNewCrewNome("");
      setNewCrewCpf("");
      setSuccess(`Colaborador "${nome}" cadastrado com sucesso!`);
    }

    setTimeout(() => setSuccess(null), 3000);
  };

  const executeDeleteCrew = async (cpfToDelete: string) => {
    setError(null);
    setSuccess(null);
    const target = crewList.find(c => c.cpf === cpfToDelete);
    if (!target) return;

    await deleteCrewMember(cpfToDelete);
    setSuccess(`Colaborador "${target.nome}" excluído do sistema.`);
    setConfirmDeleteCrew(null);
    setTimeout(() => setSuccess(null), 3000);
  };

  // Sector Representative (RN) Handlers
  const handleAddRep = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);

    const setor = newRepSetor.trim();
    const nome = newRepNome.trim().toUpperCase();
    const gv = newRepGv.trim().toUpperCase();
    const cpf = newRepCpf.trim();
    const base = gv;

    if (!setor || !nome || !gv) {
      setError("Favor preencher todos os campos do Setor / RN.");
      return;
    }

    if (!/^\d+$/.test(setor)) {
      setError("O código de setor deve conter apenas números.");
      return;
    }

    if (editingRepId) {
      if (setor !== editingRepId && repsList[setor]) {
        setError(`O setor "${setor}" já está cadastrado para o representante "${repsList[setor].nome}".`);
        return;
      }

      if (setor !== editingRepId) {
        await deleteRepsSetor(editingRepId);
      }
      await saveRepsSetor(setor, { setor, nome, gv, cpf, base });

      setNewRepSetor("");
      setNewRepNome("");
      setNewRepCpf("");
      setEditingRepId(null);
      setSuccess(`Setor ${setor} (RN: ${nome}) atualizado com sucesso!`);
    } else {
      if (repsList[setor]) {
        setError(`O setor "${setor}" já está cadastrado para o representante "${repsList[setor].nome}".`);
        return;
      }

      await saveRepsSetor(setor, { setor, nome, gv, cpf, base });

      setNewRepSetor("");
      setNewRepNome("");
      setNewRepCpf("");
      setSuccess(`Setor ${setor} (RN: ${nome}) cadastrado com sucesso!`);
    }

    setTimeout(() => setSuccess(null), 3000);
  };

  const executeDeleteRep = async (setorToDelete: string) => {
    setError(null);
    setSuccess(null);
    const target = repsList[setorToDelete];
    if (!target) return;

    await deleteRepsSetor(setorToDelete);
    setSuccess(`Setor ${setorToDelete} (RN: ${target.nome}) removido do sistema.`);
    setConfirmDeleteRep(null);
    setTimeout(() => setSuccess(null), 3000);
  };

  // Route Driver (SSTR Rotas) Handlers
  const handleAddRoute = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);

    const rota = newRouteCode.trim().toUpperCase();
    const nome = newRouteDriverName.trim().toUpperCase();
    const veiculo = newRouteVehicle.trim();

    if (!rota || !nome || !veiculo) {
      setError("Favor preencher todos os campos da Rota / Condutor.");
      return;
    }

    if (editingRouteCode) {
      if (rota !== editingRouteCode && motoristasRotasList[rota]) {
        setError(`A rota "${rota}" já está cadastrada para o condutor "${motoristasRotasList[rota].nome}".`);
        return;
      }

      if (rota !== editingRouteCode) {
        await deleteMotoristaRota(editingRouteCode);
      }
      await saveMotoristaRota(rota, { rota, nome, veiculo });

      setNewRouteCode("");
      setNewRouteDriverName("");
      setEditingRouteCode(null);
      setSuccess(`Rota ${rota} (Condutor: ${nome}) atualizada com sucesso!`);
    } else {
      if (motoristasRotasList[rota]) {
        setError(`A rota "${rota}" já está cadastrada para o condutor "${motoristasRotasList[rota].nome}".`);
        return;
      }

      await saveMotoristaRota(rota, { rota, nome, veiculo });

      setNewRouteCode("");
      setNewRouteDriverName("");
      setSuccess(`Rota ${rota} (Condutor: ${nome}) cadastrada com sucesso!`);
    }

    setTimeout(() => setSuccess(null), 3000);
  };

  const executeDeleteRoute = async (rotaToDelete: string) => {
    setError(null);
    setSuccess(null);
    const target = motoristasRotasList[rotaToDelete];
    if (!target) return;

    await deleteMotoristaRota(rotaToDelete);

    setSuccess(`Rota ${rotaToDelete} (Condutor: ${target.nome}) removida do sistema.`);
    setConfirmDeleteRoute(null);
    setTimeout(() => setSuccess(null), 3000);
  };

  // Filtering lists
  const filteredCrew = crewList.filter(c => {
    if (!searchCrew) return true;
    const q = searchCrew.toLowerCase();
    return c.nome.toLowerCase().includes(q) || c.cpf.includes(q) || c.cargo.toLowerCase().includes(q);
  });

  const repsArray = Object.values(repsList) as RepresentativeInfo[];
  const filteredReps = repsArray.filter(r => {
    if (!searchRep) return true;
    const q = searchRep.toLowerCase();
    return (
      r.nome.toLowerCase().includes(q) ||
      r.setor.includes(q) ||
      r.gv.toLowerCase().includes(q) ||
      (r.cpf && r.cpf.includes(q)) ||
      (r.base && r.base.toLowerCase().includes(q))
    );
  });

  const routesArray = Object.values(motoristasRotasList) as RouteDriverInfo[];
  const filteredRoutes = routesArray.filter(r => {
    if (!searchRoute) return true;
    const q = searchRoute.toLowerCase();
    return r.rota.toLowerCase().includes(q) || r.nome.toLowerCase().includes(q) || r.veiculo.toLowerCase().includes(q);
  });

  // PDV filtered list Memo
  const filteredPdvs = React.useMemo(() => {
    const arr = Object.values(pdvDb);
    if (!searchPdv) return arr;
    const q = searchPdv.toLowerCase();
    return arr.filter((p: any) => 
      (p.codigo || "").toLowerCase().includes(q) ||
      (p.razaoSocial || "").toLowerCase().includes(q) ||
      (p.nomeFantasia || "").toLowerCase().includes(q) ||
      (p.municipio || "").toLowerCase().includes(q)
    );
  }, [pdvDb, searchPdv]);

  // Approved replacements list Memo (flattened and filtered by date)
  const approvedReplacements = React.useMemo(() => {
    const raw = localStorage.getItem("sstr_representative_pending_requests") || "[]";
    let requestsList: any[] = [];
    try {
      requestsList = JSON.parse(raw);
    } catch (e) {
      console.error(e);
    }

    const approved = requestsList.filter(r => r.statusPromax === "cadastrado");
    const flattened: any[] = [];
    const db = getPdvDatabase();

    for (const req of approved) {
      const pdv = db[req.nb?.trim()] || {
        codigo: req.nb,
        razaoSocial: req.nomeCliente || "CLIENTE NÃO ENCONTRADO",
        nomeFantasia: "N/A",
        municipio: ""
      };

      let displayMunicipio = req.municipioRecibo || pdv.municipio || "";
      if (!displayMunicipio || displayMunicipio === "NÃO CADASTRADO") {
        displayMunicipio = "Guarabira";
      }

      const dateOnly = req.cadastroDate ? req.cadastroDate.split(" ")[0] : "";

      if (req.items && req.items.length > 0) {
        for (const item of req.items) {
          const isFaltaSkuCompleto = (item.motivo || req.motivo || "").toLowerCase().includes("completo") || (item.motivo || req.motivo || "").toLowerCase().includes("fechado");
          const rawUm = (item.unidadeMedida || req.unidadeMedida || "").toLowerCase();
          const isSkuUnit = rawUm === "sku" || rawUm === "cx" || rawUm === "caixa" || isFaltaSkuCompleto;

          flattened.push({
            requestId: req.id,
            cadastroDate: req.cadastroDate || "",
            dateOnly,
            nb: req.nb,
            razaoSocial: pdv.razaoSocial,
            nomeFantasia: pdv.nomeFantasia,
            municipio: displayMunicipio,
            productCode: item.item || item.itemCode,
            productDesc: item.descricao || item.itemDesc || "Produto sem descrição",
            quantidade: item.quantidade,
            unidadeType: isSkuUnit ? "SKU" : "UND",
            solicitante: req.setor,
            nf: req.nf,
            mapa: req.mapa
          });
        }
      } else if (req.item) {
        const isFaltaSkuCompleto = (req.motivo || "").toLowerCase().includes("completo") || (req.motivo || "").toLowerCase().includes("fechado");
        const rawUm = (req.unidadeMedida || "").toLowerCase();
        const isSkuUnit = rawUm === "sku" || rawUm === "cx" || rawUm === "caixa" || isFaltaSkuCompleto;

        flattened.push({
          requestId: req.id,
          cadastroDate: req.cadastroDate || "",
          dateOnly,
          nb: req.nb,
          razaoSocial: pdv.razaoSocial,
          nomeFantasia: pdv.nomeFantasia,
          municipio: displayMunicipio,
          productCode: req.item,
          productDesc: req.descricaoProduto || "Produto sem descrição",
          quantidade: req.quantidade || 0,
          unidadeType: isSkuUnit ? "SKU" : "UND",
          solicitante: req.setor,
          nf: req.nf,
          mapa: req.mapa
        });
      }
    }

    return flattened;
  }, [activeSubTab]);

  // Filtered Approved Replacements Memo (based on selected date and search text)
  const espelhoFiltrado = React.useMemo(() => {
    return approvedReplacements.filter((item: any) => {
      // Date filter
      const matchesDate = item.dateOnly === filterEspelhoDate;
      if (!matchesDate) return false;

      // Search filter
      if (!searchEspelho) return true;
      const q = searchEspelho.toLowerCase();
      return (
        (item.nb || "").toLowerCase().includes(q) ||
        (item.razaoSocial || "").toLowerCase().includes(q) ||
        (item.nomeFantasia || "").toLowerCase().includes(q) ||
        (item.productCode || "").toLowerCase().includes(q) ||
        (item.productDesc || "").toLowerCase().includes(q) ||
        (item.municipio || "").toLowerCase().includes(q)
      );
    });
  }, [approvedReplacements, filterEspelhoDate, searchEspelho]);

  const resetPdvForm = () => {
    setPdvCode("");
    setPdvDocumento("");
    setPdvRazaoSocial("");
    setPdvNomeFantasia("");
    setPdvEndereco("");
    setPdvComplemento("");
    setPdvBairro("");
    setPdvMunicipio("");
    setPdvUf("PB");
    setPdvCep("");
    setEditingPdvCode(null);
  };

  const handleRegisterPdv = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);

    const normCode = pdvCode.trim();
    const normDoc = pdvDocumento.trim();
    const normEndereco = pdvEndereco.trim();
    const normBairro = pdvBairro.trim();
    const normUf = (pdvUf.trim() || "PB").toUpperCase();

    if (
      !normCode ||
      !normDoc ||
      !pdvRazaoSocial.trim() ||
      !pdvNomeFantasia.trim() ||
      !normEndereco ||
      !normBairro ||
      !pdvMunicipio.trim()
    ) {
      setError("Preencha todos os campos obrigatórios: Código NB, CPF/CNPJ, Razão Social, Nome Fantasia, Endereço Completo, Bairro e Município.");
      return;
    }

    const docDigits = normDoc.replace(/\D/g, "");
    if (docDigits.length !== 11 && docDigits.length !== 14) {
      setError("CPF ou CNPJ inválido. Informe 11 dígitos (CPF) ou 14 dígitos (CNPJ).");
      return;
    }

    const formattedDoc =
      docDigits.length === 11
        ? `${docDigits.slice(0, 3)}.${docDigits.slice(3, 6)}.${docDigits.slice(6, 9)}-${docDigits.slice(9, 11)}`
        : `${docDigits.slice(0, 2)}.${docDigits.slice(2, 5)}.${docDigits.slice(5, 8)}/${docDigits.slice(8, 12)}-${docDigits.slice(12, 14)}`;

    const cepDigits = pdvCep.replace(/\D/g, "");
    const formattedCep =
      cepDigits.length === 8 ? `${cepDigits.slice(0, 5)}-${cepDigits.slice(5, 8)}` : pdvCep.trim();

    if (editingPdvCode && normCode !== editingPdvCode && customPdvKeys.has(normCode)) {
      setError(`O código de PDV #${normCode} já está cadastrado.`);
      return;
    }

    const pdv = {
      codigo: normCode,
      documento: formattedDoc,
      razaoSocial: pdvRazaoSocial.trim().toUpperCase(),
      nomeFantasia: pdvNomeFantasia.trim().toUpperCase(),
      endereco: normEndereco.toUpperCase(),
      complemento: pdvComplemento.trim().toUpperCase(),
      bairro: normBairro.toUpperCase(),
      municipio: pdvMunicipio.trim().toUpperCase(),
      uf: normUf,
      cep: formattedCep
    };

    try {
      await saveCustomPdv(pdv, editingPdvCode || undefined);
      setSuccess(
        editingPdvCode
          ? `PDV #${pdv.codigo} atualizado com endereço completo e salvo na plataforma!`
          : `PDV #${pdv.codigo} cadastrado com sucesso e sincronizado!`
      );
      resetPdvForm();
      loadPdvDatabase();
      setTimeout(() => setSuccess(null), 4000);
    } catch (err: any) {
      setError(err?.message || "Erro ao salvar o PDV.");
    }
  };

  const handleDeleteCustomPdv = async (codigo: string) => {
    setError(null);
    setSuccess(null);
    try {
      await deleteCustomPdv(codigo);
      loadPdvDatabase();
      setSuccess(`PDV #${codigo} excluído com sucesso!`);
      setTimeout(() => setSuccess(null), 3000);
    } catch (e: any) {
      setError("Erro ao excluir PDV: " + e.message);
    }
  };

  const handlePdvImportFile = (file: File) => {
    setError(null);
    setSuccess(null);
    const isExcel = file.name.endsWith(".xlsx") || file.name.endsWith(".xls") || file.type.includes("sheet") || file.type.includes("excel");

    if (isExcel) {
      const reader = new FileReader();
      reader.onload = (e) => {
        try {
          const data = new Uint8Array(e.target?.result as ArrayBuffer);
          const workbook = XLSX.read(data, { type: "array" });
          const firstSheetName = workbook.SheetNames[0];
          const worksheet = workbook.Sheets[firstSheetName];
          const csvText = XLSX.utils.sheet_to_csv(worksheet, { FS: ";" });
          processPdvImportText(csvText);
        } catch (err: any) {
          console.error(err);
          setError("Erro ao ler arquivo Excel: " + err.message);
        }
      };
      reader.readAsArrayBuffer(file);
    } else {
      const reader = new FileReader();
      reader.onload = (e) => {
        const text = e.target?.result as string;
        if (!text) return;
        
        const hasReplacementChar = text.includes("\uFFFD");
        if (hasReplacementChar) {
          const isoReader = new FileReader();
          isoReader.onload = (isoEvent) => {
            const isoText = isoEvent.target?.result as string;
            if (isoText) {
              processPdvImportText(isoText);
            }
          };
          isoReader.readAsText(file, "ISO-8859-1");
        } else {
          processPdvImportText(text);
        }
      };
      reader.readAsText(file, "UTF-8");
    }
  };

  const processPdvImportText = (text: string) => {
    try {
      const lines = text.split(/\r?\n/);
      if (lines.length < 2) {
        setError("O arquivo está vazio ou não possui registros suficientes.");
        return;
      }
      
      // Find separator (semicolon or comma or tab)
      const firstLine = lines[0];
      let separator = ";";
      if (firstLine.includes(";")) {
        separator = ";";
      } else if (firstLine.includes(",")) {
        separator = ",";
      } else if (firstLine.includes("\t")) {
        separator = "\t";
      }
      
      const headers = firstLine.split(separator).map(h => h.trim());
      
      const cleanStr = (s: string) => {
        return s
          .normalize("NFD")
          .replace(/[\u0300-\u036f]/g, "")
          .replace(/[^a-zA-Z0-9]/g, "")
          .toLowerCase();
      };
      
      const getColIndex = (names: string[]) => {
        return headers.findIndex(h => {
          const cleanH = cleanStr(h);
          return names.some(n => {
            const cleanN = cleanStr(n);
            return cleanH === cleanN || cleanH.includes(cleanN) || cleanN.includes(cleanH);
          });
        });
      };
      
      const idxCdPdv = getColIndex(["cdpdv", "codpdv", "codigo", "id", "nb", "pdv", "cod"]);
      const idxDocumento = getColIndex(["documento", "cpf", "cnpj"]);
      const idxNomeFantasia = getColIndex(["nomefantasia", "fantasia", "nome_fantasia"]);
      const idxRazoSocial = getColIndex(["razosocial", "razaosocial", "razao_social", "cliente", "razao", "social"]);
      const idxEndereco = getColIndex(["endereco", "rua", "logradouro"]);
      const idxComplemento = getColIndex(["complemento"]);
      const idxBairro = getColIndex(["bairro"]);
      const idxCidade = getColIndex(["cidade", "municipio", "municpio", "muncipio"]);
      const idxUf = getColIndex(["uf", "estado"]);
      const idxCep = getColIndex(["cep"]);
      
      if (idxCdPdv === -1) {
        setError("Coluna de identificação do PDV (ex: CdPDV ou Código) não foi localizada no cabeçalho.");
        return;
      }
      
      const importedPdvs: any[] = [];
      for (let i = 1; i < lines.length; i++) {
        const line = lines[i].trim();
        if (!line) continue;
        
        const parts = line.split(separator).map(p => p.trim().replace(/^["']|["']$/g, ""));
        if (parts.length > idxCdPdv) {
          const codigo = parts[idxCdPdv];
          if (!codigo) continue;
          
          const getField = (idx: number) => {
            if (idx !== -1 && idx < parts.length) {
              return parts[idx];
            }
            return "";
          };
          
          const razaoSocial = getField(idxRazoSocial) || `PDV #${codigo}`;
          const nomeFantasia = getField(idxNomeFantasia) || razaoSocial;
          const municipio = getField(idxCidade) || "GUARABIRA";
          const documento = getField(idxDocumento);
          const endereco = getField(idxEndereco);
          const complemento = getField(idxComplemento);
          const bairro = getField(idxBairro);
          const uf = getField(idxUf) || "PB";
          const cep = getField(idxCep);
          
          importedPdvs.push({
            codigo,
            razaoSocial,
            nomeFantasia,
            municipio,
            documento,
            endereco,
            complemento,
            bairro,
            uf,
            cep
          });
        }
      }
      
      if (importedPdvs.length === 0) {
        setError("Nenhum PDV válido foi extraído do arquivo.");
        return;
      }

      saveCustomPdvsBulk(importedPdvs)
        .then(count => {
          setSuccess(`${count} PDVs cadastrados/atualizados e sincronizados em tempo real!`);
          loadPdvDatabase();
          setTimeout(() => setSuccess(null), 5000);
        })
        .catch((err: any) => {
          setError(err?.message || "Ocorreu um erro ao importar os PDVs.");
        });
    } catch (err: any) {
      setError("Falha ao analisar o arquivo: " + err.message);
    }
  };

  const handleRnImportFile = (file: File) => {
    setError(null);
    setSuccess(null);
    const isExcel = file.name.endsWith(".xlsx") || file.name.endsWith(".xls") || file.type.includes("sheet") || file.type.includes("excel");

    if (isExcel) {
      const reader = new FileReader();
      reader.onload = (e) => {
        try {
          const data = new Uint8Array(e.target?.result as ArrayBuffer);
          const workbook = XLSX.read(data, { type: "array" });
          const firstSheetName = workbook.SheetNames[0];
          const worksheet = workbook.Sheets[firstSheetName];
          const csvText = XLSX.utils.sheet_to_csv(worksheet, { FS: ";" });
          handleRnImportText(csvText);
        } catch (err: any) {
          console.error(err);
          setError("Erro ao ler arquivo Excel: " + err.message);
        }
      };
      reader.readAsArrayBuffer(file);
    } else {
      const reader = new FileReader();
      reader.onload = (e) => {
        const text = e.target?.result as string;
        if (!text) return;
        
        const hasReplacementChar = text.includes("\uFFFD");
        if (hasReplacementChar) {
          const isoReader = new FileReader();
          isoReader.onload = (isoEvent) => {
            const isoText = isoEvent.target?.result as string;
            if (isoText) {
              handleRnImportText(isoText);
            }
          };
          isoReader.readAsText(file, "ISO-8859-1");
        } else {
          handleRnImportText(text);
        }
      };
      reader.readAsText(file, "UTF-8");
    }
  };

  const handleRnImportText = async (text: string) => {
    setError(null);
    setSuccess(null);
    if (!text.trim()) {
      setError("Por favor, cole as informações dos representantes ou selecione um arquivo.");
      return;
    }
    
    try {
      const lines = text.split(/\r?\n/);
      let separator = ";";
      
      let headerLineIndex = 0;
      while (headerLineIndex < lines.length && !lines[headerLineIndex].trim()) {
        headerLineIndex++;
      }
      
      if (headerLineIndex >= lines.length) {
        setError("Nenhuma linha de dados encontrada.");
        return;
      }
      
      const firstLine = lines[headerLineIndex];
      if (firstLine.includes(";")) {
        separator = ";";
      } else if (firstLine.includes(",")) {
        separator = ",";
      } else if (firstLine.includes("\t")) {
        separator = "\t";
      } else if (firstLine.includes("|")) {
        separator = "|";
      }
      
      const firstLineClean = firstLine.toLowerCase();
      const isHeader = firstLineClean.includes("setor") || firstLineClean.includes("nome") || firstLineClean.includes("gv") || firstLineClean.includes("gerente") || firstLineClean.includes("rn");
      
      const startIndex = isHeader ? headerLineIndex + 1 : headerLineIndex;
      
      const newReps: Record<string, RepresentativeInfo> = { ...repsList };
      let count = 0;
      let skipped = 0;
      
      for (let i = startIndex; i < lines.length; i++) {
        const line = lines[i].trim();
        if (!line) continue;
        
        const parts = line.split(separator).map(p => p.trim().replace(/^["']|["']$/g, ""));
        if (parts.length >= 2) {
          const setor = parts[0].trim();
          const nome = parts[1].trim().toUpperCase();
          let gv = "OUTRO";
          let cpf = "";

          for (let pIdx = 2; pIdx < parts.length; pIdx++) {
            const val = parts[pIdx].trim().toUpperCase();
            if (!val) continue;
            const cleanDigits = val.replace(/\D/g, "");
            if (cleanDigits.length === 11) {
              cpf = val;
            } else if (val.includes("DIEGO") || val.includes("GUERRA")) {
              gv = "DIEGO";
            } else if (val.includes("ERIVAN")) {
              gv = "ERIVAN";
            } else if (val.includes("OUTRO") || val.includes("GERAL")) {
              gv = "OUTRO";
            } else if (!gv || gv === "OUTRO") {
              gv = val;
            }
          }

          if (gv === "OUTRO") {
            if (setor.startsWith("6")) gv = "DIEGO";
            else if (setor.startsWith("7")) gv = "ERIVAN";
          }
          
          if (!setor || !/^\d+$/.test(setor) || !nome) {
            skipped++;
            continue;
          }
          
          newReps[setor] = { setor, nome, gv, cpf, base: gv };
          count++;
        } else {
          skipped++;
        }
      }
      
      if (count === 0) {
        setError("Nenhum representante de vendas válido foi extraído. Verifique o formato.");
        return;
      }
      
      for (const [k, v] of Object.entries(newReps)) {
        await saveRepsSetor(k, v);
      }
      
      setSuccess(`${count} representantes cadastrados/atualizados com sucesso!${skipped > 0 ? ` (${skipped} linhas ignoradas)` : ""}`);
      setTimeout(() => setSuccess(null), 5000);
      setRnPasteText("");
    } catch (err: any) {
      setError("Erro ao analisar dados dos representantes: " + err.message);
    }
  };

  // Rotas batch import handlers
  const handleRouteImportText = async (text: string) => {
    setError(null);
    setSuccess(null);
    if (!text.trim()) {
      setError("Por favor, cole as informações das rotas ou selecione um arquivo.");
      return;
    }
    
    try {
      const lines = text.split(/\r?\n/);
      let separator = ";";
      
      let headerLineIndex = 0;
      while (headerLineIndex < lines.length && !lines[headerLineIndex].trim()) {
        headerLineIndex++;
      }
      
      if (headerLineIndex >= lines.length) {
        setError("Nenhuma linha de dados encontrada.");
        return;
      }
      
      const firstLine = lines[headerLineIndex];
      if (firstLine.includes(";")) {
        separator = ";";
      } else if (firstLine.includes(",")) {
        separator = ",";
      } else if (firstLine.includes("\t")) {
        separator = "\t";
      } else if (firstLine.includes("|")) {
        separator = "|";
      }
      
      const firstLineClean = firstLine.toLowerCase();
      const isHeader = firstLineClean.includes("rota") || firstLineClean.includes("condutor") || firstLineClean.includes("motorista") || firstLineClean.includes("veiculo") || firstLineClean.includes("cargo");
      
      const startIndex = isHeader ? headerLineIndex + 1 : headerLineIndex;
      
      const updated = { ...motoristasRotasList };
      let count = 0;
      let skipped = 0;
      
      for (let i = startIndex; i < lines.length; i++) {
        const line = lines[i].trim();
        if (!line) continue;
        
        const parts = line.split(separator).map(p => p.trim().replace(/^["']|["']$/g, ""));
        if (parts.length >= 2) {
          const rota = parts[0].trim().toUpperCase();
          const nome = parts[1].trim().toUpperCase();
          let veiculo = parts[2] ? parts[2].trim() : "Motorista de Distribuição";
          
          if (!veiculo) {
            veiculo = "Motorista de Distribuição";
          }
          
          if (!rota || !nome) {
            skipped++;
            continue;
          }
          
          updated[rota] = { rota, nome, veiculo };
          count++;
        } else {
          skipped++;
        }
      }
      
      if (count === 0) {
        setError("Nenhuma rota válida foi extraído. Verifique o formato.");
        return;
      }
      
      for (const [r, obj] of Object.entries(updated)) {
        await saveMotoristaRota(r, obj);
      }
      
      setSuccess(`${count} rotas processadas e importadas com sucesso!${skipped > 0 ? ` (${skipped} linhas ignoradas)` : ""}`);
      setRoutePasteText("");
      setTimeout(() => setSuccess(null), 4000);
    } catch (err: any) {
      console.error(err);
      setError("Erro ao processar lote de rotas: " + err.message);
    }
  };

  const handleRouteImportFile = (file: File) => {
    setError(null);
    setSuccess(null);
    const isExcel = file.name.endsWith(".xlsx") || file.name.endsWith(".xls") || file.type.includes("sheet") || file.type.includes("excel");

    if (isExcel) {
      const reader = new FileReader();
      reader.onload = (e) => {
        try {
          const data = new Uint8Array(e.target?.result as ArrayBuffer);
          const workbook = XLSX.read(data, { type: "array" });
          const firstSheetName = workbook.SheetNames[0];
          const worksheet = workbook.Sheets[firstSheetName];
          const csvText = XLSX.utils.sheet_to_csv(worksheet, { FS: ";" });
          handleRouteImportText(csvText);
        } catch (err: any) {
          console.error(err);
          setError("Erro ao ler arquivo Excel: " + err.message);
        }
      };
      reader.readAsArrayBuffer(file);
    } else {
      const reader = new FileReader();
      reader.onload = (e) => {
        const text = e.target?.result as string;
        if (!text) return;
        
        const hasReplacementChar = text.includes("\uFFFD");
        if (hasReplacementChar) {
          const isoReader = new FileReader();
          isoReader.onload = (isoEvent) => {
            const isoText = isoEvent.target?.result as string;
            if (isoText) {
              handleRouteImportText(isoText);
            }
          };
          isoReader.readAsText(file, "ISO-8859-1");
        } else {
          handleRouteImportText(text);
        }
      };
      reader.readAsText(file, "UTF-8");
    }
  };

  // Crew (Drivers/Helpers) batch import handlers
  const handleCrewImportText = async (text: string) => {
    setError(null);
    setSuccess(null);
    if (!text.trim()) {
      setError("Por favor, cole as informações dos colaboradores ou selecione um arquivo.");
      return;
    }
    
    try {
      const lines = text.split(/\r?\n/);
      let separator = ";";
      
      let headerLineIndex = 0;
      while (headerLineIndex < lines.length && !lines[headerLineIndex].trim()) {
        headerLineIndex++;
      }
      
      if (headerLineIndex >= lines.length) {
        setError("Nenhuma linha de dados encontrada.");
        return;
      }
      
      const firstLine = lines[headerLineIndex];
      if (firstLine.includes(";")) {
        separator = ";";
      } else if (firstLine.includes(",")) {
        separator = ",";
      } else if (firstLine.includes("\t")) {
        separator = "\t";
      } else if (firstLine.includes("|")) {
        separator = "|";
      }
      
      const firstLineClean = firstLine.toLowerCase();
      const isHeader = firstLineClean.includes("chapa") || firstLineClean.includes("nome") || firstLineClean.includes("cargo") || firstLineClean.includes("cpf") || firstLineClean.includes("descri") || firstLineClean.includes("cod");
      
      const startIndex = isHeader ? headerLineIndex + 1 : headerLineIndex;
      
      const crewMap = new Map<string, CrewMember>();
      for (const item of crewList) {
        if (item.cpf) {
          crewMap.set(item.cpf.trim(), item);
        }
      }
      
      let count = 0;
      let skipped = 0;
      
      for (let i = startIndex; i < lines.length; i++) {
        const line = lines[i].trim();
        if (!line) continue;
        
        const parts = line.split(separator).map(p => p.trim().replace(/^["']|["']$/g, ""));
        
        let nome = "";
        let cargo = "MOTORISTA DE DISTRIBUICAO";
        let cpf = "";
        
        if (parts.length >= 4) {
          nome = parts[1].trim().toUpperCase();
          cargo = parts[2].trim().toUpperCase();
          cpf = parts[3].trim();
        } else if (parts.length === 3) {
          nome = parts[0].trim().toUpperCase();
          cargo = parts[1].trim().toUpperCase();
          cpf = parts[2].trim();
        } else {
          skipped++;
          continue;
        }
        
        if (!nome || !cpf) {
          skipped++;
          continue;
        }
        
        let formattedCpf = cpf;
        if (/^\d{11}$/.test(cpf)) {
          formattedCpf = `${cpf.substring(0, 3)}.${cpf.substring(3, 6)}.${cpf.substring(6, 9)}-${cpf.substring(9, 11)}`;
        }
        
        crewMap.set(formattedCpf, { nome, cargo, cpf: formattedCpf });
        count++;
      }
      
      if (count === 0) {
        setError("Nenhum colaborador válido foi extraído. Verifique o formato.");
        return;
      }
      
      const updatedList = Array.from(crewMap.values());
      for (const member of updatedList) {
        await saveCrewMember(member);
      }
      
      setSuccess(`${count} colaboradores processados e cadastrados com sucesso!${skipped > 0 ? ` (${skipped} linhas ignoradas)` : ""}`);
      setCrewPasteText("");
      setTimeout(() => setSuccess(null), 4000);
    } catch (err: any) {
      console.error(err);
      setError("Erro ao processar lote de colaboradores: " + err.message);
    }
  };

  const handleCrewImportFile = (file: File) => {
    setError(null);
    setSuccess(null);
    const isExcel = file.name.endsWith(".xlsx") || file.name.endsWith(".xls") || file.type.includes("sheet") || file.type.includes("excel");

    if (isExcel) {
      const reader = new FileReader();
      reader.onload = (e) => {
        try {
          const data = new Uint8Array(e.target?.result as ArrayBuffer);
          const workbook = XLSX.read(data, { type: "array" });
          const firstSheetName = workbook.SheetNames[0];
          const worksheet = workbook.Sheets[firstSheetName];
          const csvText = XLSX.utils.sheet_to_csv(worksheet, { FS: ";" });
          handleCrewImportText(csvText);
        } catch (err: any) {
          console.error(err);
          setError("Erro ao ler arquivo Excel: " + err.message);
        }
      };
      reader.readAsArrayBuffer(file);
    } else {
      const reader = new FileReader();
      reader.onload = (e) => {
        const text = e.target?.result as string;
        if (!text) return;
        
        const hasReplacementChar = text.includes("\uFFFD");
        if (hasReplacementChar) {
          const isoReader = new FileReader();
          isoReader.onload = (isoEvent) => {
            const isoText = isoEvent.target?.result as string;
            if (isoText) {
              handleCrewImportText(isoText);
            }
          };
          isoReader.readAsText(file, "ISO-8859-1");
        } else {
          handleCrewImportText(text);
        }
      };
      reader.readAsText(file, "UTF-8");
    }
  };

  // Products handlers
  const handleProductImportText = async (text: string) => {
    setError(null);
    setSuccess(null);
    if (!text.trim()) {
      setError("Por favor, cole as informações dos produtos ou selecione um arquivo.");
      return;
    }
    
    try {
      const lines = text.split(/\r?\n/);
      let separator = ";";
      
      let headerLineIndex = 0;
      while (headerLineIndex < lines.length && !lines[headerLineIndex].trim()) {
        headerLineIndex++;
      }
      
      if (headerLineIndex >= lines.length) {
        setError("Nenhuma linha de dados encontrada.");
        return;
      }
      
      const firstLine = lines[headerLineIndex];
      if (firstLine.includes(";")) {
        separator = ";";
      } else if (firstLine.includes(",")) {
        separator = ",";
      } else if (firstLine.includes("\t")) {
        separator = "\t";
      } else if (firstLine.includes("|")) {
        separator = "|";
      }
      
      const firstLineClean = firstLine.toLowerCase();
      const isHeader = firstLineClean.includes("cod") || firstLineClean.includes("descri") || firstLineClean.includes("produto");
      
      const startIndex = isHeader ? headerLineIndex + 1 : headerLineIndex;
      
      const currentProducts = getProductsDatabase();
      const productMap = new Map<string, ProductInfo>();
      for (const item of currentProducts) {
        if (item.codigo) {
          productMap.set(item.codigo.trim(), item);
        }
      }
      
      let count = 0;
      let skipped = 0;
      
      for (let i = startIndex; i < lines.length; i++) {
        const line = lines[i].trim();
        if (!line) continue;
        
        const parts = line.split(separator).map(p => p.trim().replace(/^["']|["']$/g, ""));
        if (parts.length >= 2) {
          const codigo = parts[0].trim();
          const descricao = parts[1].trim().toUpperCase();
          
          if (!codigo || !/^\d+$/.test(codigo) || !descricao) {
            skipped++;
            continue;
          }
          
          let fator = extractFatorFromDescricao(descricao);
          let valor = 0;
          let fatorHecto = 0.05;
          
          const existing = productMap.get(codigo);
          if (existing) {
            fator = existing.fator !== undefined ? existing.fator : fator;
            valor = existing.valor !== undefined ? existing.valor : 0;
            fatorHecto = existing.fatorHecto;
          } else {
            const descLower = descricao.toLowerCase();
            if (descLower.includes("pet 2l") || descLower.includes("pet 2.0l") || descLower.includes("pet 2,0l")) {
              fatorHecto = 0.12;
            } else if (descLower.includes("pet 1l") || descLower.includes("pet 1.0l") || descLower.includes("pet 1,0l")) {
              fatorHecto = 0.12;
            } else if (descLower.includes("pet 2,5l") || descLower.includes("pet 2.5l")) {
              fatorHecto = 0.15;
            } else if (descLower.includes("pet 500ml")) {
              fatorHecto = 0.06;
            } else if (descLower.includes("pet 200ml") || descLower.includes("pet 330ml")) {
              fatorHecto = 0.02;
            } else if (descLower.includes("lata 350ml") || descLower.includes("lt 350ml")) {
              fatorHecto = 0.04;
            } else if (descLower.includes("lata 473ml") || descLower.includes("lt 473ml")) {
              fatorHecto = 0.06;
            } else if (descLower.includes("lata 269ml") || descLower.includes("lt 269ml")) {
              fatorHecto = 0.04;
            } else if (descLower.includes("600ml") || descLower.includes("600 ml")) {
              fatorHecto = 0.07;
            } else if (descLower.includes("1l") || descLower.includes("1 l") || descLower.includes("litrao")) {
              fatorHecto = 0.12;
            } else if (descLower.includes("300ml") || descLower.includes("300 ml")) {
              fatorHecto = 0.07;
            } else if (descLower.includes("330ml") || descLower.includes("330 ml")) {
              fatorHecto = 0.08;
            } else if (descLower.includes("750 ml") || descLower.includes("750ml") || descLower.includes("965ml") || descLower.includes("998ml") || descLower.includes("900ml") || descLower.includes("740ml")) {
              fatorHecto = 0.01;
            } else if (descLower.includes("cervegela") || descLower.includes("garrafeira") || descLower.includes("pote") || descLower.includes("halls") || descLower.includes("trident") || descLower.includes("bubbaloo")) {
              fatorHecto = 0.01;
            }
          }
          
          // Column C (index 2): FATOR
          if (parts.length >= 3 && parts[2]) {
            const rawFator = parts[2].replace(/\D/g, "");
            const parsedFator = parseInt(rawFator, 10);
            if (!isNaN(parsedFator) && parsedFator > 0) {
              fator = parsedFator;
            }
          }

          // Column D (index 3): VALOR
          if (parts.length >= 4 && parts[3]) {
            let rawValStr = parts[3].replace(/R\$\s*/gi, "").replace(/\s/g, "").trim();
            if (rawValStr.includes(",") && rawValStr.includes(".")) {
              rawValStr = rawValStr.replace(/\./g, "").replace(",", ".");
            } else if (rawValStr.includes(",")) {
              rawValStr = rawValStr.replace(",", ".");
            }
            const parsedValor = parseFloat(rawValStr);
            if (!isNaN(parsedValor) && parsedValor >= 0) {
              valor = parsedValor;
            }
          }

          // Column E (index 4): FATOR HECTO
          if (parts.length >= 5 && parts[4]) {
            let rawHectoStr = parts[4].replace(",", ".").replace(/\s/g, "").trim();
            const parsedFatorHecto = parseFloat(rawHectoStr);
            if (!isNaN(parsedFatorHecto) && parsedFatorHecto >= 0) {
              fatorHecto = parsedFatorHecto;
            }
          }
          
          productMap.set(codigo, { codigo, descricao, fator, valor, fatorHecto });
          count++;
        } else {
          skipped++;
        }
      }
      
      if (count === 0) {
        setError("Nenhum produto válido foi extraído. Verifique o formato.");
        return;
      }
      
      const updatedList = Array.from(productMap.values());
      setProductsCache(updatedList);
      setProductsList(updatedList);
      await saveProductsList(updatedList);

      // Recalculate pending requests and vales with new product values
      const { updatedRequests, updatedVales } = recalculateAllRecordsWithProducts(
        updatedList,
        pendingRequests,
        vales,
        records
      );

      for (const req of updatedRequests) {
        await savePendingRequest(req);
      }
      for (const vale of updatedVales) {
        await saveValeEntry(vale);
      }

      window.dispatchEvent(new Event("storage"));
      
      setSuccess(`${count} produtos processados e atualizados na base de dados e replicados para trocas, reposições e vales com sucesso!${skipped > 0 ? ` (${skipped} linhas ignoradas)` : ""}`);
      setProductPasteText("");
      setTimeout(() => setSuccess(null), 4000);
    } catch (err: any) {
      console.error(err);
      setError("Erro ao processar lote de produtos: " + err.message);
    }
  };

  const handleClearAllProducts = async () => {
    try {
      setProductsCache([]);
      setProductsList([]);
      await saveProductsList([]);
      setSelectedProductCodes(new Set());
      setConfirmClearAllProducts(false);
      window.dispatchEvent(new Event("storage"));
      setSuccess("Toda a base de produtos foi removida com sucesso!");
    } catch (err: any) {
      setError("Erro ao apagar base de produtos: " + err.message);
    }
  };

  const handleDeleteSelectedProducts = async () => {
    if (selectedProductCodes.size === 0) return;
    try {
      const currentList = getProductsDatabase();
      const updated = currentList.filter(p => !selectedProductCodes.has(p.codigo));
      setProductsCache(updated);
      setProductsList(updated);
      await saveProductsList(updated);
      const count = selectedProductCodes.size;
      setSelectedProductCodes(new Set());
      window.dispatchEvent(new Event("storage"));
      setSuccess(`${count} produtos selecionados foram apagados da base com sucesso!`);
    } catch (err: any) {
      setError("Erro ao apagar produtos selecionados: " + err.message);
    }
  };

  const handleProductImportFile = (file: File) => {
    setError(null);
    setSuccess(null);
    const isExcel = file.name.endsWith(".xlsx") || file.name.endsWith(".xls") || file.type.includes("sheet") || file.type.includes("excel");

    if (isExcel) {
      const reader = new FileReader();
      reader.onload = async (e) => {
        try {
          const buffer = e.target?.result as ArrayBuffer;
          const parsedProducts = parseProductExcel(buffer);
          if (!parsedProducts || parsedProducts.length === 0) {
            setError("Nenhum produto válido foi extraído do arquivo Excel. Verifique as colunas.");
            return;
          }

          const productMap = new Map<string, ProductInfo>();
          // Preserve existing products
          const currentProducts = getProductsDatabase();
          for (const item of currentProducts) {
            if (item.codigo) {
              productMap.set(item.codigo.trim(), item);
            }
          }
          // Merge / update new products from Excel
          parsedProducts.forEach(p => productMap.set(p.codigo, p));

          const updatedList = Array.from(productMap.values());
          setProductsCache(updatedList);
          setProductsList(updatedList);
          await saveProductsList(updatedList);

          // Recalculate pending requests and vales with new product prices
          const { updatedRequests, updatedVales } = recalculateAllRecordsWithProducts(
            updatedList,
            pendingRequests,
            vales,
            records
          );

          for (const req of updatedRequests) {
            await savePendingRequest(req);
          }
          for (const vale of updatedVales) {
            await saveValeEntry(vale);
          }

          window.dispatchEvent(new Event("storage"));
          setSuccess(`${parsedProducts.length} cadastros de produtos importados do Excel com sucesso e replicados para todas as trocas, reposições e vales! (Total na base: ${updatedList.length})`);
        } catch (err: any) {
          console.error(err);
          setError("Erro ao ler arquivo Excel de produtos: " + err.message);
        }
      };
      reader.readAsArrayBuffer(file);
    } else {
      const reader = new FileReader();
      reader.onload = (e) => {
        const text = e.target?.result as string;
        if (!text) return;
        
        const hasReplacementChar = text.includes("\uFFFD");
        if (hasReplacementChar) {
          const isoReader = new FileReader();
          isoReader.onload = (isoEvent) => {
            const isoText = isoEvent.target?.result as string;
            if (isoText) {
              handleProductImportText(isoText);
            }
          };
          isoReader.readAsText(file, "ISO-8859-1");
        } else {
          handleProductImportText(text);
        }
      };
      reader.readAsText(file, "UTF-8");
    }
  };

  const handleAddProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);

    const codigo = newProductCodigo.trim();
    const descricao = newProductDescricao.trim().toUpperCase();
    const fatorHecto = parseFloat(newProductFatorHecto.trim());
    const fator = parseInt(newProductFator.trim(), 10);
    const valor = parseFloat(newProductValor.trim());

    if (!codigo || !/^\d+$/.test(codigo) || !descricao || isNaN(fatorHecto) || isNaN(fator) || isNaN(valor)) {
      setError("Favor preencher todos os campos corretamente (Fator, Valor e Fator HL válidos).");
      return;
    }

    const currentList = getProductsDatabase();
    let updated: ProductInfo[] = [];

    if (editingProductCodigo) {
      if (codigo !== editingProductCodigo && currentList.some(p => p.codigo === codigo)) {
        setError("Este código de produto já está cadastrado.");
        return;
      }

      updated = currentList.map(p =>
        p.codigo === editingProductCodigo
          ? { codigo, descricao, fator, valor, fatorHecto }
          : p
      );
      setProductsList(updated);
      setProductsCache(updated);
      localStorage.setItem("sstr_products_database", JSON.stringify(updated));
      clearProductsCache();
      window.dispatchEvent(new Event("storage"));
      await saveProductsList(updated);

      setNewProductCodigo("");
      setNewProductDescricao("");
      setNewProductFator("12");
      setNewProductValor("");
      setNewProductFatorHecto("0.05");
      setEditingProductCodigo(null);
      setSuccess(`Produto "${descricao}" atualizado com sucesso!`);
    } else {
      if (currentList.some(p => p.codigo === codigo)) {
        setError("Este código de produto já está cadastrado.");
        return;
      }

      updated = [...currentList, { codigo, descricao, fator, valor, fatorHecto }];
      setProductsList(updated);
      setProductsCache(updated);
      localStorage.setItem("sstr_products_database", JSON.stringify(updated));
      clearProductsCache();
      window.dispatchEvent(new Event("storage"));
      await saveProductsList(updated);

      setNewProductCodigo("");
      setNewProductDescricao("");
      setNewProductFator("12");
      setNewProductValor("");
      setNewProductFatorHecto("0.05");
      setSuccess(`Produto "${descricao}" cadastrado com sucesso!`);
    }

    // Automatically recalculate requests and vales with new product pricing
    if (updated.length > 0) {
      const { updatedRequests, updatedVales } = recalculateAllRecordsWithProducts(
        updated,
        pendingRequests,
        vales,
        records
      );

      for (const req of updatedRequests) {
        await savePendingRequest(req);
      }
      for (const vale of updatedVales) {
        if (!isInversaoOrSwapReq(vale) && !isInversaoOrSwapReq(vale.originalRequest)) {
          await saveValeEntry(vale);
        }
      }
    }

    setTimeout(() => setSuccess(null), 3000);
  };

  const handleDeleteProduct = async (codigo: string) => {
    setError(null);
    setSuccess(null);
    
    const currentList = getProductsDatabase();
    const target = currentList.find(p => p.codigo === codigo);
    if (!target) return;

    if (confirmDeleteProduct !== codigo) {
      setConfirmDeleteProduct(codigo);
      return;
    }

    const updated = currentList.filter(p => p.codigo !== codigo);
    setProductsList(updated);
    setProductsCache(updated);
    localStorage.setItem("sstr_products_database", JSON.stringify(updated));
    clearProductsCache();
    window.dispatchEvent(new Event("storage"));
    await saveProductsList(updated);

    setSuccess(`Produto "${target.descricao}" excluído com sucesso.`);
    setConfirmDeleteProduct(null);
    setTimeout(() => setSuccess(null), 3000);
  };

  const handlePrintEspelho = () => {
    let printedWithNewTab = false;
    const printElement = document.getElementById("espelho-printable-content");
    if (printElement) {
      try {
        const printWindow = window.open("", "_blank");
        if (printWindow) {
          const styles = Array.from(document.querySelectorAll('style, link[rel="stylesheet"]'))
            .map(el => el.outerHTML)
            .join('\n');
          
          printWindow.document.write(`
            <!DOCTYPE html>
            <html>
              <head>
                <title>SSTR - Imprimir Espelho de Reposições</title>
                ${styles}
                <style>
                  body {
                    background-color: white !important;
                    color: black !important;
                    padding: 24px 32px !important;
                    font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif !important;
                    -webkit-print-color-adjust: exact !important;
                    print-color-adjust: exact !important;
                  }
                  #espelho-printable-content {
                    display: block !important;
                    color: black !important;
                  }
                  table {
                    border-collapse: collapse !important;
                    width: 100% !important;
                    margin-top: 16px !important;
                    margin-bottom: 16px !important;
                  }
                  th, td {
                    border: 1px solid #94a3b8 !important;
                    padding: 8px !important;
                    color: black !important;
                  }
                  th {
                    background-color: #f1f5f9 !important;
                    font-weight: bold !important;
                  }
                </style>
              </head>
              <body class="bg-white text-black">
                <div id="espelho-printable-content" class="space-y-6">
                  ${printElement.innerHTML}
                </div>
                <script>
                  window.onload = function() {
                    window.focus();
                    setTimeout(function() {
                      window.print();
                    }, 450);
                  };
                </script>
              </body>
            </html>
          `);
          printWindow.document.close();
          printedWithNewTab = true;
        }
      } catch (e) {
        console.warn("Could not print in a new tab, falling back to window.print()", e);
      }
    }

    if (!printedWithNewTab) {
      try {
        window.focus();
        window.print();
      } catch (e) {
        console.warn("Iframe blocked print dialog:", e);
      }
    }
  };

  if (isPrintingEspelho) {
    return (
      <div className="fixed inset-0 bg-white text-black z-[9999] overflow-y-auto p-8 font-sans" id="espelho-impressao-overlay">
        <div className="max-w-4xl mx-auto space-y-6">
          {/* Print controls */}
          <div className="flex justify-between items-center border-b pb-4 mb-4 no-print">
            <span className="text-sm font-bold text-slate-800">Visualização de Impressão do Espelho</span>
            <div className="flex gap-2">
              <button
                onClick={handlePrintEspelho}
                className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-mono rounded flex items-center gap-1.5 cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5 text-white" /> Confirmar Impressão
              </button>
              <button
                onClick={() => setIsPrintingEspelho(false)}
                className="px-3 py-1.5 bg-slate-200 hover:bg-slate-300 text-slate-800 text-xs font-mono rounded cursor-pointer"
              >
                Voltar
              </button>
            </div>
          </div>

          <div id="espelho-printable-content" className="space-y-6">
            {/* Header */}
            <div className="flex items-center justify-between border-b-2 border-slate-900 pb-4">
              <div className="space-y-1">
                <h1 className="text-xl font-black uppercase tracking-tight">ESPELHO DE REPOSIÇÕES E TROCAS DO DIA</h1>
                <p className="text-xs text-slate-600 uppercase font-mono">SSTR Ambev - Relatório Operacional de Conformidade</p>
              </div>
              <div className="text-right">
                <p className="text-xs font-bold font-mono">DATA DE REFERÊNCIA: {filterEspelhoDate}</p>
                <p className="text-[10px] text-slate-500">Emitido em: {new Date().toLocaleString("pt-BR")}</p>
              </div>
            </div>

            {/* Table */}
            <table className="w-full text-xs border-collapse border border-slate-400">
              <thead>
                <tr className="bg-slate-100 border-b-2 border-slate-400 text-[10px] font-bold uppercase">
                  <th className="p-2 border border-slate-300 text-left">NB</th>
                  <th className="p-2 border border-slate-300 text-left">Razão Social / Cliente</th>
                  <th className="p-2 border border-slate-300 text-left">Produto (SKU - Descrição)</th>
                  <th className="p-2 border border-slate-300 text-center">Qtd / Medida</th>
                  <th className="p-2 border border-slate-300 text-left">Cidade</th>
                  <th className="p-2 border border-slate-300 text-left">N.F. / Mapa</th>
                  <th className="p-2 border border-slate-300 text-left">Setor</th>
                </tr>
              </thead>
              <tbody>
                {espelhoFiltrado.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="p-8 text-center text-slate-500 italic">
                      Nenhuma reposição cadastrada/aprovada na data {filterEspelhoDate}.
                    </td>
                  </tr>
                ) : (
                  espelhoFiltrado.map((item, idx) => (
                    <tr key={idx} className="border-b border-slate-300 hover:bg-slate-50">
                      <td className="p-2 border border-slate-300 font-mono font-bold text-slate-900">{item.nb}</td>
                      <td className="p-2 border border-slate-300 uppercase">
                        <p className="font-bold">{item.razaoSocial}</p>
                        <p className="text-[9px] text-slate-500 font-mono">{item.nomeFantasia}</p>
                      </td>
                      <td className="p-2 border border-slate-300">
                        <strong className="font-mono text-slate-900">#{item.productCode}</strong> - <span className="uppercase text-slate-750">{item.productDesc}</span>
                      </td>
                      <td className="p-2 border border-slate-300 text-center font-mono font-bold text-slate-900">
                        {item.quantidade}/{item.unidadeType === "SKU" ? "SKU" : "UND"}
                      </td>
                      <td className="p-2 border border-slate-300 uppercase font-mono">{item.municipio}</td>
                      <td className="p-2 border border-slate-300 font-mono">
                        <p>NF: {item.nf || "N/A"}</p>
                        <p className="text-[9px] text-slate-500">Mapa: {item.mapa || "N/A"}</p>
                      </td>
                      <td className="p-2 border border-slate-300 font-mono text-slate-600">{item.solicitante}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>

            {/* Footer signature lines */}
            <div className="grid grid-cols-2 gap-8 pt-12 text-center text-[10px] uppercase font-mono">
              <div className="space-y-1">
                <div className="border-t border-slate-400 w-48 mx-auto mt-6"></div>
                <p className="font-bold">CONFERENTE OPERACIONAL</p>
                <p className="text-[9px] text-slate-500">SSTR LOGÍSTICA</p>
              </div>
              <div className="space-y-1">
                <div className="border-t border-slate-400 w-48 mx-auto mt-6"></div>
                <p className="font-bold">SUPERVISÃO / GESTÃO</p>
                <p className="text-[9px] text-slate-500">CONTROLE SSTR</p>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6 text-slate-100 animate-fade-in" id="gestor-cadastros-container">
      
      {/* 1. Header Banner */}
      <div className="bg-slate-900 border border-slate-800 p-5 rounded-2xl shadow-xl flex flex-col md:flex-row md:items-center justify-between gap-4 text-left">
        <div className="space-y-1">
          <h2 className="text-lg font-bold font-display text-white flex items-center gap-2">
            <Shield className="w-5 h-5 text-indigo-400" />
            Central de Cadastros e Equipes
          </h2>
          <p className="text-xs text-slate-400 max-w-2xl font-sans">
            Gerencie credenciais de acesso supervisor, lista de motoristas / ajudantes das rotas operacionais, ou adicione e remova setores do campo (RN's) conforme as contratações e demissões corporativas.
          </p>
        </div>
      </div>

      {/* 2. Horizontal Sub-Tabs bar */}
      <div className="flex border-b border-slate-800 gap-1.5 scrollbar-none overflow-x-auto pb-0.5">
        <button
          onClick={() => { setActiveSubTab("gestores"); setError(null); }}
          className={`px-4 py-2 border-b-2 font-bold text-xs font-mono transition-all flex items-center gap-2 cursor-pointer ${
            activeSubTab === "gestores"
              ? "border-indigo-500 text-white bg-slate-900/40 rounded-t-lg"
              : "border-transparent text-slate-400 hover:text-white"
          }`}
        >
          <Key className="w-3.5 h-3.5" />
          <span>Acessos Supervisor ({managers.length})</span>
        </button>

        <button
          onClick={() => { setActiveSubTab("crew"); setError(null); }}
          className={`px-4 py-2 border-b-2 font-bold text-xs font-mono transition-all flex items-center gap-2 cursor-pointer ${
            activeSubTab === "crew"
              ? "border-indigo-500 text-white bg-slate-900/40 rounded-t-lg"
              : "border-transparent text-slate-400 hover:text-white"
          }`}
        >
          <Users className="w-3.5 h-3.5" />
          <span>Motoristas & Ajudantes ({crewList.length})</span>
        </button>

        <button
          onClick={() => { setActiveSubTab("rns"); setError(null); }}
          className={`px-4 py-2 border-b-2 font-bold text-xs font-mono transition-all flex items-center gap-2 cursor-pointer ${
            activeSubTab === "rns"
              ? "border-indigo-500 text-white bg-slate-900/40 rounded-t-lg"
              : "border-transparent text-slate-400 hover:text-white"
          }`}
        >
          <MapPin className="w-3.5 h-3.5" />
          <span>Setores & RN's do Campo ({repsArray.length})</span>
        </button>

        <button
          onClick={() => { setActiveSubTab("rotas"); setError(null); }}
          className={`px-4 py-2 border-b-2 font-bold text-xs font-mono transition-all flex items-center gap-2 cursor-pointer ${
            activeSubTab === "rotas"
              ? "border-indigo-500 text-white bg-slate-900/40 rounded-t-lg"
              : "border-transparent text-slate-400 hover:text-white"
          }`}
        >
          <MapPin className="w-3.5 h-3.5 text-amber-400" />
          <span>Rotas & Condutores ({routesArray.length})</span>
        </button>

        <button
          onClick={() => { setActiveSubTab("otimizacao"); setError(null); }}
          className={`px-4 py-2 border-b-2 font-bold text-xs font-mono transition-all flex items-center gap-2 cursor-pointer ${
            activeSubTab === "otimizacao"
              ? "border-indigo-500 text-white bg-slate-900/40 rounded-t-lg"
              : "border-transparent text-slate-400 hover:text-white"
          }`}
        >
          <Database className="w-3.5 h-3.5 text-indigo-400" />
          <span>Otimização e Espaço ⚙️</span>
        </button>

        <button
          onClick={() => { setActiveSubTab("pdvs"); setError(null); }}
          className={`px-4 py-2 border-b-2 font-bold text-xs font-mono transition-all flex items-center gap-2 cursor-pointer ${
            activeSubTab === "pdvs"
              ? "border-indigo-500 text-white bg-slate-900/40 rounded-t-lg"
              : "border-transparent text-slate-400 hover:text-white"
          }`}
        >
          <Database className="w-3.5 h-3.5 text-indigo-400" />
          <span>Cadastrar PDVs (NB) 🏪</span>
        </button>

        <button
          onClick={() => { setActiveSubTab("produtos"); setError(null); }}
          className={`px-4 py-2 border-b-2 font-bold text-xs font-mono transition-all flex items-center gap-2 cursor-pointer ${
            activeSubTab === "produtos"
              ? "border-indigo-500 text-white bg-slate-900/40 rounded-t-lg"
              : "border-transparent text-slate-400 hover:text-white"
          }`}
        >
          <Database className="w-3.5 h-3.5 text-emerald-400" />
          <span>Base de Produtos 📦 ({productsList.length})</span>
        </button>
      </div>

      {/* Feedback Notifications */}
      {error && (
        <div className="p-3.5 bg-red-950/40 border border-red-900/40 rounded-xl flex items-start space-x-2 text-red-350 text-[11px] font-mono shadow-md text-left">
          <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
          <span><strong>ERRO:</strong> {error}</span>
        </div>
      )}

      {success && (
        <div className="p-3.5 bg-emerald-950/40 border border-emerald-900/40 rounded-xl flex items-start space-x-2 text-emerald-350 text-[11px] font-mono shadow-md text-left">
          <CheckCircle className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
          <span><strong>SUCESSO:</strong> {success}</span>
        </div>
      )}

      {/* 3. Dynamic Views based on active subtab */}
      {activeSubTab === "gestores" && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start text-left">
          
          {/* Add supervisor credential */}
          <div className="lg:col-span-5 bg-slate-900 border border-slate-800 p-5 rounded-2xl space-y-4">
            <div className="flex items-center space-x-2 text-white border-b border-slate-800 pb-3">
              <UserPlus className="w-4 h-4 text-indigo-400" />
              <h3 className="font-bold text-xs font-mono uppercase tracking-wider">
                {editingManagerUsername ? "Editar Acesso Supervisor" : "Novo Acesso supervisor"}
              </h3>
            </div>

            <form onSubmit={handleAddManager} className="space-y-3.5">
              <div className="space-y-1">
                <label className="text-[10px] font-bold text-slate-400 uppercase font-mono block">Nome Completo</label>
                <input
                  type="text"
                  required
                  placeholder="Ex: Carlos André (Supervisão)"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 rounded-lg p-2 text-xs text-white focus:border-indigo-500 focus:outline-none font-sans"
                />
              </div>

              <div className="space-y-1">
                <label className="text-[10px] font-bold text-slate-400 uppercase font-mono block">Usuário de Login</label>
                <input
                  type="text"
                  required
                  placeholder="Ex: carlos.supervisao"
                  value={newUsername}
                  onChange={(e) => setNewUsername(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 rounded-lg p-2 text-xs text-white focus:border-indigo-500 focus:outline-none font-mono"
                />
              </div>

              <div className="space-y-1">
                <label className="text-[10px] font-bold text-slate-400 uppercase font-mono block">Senha de Acesso</label>
                <input
                  type="text"
                  required
                  placeholder="Defina a senha no PW"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 rounded-lg p-2 text-xs text-white focus:border-indigo-500 focus:outline-none font-mono"
                />
              </div>

              {editingManagerUsername ? (
                <div className="flex gap-2">
                  <button
                    type="submit"
                    className="flex-1 py-2 bg-indigo-600 hover:bg-indigo-700 font-sans font-bold text-xs text-white rounded-lg transition-colors cursor-pointer text-center block shadow-lg shadow-indigo-950/40"
                  >
                    Salvar Alterações
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setNewName("");
                      setNewUsername("");
                      setNewPassword("");
                      setEditingManagerUsername(null);
                    }}
                    className="px-4 py-2 bg-slate-800 hover:bg-slate-750 text-slate-350 hover:text-white font-sans font-semibold text-xs rounded-lg transition-colors cursor-pointer text-center block"
                  >
                    Cancelar
                  </button>
                </div>
              ) : (
                <button
                  type="submit"
                  className="w-full py-2 bg-indigo-600 hover:bg-indigo-700 font-sans font-bold text-xs text-white rounded-lg transition-colors cursor-pointer text-center block shadow-lg shadow-indigo-950/40"
                >
                  Salvar Novo Gestor
                </button>
              )}
            </form>
          </div>

          {/* Supervisor lists */}
          <div className="lg:col-span-7 bg-slate-900 border border-slate-800 p-5 rounded-2xl space-y-4">
            <h3 className="font-bold text-xs text-white font-mono uppercase border-b border-slate-800 pb-3 flex justify-between items-center">
              <span>Supervisores Cadastrados</span>
              <span className="text-[10px] px-2 py-0.5 bg-slate-950 rounded text-slate-400">Total: {managers.length}</span>
            </h3>

            <div className="overflow-x-auto rounded-xl">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-slate-950 border-b border-slate-850 text-slate-450 font-mono text-[9px] uppercase font-bold">
                    <th className="p-3 text-left">Nome Gestor</th>
                    <th className="p-3 text-left">Login</th>
                    <th className="p-3 text-left">Senha</th>
                    <th className="p-3 text-center">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-850">
                  {managers.map(m => (
                    <tr key={m.username} className="hover:bg-slate-950/20">
                      <td className="p-3 font-semibold text-slate-200">{m.name}</td>
                      <td className="p-3 font-mono text-indigo-400">{m.username}</td>
                      <td className="p-3 font-mono text-slate-500">{m.password}</td>
                      <td className="p-3 text-center relative">
                        {confirmDeleteManager === m.username ? (
                          <div className="inline-flex items-center gap-1.5 p-1 bg-slate-950 rounded-lg border border-red-900/60 z-10 animate-fade-in whitespace-nowrap">
                            <span className="text-[9px] text-red-400 font-mono font-bold uppercase pl-1">Excluir?</span>
                            <button
                              onClick={() => executeDeleteManager(m.username)}
                              className="px-2 py-0.5 bg-rose-600 text-white font-sans font-bold rounded text-[9.5px] cursor-pointer"
                            >
                              Sim
                            </button>
                            <button
                              onClick={() => setConfirmDeleteManager(null)}
                              className="px-2 py-0.5 bg-slate-800 text-slate-300 font-sans rounded text-[9.5px] cursor-pointer"
                            >
                              Não
                            </button>
                          </div>
                        ) : (
                          <div className="inline-flex items-center gap-1.5 justify-center">
                            <button
                              onClick={() => {
                                setEditingManagerUsername(m.username);
                                setNewName(m.name);
                                setNewUsername(m.username);
                                setNewPassword(m.password || "");
                                document.getElementById("gestor-rns-container")?.scrollIntoView({ behavior: "smooth" });
                              }}
                              className="p-1 w-7 h-7 inline-flex items-center justify-center rounded-lg border border-slate-800 bg-slate-950 hover:bg-slate-850 text-slate-400 hover:text-indigo-400 cursor-pointer transition-colors"
                              title="Editar supervisor"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              onClick={() => setConfirmDeleteManager(m.username)}
                              disabled={managers.length <= 1}
                              className={`p-1 w-7 h-7 inline-flex items-center justify-center rounded-lg border text-slate-400 transition-colors ${
                                managers.length <= 1
                                  ? "border-slate-850 text-slate-700 cursor-not-allowed"
                                  : "border-slate-800 bg-slate-950 hover:bg-slate-850 hover:text-red-400 cursor-pointer"
                              }`}
                              title="Remover acesso gestor"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {activeSubTab === "crew" && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start text-left bg-slate-950/10" id="gestor-equipe-sub-con">
          
          <div className="lg:col-span-5 space-y-5">
            {/* Add a driver or helper */}
            <div className="bg-slate-900 border border-slate-800 p-5 rounded-2xl space-y-4">
              <div className="flex items-center space-x-2 text-white border-b border-slate-800 pb-3">
                <PlusCircle className="w-4 h-4 text-emerald-400" />
                <h3 className="font-bold text-xs font-mono uppercase tracking-wider">
                  {editingCrewCpf ? "Editar Colaborador (Rota SSTR)" : "Novo Colaborador (Rota SSTR)"}
                </h3>
              </div>

              <form onSubmit={handleAddCrew} className="space-y-3.5">
                <div className="space-y-1">
                  <label className="text-[10px] font-bold text-slate-400 uppercase font-mono block">Nome Completo</label>
                  <input
                    type="text"
                    required
                    placeholder="Nome sem abreviações"
                    value={newCrewNome}
                    onChange={(e) => setNewCrewNome(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg p-2 text-xs text-white focus:border-indigo-500 focus:outline-none font-sans uppercase"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-[10px] font-bold text-slate-400 uppercase font-mono block">Cargo / Atividade</label>
                  <select
                    value={newCrewCargo}
                    onChange={(e) => setNewCrewCargo(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg p-2 text-xs text-white focus:border-indigo-500 focus:outline-none font-mono"
                  >
                    <option value="MOTORISTA DE DISTRIBUICAO">MOTORISTA DE DISTRIBUIÇÃO</option>
                    <option value="AJUDANTE DE DISTRIBUICAO">AJUDANTE DE DISTRIBUIÇÃO</option>
                    <option value="COBRADOR DE DISTRIBUICAO">COBRADOR / OUTRO</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="text-[10px] font-bold text-slate-400 uppercase font-mono block">Nº de CPF</label>
                  <input
                    type="text"
                    required
                    placeholder="Ex: 000.000.000-00"
                    value={newCrewCpf}
                    onChange={(e) => setNewCrewCpf(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg p-2 text-xs text-white focus:border-indigo-500 focus:outline-none font-mono"
                  />
                  <span className="text-[8px] text-slate-500 leading-tight block">Obrigatório para emissão timbrada Ambev nos vales de faturamento.</span>
                </div>

                {editingCrewCpf ? (
                  <div className="flex gap-2">
                    <button
                      type="submit"
                      className="flex-1 py-2 bg-emerald-600 hover:bg-emerald-700 font-sans font-bold text-xs text-white rounded-lg transition-colors cursor-pointer text-center block shadow-lg shadow-emerald-950/40"
                    >
                      Salvar Alterações
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setNewCrewNome("");
                        setNewCrewCpf("");
                        setEditingCrewCpf(null);
                      }}
                      className="px-4 py-2 bg-slate-800 hover:bg-slate-750 text-slate-350 hover:text-white font-sans font-semibold text-xs rounded-lg transition-colors cursor-pointer text-center block"
                    >
                      Cancelar
                    </button>
                  </div>
                ) : (
                  <button
                    type="submit"
                    className="w-full py-2 bg-emerald-600 hover:bg-emerald-700 font-sans font-bold text-xs text-white rounded-lg transition-colors cursor-pointer text-center block shadow-lg shadow-emerald-950/40"
                  >
                    Contratar / Adicionar Integrante
                  </button>
                )}
              </form>
            </div>

            <div className="bg-slate-900 border border-slate-800 p-5 rounded-2xl space-y-4">
              <div className="flex items-center space-x-2 text-white border-b border-slate-800 pb-3">
                <Upload className="w-4 h-4 text-indigo-400" />
                <h3 className="font-bold text-xs font-mono uppercase tracking-wider">Importar em Lote (Motoristas/Ajudantes)</h3>
              </div>

              <div className="space-y-3">
                <p className="text-[9.5px] text-slate-450 leading-relaxed font-sans">
                  Cole as informações de motoristas e ajudantes diretamente. O sistema processará e atualizará a base de colaboradores.
                </p>

                <div className="space-y-1">
                  <label className="text-[10px] font-bold text-slate-400 uppercase font-mono block">Colar Texto (CSV / TXT)</label>
                  <textarea
                    value={crewPasteText}
                    onChange={(e) => setCrewPasteText(e.target.value)}
                    placeholder="G1001;JOAO SILVA;MOTORISTA DE DISTRIBUICAO;123.456.789-00&#10;G1002;PEDRO ALVES;AJUDANTE DE DISTRIBUICAO;987.654.321-11"
                    rows={4}
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg p-2 text-[11px] text-slate-200 focus:border-indigo-500 focus:outline-none font-mono"
                  />
                </div>

                <div className="relative flex py-1 items-center">
                  <div className="flex-grow border-t border-slate-800/60"></div>
                  <span className="flex-shrink mx-2 text-slate-600 font-mono text-[8px] uppercase tracking-wider">Ou Arrastar Arquivo</span>
                  <div className="flex-grow border-t border-slate-800/60"></div>
                </div>

                {/* Drag and Drop File area */}
                <div
                  onDragEnter={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setCrewDragActive(true);
                  }}
                  onDragOver={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setCrewDragActive(true);
                  }}
                  onDragLeave={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setCrewDragActive(false);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setCrewDragActive(false);
                    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
                      handleCrewImportFile(e.dataTransfer.files[0]);
                    }
                  }}
                  onClick={() => {
                    const fileInput = document.getElementById("crew-csv-file-input");
                    if (fileInput) fileInput.click();
                  }}
                  className={`border border-dashed rounded-xl p-4 text-center transition-all duration-150 cursor-pointer ${
                    crewDragActive 
                      ? "border-indigo-500 bg-indigo-950/10" 
                      : "border-slate-800 bg-slate-950/20 hover:bg-slate-950/40 hover:border-slate-700"
                  }`}
                >
                  <input
                    id="crew-csv-file-input"
                    type="file"
                    accept=".csv,.txt,.xlsx,.xls"
                    className="hidden"
                    onChange={(e) => {
                      if (e.target.files && e.target.files[0]) {
                        handleCrewImportFile(e.target.files[0]);
                      }
                    }}
                  />
                  <div className="flex flex-col items-center justify-center space-y-1">
                    <Upload className="w-4 h-4 text-slate-500" />
                    <p className="text-[10px] font-bold text-slate-350">Arraste ou clique para selecionar CSV ou Planilha Excel</p>
                    <p className="text-[8px] text-slate-500 font-mono">Formato: Chapa;Nome;Cargo;CPF ou colunas correspondentes</p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => handleCrewImportText(crewPasteText)}
                  disabled={!crewPasteText.trim()}
                  className={`w-full py-2 rounded-xl font-mono text-xs font-bold transition-all uppercase tracking-wider ${
                    !crewPasteText.trim()
                      ? "bg-slate-850 text-slate-600 border border-slate-800/40 cursor-not-allowed"
                      : "bg-indigo-600 hover:bg-indigo-500 text-white shadow-lg shadow-indigo-950/20 cursor-pointer hover:scale-[1.01]"
                  }`}
                >
                  Processar e Cadastrar Colaboradores
                </button>
              </div>
            </div>
          </div>

          {/* Collapsible Crew List table & search */}
          <div className="lg:col-span-7 bg-slate-900 border border-slate-800 p-5 rounded-2xl space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between border-b border-slate-800 pb-3 gap-2">
              <h3 className="font-bold text-xs text-white font-mono uppercase flex items-center gap-1.5">
                <Briefcase className="w-3.5 h-3.5 text-indigo-400" />
                <span>Base de Colaboradores Importados</span>
              </h3>
              
              <div className="relative shrink-0">
                <Search className="w-3 h-3 text-slate-500 absolute left-2.5 top-2.5" />
                <input
                  type="text"
                  placeholder="Buscar condutor..."
                  value={searchCrew}
                  onChange={(e) => setSearchCrew(e.target.value)}
                  className="w-full sm:w-[150px] bg-slate-950 border border-slate-800 rounded-lg pl-8 pr-2 py-1 text-[11px] text-white focus:outline-none focus:border-indigo-500 font-sans"
                />
              </div>
            </div>

            <div className="overflow-y-auto rounded-xl max-h-[360px] border border-slate-850/40">
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="bg-slate-950/80 sticky top-0 text-slate-450 font-mono text-[9px] uppercase font-bold border-b border-slate-800">
                    <th className="p-3">Nome do Condutor</th>
                    <th className="p-3">Cargo</th>
                    <th className="p-3">CPF</th>
                    <th className="p-3 text-center">Desligar</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-850">
                  {filteredCrew.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="p-8 text-center text-slate-500 font-mono">Nenhum condutor encontrado.</td>
                    </tr>
                  ) : (
                    filteredCrew.map(c => (
                      <tr key={c.cpf} className="hover:bg-slate-950/20">
                        <td className="p-3 font-semibold text-slate-200 uppercase text-[11px]">{c.nome}</td>
                        <td className="p-3 font-mono text-[10px]">
                          <span className={`px-2 py-0.5 rounded font-sans font-bold text-[8.5px] ${
                            c.cargo.includes("MOTORISTA")
                              ? "bg-blue-950 text-blue-400 border border-blue-900/30"
                              : "bg-indigo-950 text-indigo-400 border border-indigo-900/30"
                          }`}>
                            {c.cargo.replace(" DE DISTRIBUICAO", "")}
                          </span>
                        </td>
                        <td className="p-3 font-mono text-slate-400 text-[10.5px]">{c.cpf}</td>
                        <td className="p-3 text-center">
                          {confirmDeleteCrew === c.cpf ? (
                            <div className="inline-flex items-center gap-1.5 p-1 bg-slate-950 rounded-lg border border-red-900/60 animate-fade-in whitespace-nowrap">
                              <span className="text-[9px] text-red-400 font-mono font-bold uppercase pl-1">Excluir?</span>
                              <button
                                onClick={() => executeDeleteCrew(c.cpf)}
                                className="px-2 py-0.5 bg-rose-600 text-white font-sans font-bold rounded text-[9.5px] cursor-pointer"
                              >
                                Sim
                              </button>
                              <button
                                onClick={() => setConfirmDeleteCrew(null)}
                                className="px-2 py-0.5 bg-slate-800 text-slate-300 font-sans rounded text-[9.5px] cursor-pointer"
                              >
                                Não
                              </button>
                            </div>
                          ) : (
                            <div className="inline-flex items-center gap-1.5 justify-center">
                              <button
                                onClick={() => {
                                  setEditingCrewCpf(c.cpf);
                                  setNewCrewNome(c.nome);
                                  setNewCrewCargo(c.cargo);
                                  setNewCrewCpf(c.cpf);
                                  document.getElementById("gestor-rns-container")?.scrollIntoView({ behavior: "smooth" });
                                }}
                                className="p-1 w-7 h-7 inline-flex items-center justify-center rounded-lg border border-slate-800 bg-slate-950 hover:bg-slate-850 text-slate-400 hover:text-emerald-400 cursor-pointer transition-colors"
                                title="Editar colaborador"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              <button
                                onClick={() => setConfirmDeleteCrew(c.cpf)}
                                className="p-1 w-7 h-7 inline-flex items-center justify-center rounded-lg border border-slate-800 bg-slate-950 hover:bg-slate-850 text-slate-400 hover:text-red-400 cursor-pointer transition-colors"
                                title="Desligar e excluir do banco de dados"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {activeSubTab === "rns" && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start text-left bg-slate-950/10" id="gestor-rns-container">
          
          {/* Add a field representative */}
          <div className="lg:col-span-5 space-y-5">
            <div className="bg-slate-900 border border-slate-800 p-5 rounded-2xl space-y-4">
              <div className="flex items-center space-x-2 text-white border-b border-slate-800 pb-3">
                <PlusCircle className="w-4 h-4 text-blue-400" />
                <h3 className="font-bold text-xs font-mono uppercase tracking-wider">
                  {editingRepId ? "Editar Setor / Representante" : "Novo Setor / Representante"}
                </h3>
              </div>

              <form onSubmit={handleAddRep} className="space-y-3.5">
                <div className="space-y-1">
                  <label className="text-[10px] font-bold text-slate-400 uppercase font-mono block">Código do Setor</label>
                  <input
                    type="text"
                    required
                    placeholder="Ex: 609"
                    maxLength={4}
                    value={newRepSetor}
                    onChange={(e) => setNewRepSetor(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg p-2 text-xs text-white focus:border-indigo-500 focus:outline-none font-mono"
                  />
                  <span className="text-[8px] text-slate-550 leading-none block">Código numérico correspondente à divisão do Promax PW.</span>
                </div>

                <div className="space-y-1">
                  <label className="text-[10px] font-bold text-slate-400 uppercase font-mono block">Nome do Representante (RN)</label>
                  <input
                    type="text"
                    required
                    placeholder="Nome do representante de vendas"
                    value={newRepNome}
                    onChange={(e) => setNewRepNome(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg p-2 text-xs text-white focus:border-indigo-500 focus:outline-none font-sans uppercase"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-[10px] font-bold text-slate-400 uppercase font-mono block">CPF do Representante</label>
                  <input
                    type="text"
                    placeholder="Ex: 000.000.000-00"
                    value={newRepCpf}
                    onChange={(e) => setNewRepCpf(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg p-2 text-xs text-white focus:border-indigo-500 focus:outline-none font-mono"
                  />
                  <span className="text-[8px] text-slate-550 leading-none block">Cadastro oficial para emissões, vales e identificação de campo.</span>
                </div>

                <div className="space-y-1">
                  <label className="text-[10px] font-bold text-slate-400 uppercase font-mono block">Gerente de Vendas (GV) / Base</label>
                  <select
                    value={newRepGv}
                    onChange={(e) => setNewRepGv(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg p-2 text-xs text-white focus:border-indigo-500 focus:outline-none font-mono"
                  >
                    <option value="DIEGO">DIEGO (GUERRA)</option>
                    <option value="ERIVAN">ERIVAN (ERIVAN)</option>
                    <option value="OUTRO">OUTRO / GERAL</option>
                  </select>
                </div>

                {editingRepId ? (
                  <div className="flex gap-2">
                    <button
                      type="submit"
                      className="flex-1 py-2 bg-indigo-600 hover:bg-indigo-700 font-sans font-bold text-xs text-white rounded-lg transition-colors cursor-pointer text-center block shadow-lg shadow-indigo-950/40"
                    >
                      Salvar Alterações
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setNewRepSetor("");
                        setNewRepNome("");
                        setNewRepCpf("");
                        setEditingRepId(null);
                      }}
                      className="px-4 py-2 bg-slate-800 hover:bg-slate-750 text-slate-350 hover:text-white font-sans font-semibold text-xs rounded-lg transition-colors cursor-pointer text-center block"
                    >
                      Cancelar
                    </button>
                  </div>
                ) : (
                  <button
                    type="submit"
                    className="w-full py-2 bg-indigo-600 hover:bg-indigo-700 font-sans font-bold text-xs text-white rounded-lg transition-colors cursor-pointer text-center block shadow-lg shadow-indigo-950/40"
                  >
                    Cadastrar Novo Setor
                  </button>
                )}
              </form>
            </div>

            {/* Importação em Lote de RNs */}
            <div className="bg-slate-900 border border-slate-800 p-5 rounded-2xl space-y-4">
              <div className="flex items-center space-x-2 text-white border-b border-slate-800 pb-3">
                <Upload className="w-4 h-4 text-indigo-400" />
                <h3 className="font-bold text-xs font-mono uppercase tracking-wider">
                  Atualizar Base de RNs (Planilha / Lote)
                </h3>
              </div>

              <p className="text-[10.5px] text-slate-400 font-sans leading-relaxed">
                Atualize ou adicione múltiplos representantes ao mesmo tempo. Cole os dados ou arraste uma planilha (.csv, .txt).
              </p>

              <div className="space-y-3">
                {/* Text Area for copy paste */}
                <div className="space-y-1">
                  <label className="text-[9px] font-bold text-slate-400 uppercase font-mono block">Colar Dados (Setor;Nome;CPF ou Setor;Nome;GV)</label>
                  <textarea
                    value={rnPasteText}
                    onChange={(e) => setRnPasteText(e.target.value)}
                    placeholder="600;JOSE THIAGO BATISTA DO NASCIMENTO;084.279.294-55&#10;700;VALDEMIR VANDERLEI GOMES FILHO;105.880.584-32"
                    rows={4}
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg p-2 text-[11px] text-slate-200 focus:border-indigo-500 focus:outline-none font-mono"
                  />
                </div>

                <div className="relative flex py-1 items-center">
                  <div className="flex-grow border-t border-slate-800/60"></div>
                  <span className="flex-shrink mx-2 text-slate-600 font-mono text-[8px] uppercase tracking-wider">Ou Arrastar Planilha</span>
                  <div className="flex-grow border-t border-slate-800/60"></div>
                </div>

                {/* Drag and Drop File area */}
                <div
                  onDragEnter={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setRnDragActive(true);
                  }}
                  onDragOver={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setRnDragActive(true);
                  }}
                  onDragLeave={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setRnDragActive(false);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setRnDragActive(false);
                    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
                      handleRnImportFile(e.dataTransfer.files[0]);
                    }
                  }}
                  onClick={() => {
                    const fileInput = document.getElementById("rn-csv-file-input");
                    if (fileInput) fileInput.click();
                  }}
                  className={`border border-dashed rounded-xl p-4 text-center transition-all duration-150 cursor-pointer ${
                    rnDragActive 
                      ? "border-indigo-500 bg-indigo-950/10" 
                      : "border-slate-800 bg-slate-950/20 hover:bg-slate-950/40 hover:border-slate-700"
                  }`}
                >
                  <input
                    id="rn-csv-file-input"
                    type="file"
                    accept=".csv,.txt,.xlsx,.xls"
                    className="hidden"
                    onChange={(e) => {
                      if (e.target.files && e.target.files[0]) {
                        handleRnImportFile(e.target.files[0]);
                      }
                    }}
                  />
                  <div className="flex flex-col items-center justify-center space-y-1">
                    <Upload className="w-4 h-4 text-slate-500" />
                    <p className="text-[10px] font-bold text-slate-350">Arraste ou clique para selecionar CSV ou Planilha Excel</p>
                    <p className="text-[8px] text-slate-500 font-mono">Formato: Setor;Nome;GV ou colunas correspondentes</p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => handleRnImportText(rnPasteText)}
                  disabled={!rnPasteText.trim()}
                  className={`w-full py-2 rounded-xl font-mono text-xs font-bold transition-all uppercase tracking-wider ${
                    !rnPasteText.trim()
                      ? "bg-slate-850 text-slate-600 border border-slate-800/40 cursor-not-allowed"
                      : "bg-indigo-600 hover:bg-indigo-500 text-white shadow-lg shadow-indigo-950/20 cursor-pointer hover:scale-[1.01]"
                  }`}
                >
                  Processar e Atualizar RNs
                </button>
              </div>
            </div>
          </div>

          {/* List layout of representatives */}
          <div className="lg:col-span-7 bg-slate-900 border border-slate-800 p-5 rounded-2xl space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between border-b border-slate-800 pb-3 gap-2">
              <h3 className="font-bold text-xs text-white font-mono uppercase flex items-center gap-1.5">
                <MapPin className="w-3.5 h-3.5 text-blue-400" />
                <span>Relação de Representantes de Negócios (RN)</span>
              </h3>
              
              <div className="relative shrink-0">
                <Search className="w-3 h-3 text-slate-500 absolute left-2.5 top-2.5" />
                <input
                  type="text"
                  placeholder="Buscar setor..."
                  value={searchRep}
                  onChange={(e) => setSearchRep(e.target.value)}
                  className="w-full sm:w-[150px] bg-slate-950 border border-slate-800 rounded-lg pl-8 pr-2 py-1 text-[11px] text-white focus:outline-none focus:border-indigo-500 font-sans"
                />
              </div>
            </div>

            <div className="overflow-y-auto rounded-xl max-h-[360px] border border-slate-850/40 animate-fade-in">
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="bg-slate-950/80 sticky top-0 text-slate-450 font-mono text-[9px] uppercase font-bold border-b border-slate-800">
                    <th className="p-3">Setor</th>
                    <th className="p-3">Representante (RN)</th>
                    <th className="p-3">CPF</th>
                    <th className="p-3">Gerente (GV) / Base</th>
                    <th className="p-3 text-center">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-850">
                  {filteredReps.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="p-8 text-center text-slate-500 font-mono">Nenhum setor encontrado.</td>
                    </tr>
                  ) : (
                    filteredReps.sort((a,b) => a.setor.localeCompare(b.setor)).map(r => (
                      <tr key={r.setor} className="hover:bg-slate-950/20">
                        <td className="p-3 font-mono text-indigo-400 font-bold">Setor {r.setor}</td>
                        <td className="p-3 font-semibold text-slate-200 uppercase text-[11px]">{r.nome}</td>
                        <td className="p-3 font-mono text-slate-400 text-[10.5px]">{r.cpf || "-"}</td>
                        <td className="p-3 font-mono text-slate-300">
                          <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                            r.gv === "DIEGO" 
                              ? "bg-blue-950/80 text-blue-300 border border-blue-800/60" 
                              : r.gv === "ERIVAN" 
                                ? "bg-emerald-950/80 text-emerald-300 border border-emerald-800/60" 
                                : "bg-slate-900 text-slate-400 border border-slate-800"
                          }`}>
                            GV {r.gv}
                          </span>
                        </td>
                        <td className="p-3 text-center">
                          {confirmDeleteRep === r.setor ? (
                            <div className="inline-flex items-center gap-1.5 p-1 bg-slate-950 rounded-lg border border-red-900/60 animate-fade-in whitespace-nowrap">
                              <span className="text-[9px] text-red-400 font-mono font-bold uppercase pl-1">Excluir?</span>
                              <button
                                onClick={() => executeDeleteRep(r.setor)}
                                className="px-2 py-0.5 bg-rose-600 text-white font-sans font-bold rounded text-[9.5px] cursor-pointer"
                              >
                                Sim
                              </button>
                              <button
                                onClick={() => setConfirmDeleteRep(null)}
                                className="px-2 py-0.5 bg-slate-800 text-slate-300 font-sans rounded text-[9.5px] cursor-pointer"
                              >
                                Não
                              </button>
                            </div>
                          ) : (
                            <div className="inline-flex items-center gap-1.5 justify-center">
                              <button
                                onClick={() => {
                                  setEditingRepId(r.setor);
                                  setNewRepSetor(r.setor);
                                  setNewRepNome(r.nome);
                                  setNewRepCpf(r.cpf || "");
                                  setNewRepGv(r.gv || "DIEGO");
                                  document.getElementById("gestor-rns-container")?.scrollIntoView({ behavior: "smooth" });
                                }}
                                className="p-1 w-7 h-7 inline-flex items-center justify-center rounded-lg border border-slate-800 bg-slate-950 hover:bg-slate-850 text-slate-400 hover:text-indigo-400 cursor-pointer transition-colors"
                                title="Editar setor / representante"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              <button
                                onClick={() => setConfirmDeleteRep(r.setor)}
                                className="p-1 w-7 h-7 inline-flex items-center justify-center rounded-lg border border-slate-800 bg-slate-950 hover:bg-slate-850 text-slate-400 hover:text-red-400 cursor-pointer transition-colors"
                                title="Remover setor do banco de dados"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {activeSubTab === "rotas" && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start text-left bg-slate-950/10" id="gestor-rotas-container">
          
          <div className="lg:col-span-5 space-y-5">
            {/* Add a route driver mapping */}
            <div className="bg-slate-900 border border-slate-800 p-5 rounded-2xl space-y-4">
              <div className="flex items-center space-x-2 text-white border-b border-slate-800 pb-3">
                <PlusCircle className="w-4 h-4 text-amber-400" />
                <h3 className="font-bold text-xs font-mono uppercase tracking-wider">
                  {editingRouteCode ? "Editar Rota / Condutor" : "Nova Rota / Condutor"}
                </h3>
              </div>

              <form onSubmit={handleAddRoute} className="space-y-3.5">
                <div className="space-y-1">
                  <label className="text-[10px] font-bold text-slate-400 uppercase font-mono block">Código da Rota</label>
                  <input
                    type="text"
                    required
                    placeholder="Ex: R124"
                    maxLength={6}
                    value={newRouteCode}
                    onChange={(e) => setNewRouteCode(e.target.value)}
                    disabled={!!editingRouteCode}
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg p-2 text-xs text-white focus:border-indigo-500 focus:outline-none font-mono uppercase"
                  />
                  <span className="text-[8px] text-slate-550 leading-none block">Código de rota operacional (Ex: R101, R124).</span>
                </div>

                <div className="space-y-1">
                  <label className="text-[10px] font-bold text-slate-400 uppercase font-mono block">Nome do Condutor (Motorista)</label>
                  <input
                    type="text"
                    required
                    placeholder="Nome completo do motorista"
                    value={newRouteDriverName}
                    onChange={(e) => setNewRouteDriverName(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg p-2 text-xs text-white focus:border-indigo-500 focus:outline-none font-sans uppercase"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-[10px] font-bold text-slate-400 uppercase font-mono block">Veículo / Tipo</label>
                  <select
                    value={newRouteVehicle}
                    onChange={(e) => setNewRouteVehicle(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg p-2 text-xs text-white focus:border-indigo-500 focus:outline-none font-mono"
                  >
                    <option value="Motorista de Distribuição">Motorista de Distribuição</option>
                    <option value="Ajudante de Distribuição">Ajudante de Distribuição</option>
                    <option value="Ajudante de Distribuição II">Ajudante de Distribuição II</option>
                  </select>
                </div>

                {editingRouteCode ? (
                  <div className="flex gap-2">
                    <button
                      type="submit"
                      className="flex-1 py-2 bg-amber-600 hover:bg-amber-700 font-sans font-bold text-xs text-white rounded-lg transition-colors cursor-pointer text-center block shadow-lg shadow-amber-950/40"
                    >
                      Salvar Alterações
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setNewRouteCode("");
                        setNewRouteDriverName("");
                        setEditingRouteCode(null);
                      }}
                      className="px-4 py-2 bg-slate-800 hover:bg-slate-750 text-slate-350 hover:text-white font-sans font-semibold text-xs rounded-lg transition-colors cursor-pointer text-center block"
                    >
                      Cancelar
                    </button>
                  </div>
                ) : (
                  <button
                    type="submit"
                    className="w-full py-2 bg-amber-600 hover:bg-amber-700 font-sans font-bold text-xs text-white rounded-lg transition-colors cursor-pointer text-center block shadow-lg shadow-amber-950/40"
                  >
                    Cadastrar Nova Rota
                  </button>
                )}
              </form>
            </div>

            {/* Importar em Lote (Rotas) */}
            <div className="bg-slate-900 border border-slate-800 p-5 rounded-2xl space-y-4">
              <div className="flex items-center space-x-2 text-white border-b border-slate-800 pb-3">
                <Upload className="w-4 h-4 text-indigo-400" />
                <h3 className="font-bold text-xs font-mono uppercase tracking-wider">Importar em Lote (Rotas)</h3>
              </div>

              <div className="space-y-3">
                <p className="text-[9.5px] text-slate-450 leading-relaxed font-sans">
                  Cole as informações de rotas diretamente. O sistema processará e atualizará a base de rotas.
                </p>

                <div className="space-y-1">
                  <label className="text-[10px] font-bold text-slate-400 uppercase font-mono block">Colar Texto (CSV / TXT)</label>
                  <textarea
                    value={routePasteText}
                    onChange={(e) => setRoutePasteText(e.target.value)}
                    placeholder="R101;EDENILSON DE SOUSA SILVA;Motorista de Distribuição&#10;R102;VITOR MACENA GOMES;Ajudante de Distribuição"
                    rows={4}
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg p-2 text-[11px] text-slate-200 focus:border-indigo-500 focus:outline-none font-mono"
                  />
                </div>

                <div className="relative flex py-1 items-center">
                  <div className="flex-grow border-t border-slate-800/60"></div>
                  <span className="flex-shrink mx-2 text-slate-600 font-mono text-[8px] uppercase tracking-wider">Ou Arrastar Arquivo</span>
                  <div className="flex-grow border-t border-slate-800/60"></div>
                </div>

                {/* Drag and Drop File area */}
                <div
                  onDragEnter={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setRouteDragActive(true);
                  }}
                  onDragOver={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setRouteDragActive(true);
                  }}
                  onDragLeave={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setRouteDragActive(false);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setRouteDragActive(false);
                    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
                      handleRouteImportFile(e.dataTransfer.files[0]);
                    }
                  }}
                  onClick={() => {
                    const fileInput = document.getElementById("route-csv-file-input");
                    if (fileInput) fileInput.click();
                  }}
                  className={`border border-dashed rounded-xl p-4 text-center transition-all duration-150 cursor-pointer ${
                    routeDragActive 
                      ? "border-indigo-500 bg-indigo-950/10" 
                      : "border-slate-800 bg-slate-950/20 hover:bg-slate-950/40 hover:border-slate-700"
                  }`}
                >
                  <input
                    id="route-csv-file-input"
                    type="file"
                    accept=".csv,.txt,.xlsx,.xls"
                    className="hidden"
                    onChange={(e) => {
                      if (e.target.files && e.target.files[0]) {
                        handleRouteImportFile(e.target.files[0]);
                      }
                    }}
                  />
                  <div className="flex flex-col items-center justify-center space-y-1">
                    <Upload className="w-4 h-4 text-slate-500" />
                    <p className="text-[10px] font-bold text-slate-350">Arraste ou clique para selecionar CSV ou Planilha Excel</p>
                    <p className="text-[8px] text-slate-500 font-mono">Formato: Rota;Nome;Cargo ou colunas correspondentes</p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => handleRouteImportText(routePasteText)}
                  disabled={!routePasteText.trim()}
                  className={`w-full py-2 rounded-xl font-mono text-xs font-bold transition-all uppercase tracking-wider ${
                    !routePasteText.trim()
                      ? "bg-slate-850 text-slate-600 border border-slate-800/40 cursor-not-allowed"
                      : "bg-indigo-600 hover:bg-indigo-500 text-white shadow-lg shadow-indigo-950/20 cursor-pointer hover:scale-[1.01]"
                  }`}
                >
                  Processar e Cadastrar Rotas
                </button>
              </div>
            </div>
          </div>

          {/* List layout of routes */}
          <div className="lg:col-span-7 bg-slate-900 border border-slate-800 p-5 rounded-2xl space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between border-b border-slate-800 pb-3 gap-2">
              <h3 className="font-bold text-xs text-white font-mono uppercase flex items-center gap-1.5">
                <MapPin className="w-3.5 h-3.5 text-amber-400" />
                <span>Relação de Rotas Operacionais (SSTR)</span>
              </h3>
              
              <div className="relative shrink-0">
                <Search className="w-3 h-3 text-slate-500 absolute left-2.5 top-2.5" />
                <input
                  type="text"
                  placeholder="Buscar rota..."
                  value={searchRoute}
                  onChange={(e) => setSearchRoute(e.target.value)}
                  className="w-full sm:w-[150px] bg-slate-950 border border-slate-800 rounded-lg pl-8 pr-2 py-1 text-[11px] text-white focus:outline-none focus:border-indigo-500 font-sans"
                />
              </div>
            </div>

            <div className="overflow-y-auto rounded-xl max-h-[360px] border border-slate-850/40 animate-fade-in">
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="bg-slate-950/80 sticky top-0 text-slate-450 font-mono text-[9px] uppercase font-bold border-b border-slate-800">
                    <th className="p-3">Rota</th>
                    <th className="p-3">Condutor (Motorista)</th>
                    <th className="p-3">Veículo / Cargo</th>
                    <th className="p-3 text-center">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-850">
                  {filteredRoutes.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="p-8 text-center text-slate-500 font-mono">Nenhuma rota encontrada.</td>
                    </tr>
                  ) : (
                    filteredRoutes.sort((a,b) => a.rota.localeCompare(b.rota, undefined, {numeric: true})).map(r => (
                      <tr key={r.rota} className="hover:bg-slate-950/20">
                        <td className="p-3 font-mono text-amber-400 font-bold">{r.rota}</td>
                        <td className="p-3 font-semibold text-slate-200 uppercase text-[11px]">{r.nome}</td>
                        <td className="p-3 font-mono text-slate-400 text-[10.5px]">{r.veiculo}</td>
                        <td className="p-3 text-center">
                          {confirmDeleteRoute === r.rota ? (
                            <div className="inline-flex items-center gap-1.5 p-1 bg-slate-950 rounded-lg border border-red-900/60 animate-fade-in whitespace-nowrap">
                              <span className="text-[9px] text-red-400 font-mono font-bold uppercase pl-1">Excluir?</span>
                              <button
                                onClick={() => executeDeleteRoute(r.rota)}
                                className="px-2 py-0.5 bg-rose-600 text-white font-sans font-bold rounded text-[9.5px] cursor-pointer"
                              >
                                Sim
                              </button>
                              <button
                                onClick={() => setConfirmDeleteRoute(null)}
                                className="px-2 py-0.5 bg-slate-800 text-slate-300 font-sans rounded text-[9.5px] cursor-pointer"
                              >
                                Não
                              </button>
                            </div>
                          ) : (
                            <div className="inline-flex items-center gap-1.5 justify-center">
                              <button
                                onClick={() => {
                                  setEditingRouteCode(r.rota);
                                  setNewRouteCode(r.rota);
                                  setNewRouteDriverName(r.nome);
                                  setNewRouteVehicle(r.veiculo || "Motorista de Distribuição");
                                  document.getElementById("gestor-rotas-container")?.scrollIntoView({ behavior: "smooth" });
                                }}
                                className="p-1 w-7 h-7 inline-flex items-center justify-center rounded-lg border border-slate-800 bg-slate-950 hover:bg-slate-850 text-slate-400 hover:text-amber-400 cursor-pointer transition-colors"
                                title="Editar rota / condutor"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              <button
                                onClick={() => setConfirmDeleteRoute(r.rota)}
                                className="p-1 w-7 h-7 inline-flex items-center justify-center rounded-lg border border-slate-800 bg-slate-950 hover:bg-slate-850 text-slate-400 hover:text-red-400 cursor-pointer transition-colors"
                                title="Remover rota do banco de dados"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {activeSubTab === "otimizacao" && (
        <div className="bg-slate-900 border border-slate-800 p-6 rounded-2xl space-y-8 text-left">
          
          {/* Section 1: Memory optimization details */}
          <div className="space-y-4">
            <div className="flex items-center space-x-2 text-white border-b border-slate-800 pb-3">
              <Database className="w-5 h-5 text-indigo-400 animate-pulse" />
              <h3 className="font-bold text-sm font-mono uppercase tracking-wider">Otimização de Memória e Monitoramento</h3>
            </div>

            <p className="text-xs text-slate-300 leading-relaxed font-sans">
              Os navegadores de celulares utilizam uma memória de armazenamento local restrita chamada <strong>LocalStorage (com limite rígido de 5.0MB)</strong>. Como o aplicativo armazena fotos de avarias e canhotos em formato compactado de texto (Base64), o fluxo constante de dezenas de solicitações pode, em algumas semanas, preencher essa cota e travar o envio de novas fotos.
            </p>

            {/* Diagnostic Widget */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 font-mono">
              <div className="p-4 bg-slate-950 border border-slate-850 rounded-xl space-y-1">
                <span className="text-[10px] text-slate-400 uppercase">MEMÓRIA UTILIZADA</span>
                <div className="flex items-baseline gap-1.5">
                  <span className="text-lg font-bold text-indigo-400">{storageReport.usedKb} KB</span>
                  <span className="text-[9px] text-slate-500">de 5.120 KB</span>
                </div>
                <div className="w-full bg-slate-850 h-1.5 rounded-full overflow-hidden mt-2">
                  <div 
                    className={`h-full rounded-full transition-all duration-500 ${
                      storageReport.limitPercent > 80 ? "bg-red-500" : storageReport.limitPercent > 50 ? "bg-yellow-500" : "bg-emerald-500"
                    }`}
                    style={{ width: `${storageReport.limitPercent}%` }}
                  ></div>
                </div>
                <span className="text-[9px] text-slate-500 block text-right font-bold mt-1">{storageReport.limitPercent}% do limite</span>
              </div>

              <div className="p-4 bg-slate-950 border border-slate-850 rounded-xl space-y-1">
                <span className="text-[10px] text-slate-400 uppercase">SOLICITAÇÕES ACTIVAS</span>
                <div className="text-lg font-bold text-slate-200">{storageReport.requestsCount} regs</div>
                <span className="text-[9px] text-slate-500 block mt-1">
                  {storageReport.requestsWithImagesCount} contêm foto ativa (Base64)
                </span>
              </div>

              <div className="p-4 bg-slate-950 border border-slate-850 rounded-xl space-y-1">
                <span className="text-[10px] text-slate-400 uppercase">VALES DE FATURAMENTO</span>
                <div className="text-lg font-bold text-slate-200">{storageReport.valesCount} gerados</div>
                <span className="text-[9px] text-slate-500 block mt-1">Otimizados na nuvem</span>
              </div>

              <div className="p-4 bg-slate-950 border border-slate-850 rounded-xl space-y-1">
                <span className="text-[10px] text-slate-400 uppercase">REPOSIÇÕES / DEVOLUÇÕES</span>
                <div className="text-lg font-bold text-slate-200">
                  {storageReport.recordsCount} trocas <span className="text-[9px] text-slate-500 font-normal">({storageReport.batchesCount} lotes)</span>
                </div>
                <span className="text-[9px] text-slate-500 block mt-1">Histórico fiscal sincronizado</span>
              </div>
            </div>

            {/* Action Optimization Box */}
            <div className="p-4 bg-indigo-950/25 border border-indigo-900/35 rounded-xl space-y-4">
              <div className="space-y-1.5 text-left">
                <span className="text-indigo-400 font-bold text-[11px] font-mono uppercase block flex items-center gap-1.5">
                  💡 SOLUÇÃO LOCAL: Varredura Completa e Encolhimento de Imagens
                </span>
                <p className="text-[11px] text-indigo-200/80 leading-relaxed font-sans">
                  Para permitir o uso contínuo da plataforma <strong>infinitamente e sem travar</strong>, implementamos um motor que limpa as fotos (dados pesados de imagem) de solicitações antigas já processadas (em status <strong>"Cadastrado"</strong> ou <strong>"Reprovado"</strong>). Isto preserva 100% das informações essenciais (valores, motoristas, motivos, CPFs, e comprovantes digitais de assinatura) e reduz o tamanho físico de cada registro de 100KB para 0.05KB (99.9% de economia!).
                </p>
              </div>

              <div className="flex flex-col sm:flex-row gap-3 items-center pt-1">
                <button
                  type="button"
                  onClick={handleOptimizeStorage}
                  className="w-full sm:w-auto px-5 py-2.5 bg-indigo-600 hover:bg-indigo-500 text-white font-mono text-[11px] font-extrabold rounded-xl shadow-lg hover:shadow-indigo-900/40 cursor-pointer active:scale-95 transition-all uppercase tracking-wide flex items-center justify-center gap-2 shrink-0 animate-pulse hover:animate-none"
                >
                  <Database className="w-4 h-4" />
                  <span>Executar Varredura e Otimizar Memória Agora</span>
                </button>
                <div className="text-[9.5px] text-slate-450 font-sans leading-snug text-left sm:pl-2">
                  ✓ <strong>Totalmente Seguro:</strong> Mantém todas as assinaturas digitais, dados fiscais de notas e relatórios. Apenas imagens de solicitações já resolvidas são removidas do navegador.
                </div>
              </div>
            </div>
          </div>

          {/* Section 2: Annual Report & Cycle Closure (Purge) */}
          <div className="space-y-5 border-t border-slate-800 pt-6">
            <div className="flex items-center space-x-2 text-white">
              <Calendar className="w-5 h-5 text-amber-500" />
              <h3 className="font-bold text-sm font-mono uppercase tracking-wider text-amber-500">Fechamento de Faturamento e Relatório Anual (Reset de Banco)</h3>
            </div>

            <div className="bg-amber-950/15 border border-amber-900/30 p-4 rounded-xl text-left space-y-2">
              <p className="text-[11.5px] text-amber-200 leading-relaxed font-sans">
                Anualmente, para garantir que o sistema não perca velocidade e se mantenha rápido, o gestor do armazém deve realizar o <strong>Fechamento de Ciclo</strong>. Esse procedimento gera um relatório completo consolidado (JSON) contendo todas as transações, vales e registros de trocas/reposições do ano para auditoria externa ou importação de planilhas. Em seguida, o sistema realiza um <strong>Reset Completo e Seguro</strong> das atividades do período.
              </p>
              <div className="text-[10px] text-amber-300/80 font-mono flex items-center gap-1.5 uppercase tracking-wide font-bold">
                ⚠️ CUIDADO: O RESET IRÁ APAGAR TODOS OS REGISTROS DE TROCAS, VALES E SOLICITAÇÕES DO SISTEMA (LOCAL E NUVEM).
              </div>
            </div>

            {/* Interactive Step-by-Step Closure Wizard */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 font-sans">
              
              {/* Step 1 */}
              <div className={`p-4 rounded-xl border flex flex-col justify-between space-y-3 transition-colors ${
                backupDone ? "bg-emerald-950/20 border-emerald-900/40" : "bg-slate-950 border-slate-850"
              }`}>
                <div className="space-y-1.5">
                  <div className="flex justify-between items-center">
                    <span className="text-[10px] font-mono font-bold text-slate-450 uppercase tracking-widest">PASSO 1</span>
                    <span className={`text-[8.5px] font-mono px-2 py-0.5 rounded font-bold uppercase ${
                      backupDone ? "bg-emerald-900 text-emerald-350" : "bg-amber-900 text-amber-300"
                    }`}>
                      {backupDone ? "COMPLETO" : "PENDENTE"}
                    </span>
                  </div>
                  <h4 className="font-bold text-xs text-slate-200 flex items-center gap-1.5">
                    <Download className="w-4 h-4 text-indigo-400" /> Baixar Compilado Anual
                  </h4>
                  <p className="text-[10.5px] text-slate-400 leading-relaxed">
                    Exporta e faz backup de absolutamente todas as solicitações de representantes, vales faturados, registros de trocas e devoluções em um único arquivo unificado (.json).
                  </p>
                </div>

                <div className="pt-2">
                  <button
                    type="button"
                    onClick={handleExportAnnualReport}
                    className="w-full py-2 bg-indigo-600 hover:bg-indigo-500 active:scale-95 text-white font-mono text-[10px] font-bold rounded-lg cursor-pointer transition-all uppercase tracking-wide flex items-center justify-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Gerar e Baixar Backup</span>
                  </button>
                </div>
              </div>

              {/* Step 2 */}
              <div className={`p-4 rounded-xl border flex flex-col justify-between space-y-3 transition-colors ${
                confirmCheckbox ? "bg-emerald-950/20 border-emerald-900/40" : "bg-slate-950 border-slate-850"
              }`}>
                <div className="space-y-1.5">
                  <div className="flex justify-between items-center">
                    <span className="text-[10px] font-mono font-bold text-slate-450 uppercase tracking-widest">PASSO 2</span>
                    <span className={`text-[8.5px] font-mono px-2 py-0.5 rounded font-bold uppercase ${
                      confirmCheckbox ? "bg-emerald-900 text-emerald-350" : "bg-slate-800 text-slate-500"
                    }`}>
                      {confirmCheckbox ? "CONFIRMADO" : "AGUARDANDO"}
                    </span>
                  </div>
                  <h4 className="font-bold text-xs text-slate-200 flex items-center gap-1.5">
                    <Shield className="w-4 h-4 text-amber-400" /> Declaração de Guarda
                  </h4>
                  <p className="text-[10.5px] text-slate-400 leading-relaxed">
                    Confirme que o arquivo baixado no Passo 1 foi salvo e está em local seguro (servidor do armazém, e-mail, HD ou drive em nuvem).
                  </p>
                </div>

                <div className="pt-2">
                  <label className="flex items-start gap-2.5 p-2 bg-slate-900/60 rounded-lg border border-slate-800 cursor-pointer text-[10px] text-slate-350 hover:text-white transition-all select-none">
                    <input
                      type="checkbox"
                      disabled={!backupDone}
                      checked={confirmCheckbox}
                      onChange={(e) => setConfirmCheckbox(e.target.checked)}
                      className="mt-0.5 rounded bg-slate-950 border-slate-800 text-indigo-600 focus:ring-0 cursor-pointer disabled:opacity-50"
                    />
                    <span>Confirmo que baixei e salvei o Backup de forma segura e permanente.</span>
                  </label>
                </div>
              </div>

              {/* Step 3 */}
              <div className={`p-4 rounded-xl border flex flex-col justify-between space-y-3 transition-colors ${
                backupDone && confirmCheckbox ? "bg-amber-950/10 border-amber-900/40" : "bg-slate-950/40 border-slate-850 opacity-60"
              }`}>
                <div className="space-y-1.5">
                  <div className="flex justify-between items-center">
                    <span className="text-[10px] font-mono font-bold text-slate-450 uppercase tracking-widest">PASSO 3</span>
                    <span className="text-[8.5px] font-mono px-2 py-0.5 bg-rose-950 text-rose-400 rounded font-bold uppercase">
                      CRÍTICO
                    </span>
                  </div>
                  <h4 className="font-bold text-xs text-rose-400 flex items-center gap-1.5">
                    <Trash2 className="w-4 h-4" /> Reset e Reinício de Ciclo
                  </h4>
                  <p className="text-[10.5px] text-slate-400 leading-relaxed">
                    Zera todas as transações, vales e devoluções de uma só vez do local e da nuvem. O quadro de Gestores, Motoristas e Setores ativos NÃO será apagado.
                  </p>
                </div>

                <div className="space-y-2 pt-1">
                  <div className="space-y-1">
                    <span className="text-[9px] text-slate-400 font-mono block">DIGITE COM CONFIRMAÇÃO PARA LIBERAR:</span>
                    <input
                      type="text"
                      disabled={!backupDone || !confirmCheckbox}
                      value={confirmInputText}
                      onChange={(e) => setConfirmInputText(e.target.value)}
                      placeholder="ZERAR-SSTR"
                      className="w-full text-center px-2 py-1 bg-slate-950 border border-slate-800 focus:border-rose-900 text-[10.5px] text-slate-200 font-mono rounded focus:outline-none uppercase placeholder:text-slate-705"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={handleResetAnnualCycle}
                    disabled={!backupDone || !confirmCheckbox || confirmInputText.trim().toUpperCase() !== "ZERAR-SSTR"}
                    className="w-full py-2 bg-rose-600 hover:bg-rose-500 disabled:bg-slate-850 text-white disabled:text-slate-500 font-mono text-[10px] font-extrabold rounded-lg cursor-pointer disabled:cursor-not-allowed transition-all uppercase tracking-wide flex items-center justify-center gap-1.5"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Zerar Ciclos do SSTR</span>
                  </button>
                </div>
              </div>

            </div>

          </div>

        </div>
      )}

      {false && activeSubTab === "criar_solicitacao" && (
        <div className="bg-slate-900 border border-slate-800 p-6 rounded-2xl space-y-6 text-left animate-fade-in">
          <div className="flex flex-col md:flex-row md:items-center justify-between border-b border-slate-800 pb-4 gap-2">
            <div>
              <h3 className="font-bold text-sm font-mono uppercase tracking-wider text-emerald-400 flex items-center gap-2">
                <PlusCircle className="w-5 h-5 text-emerald-400" />
                Gerar Nova Solicitação (Supervisor)
              </h3>
              <p className="text-[11px] text-slate-400 font-sans mt-1">
                Utilize este painel para registrar manualmente trocas, devoluções, inversões e faltas diretamente no sistema, simulando a visão de campo.
              </p>
            </div>
            <div className="text-[10px] bg-slate-950 border border-slate-850 px-3 py-1.5 rounded-lg text-slate-400 font-mono flex items-center gap-1.5 self-start">
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
              MODO SUPERVISOR ATIVO
            </div>
          </div>

          <form onSubmit={handleCreateRequestSubmit} className="space-y-6">
            
            {/* Bloco 1: Setor, NF e Dados Operacionais */}
            <div className="space-y-3">
              <h4 className="text-[11px] font-mono font-extrabold text-slate-350 uppercase tracking-widest border-l-2 border-emerald-500 pl-2">
                1. Identificação e Informações Fiscais
              </h4>
              
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {/* Setor Selection */}
                <div className="space-y-1">
                  <label className="text-[10px] font-bold text-slate-450 uppercase font-mono block">
                    Setor / RN Representante <span className="text-red-500">*</span>
                  </label>
                  <select
                    value={reqSetor}
                    onChange={(e) => setReqSetor(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-xs text-slate-200 focus:border-emerald-500 focus:outline-none"
                    required
                  >
                    <option value="">-- Selecione o Setor --</option>
                    {repsArray.map((rep) => (
                      <option key={rep.setor} value={rep.setor}>
                        Setor {rep.setor} - {rep.nome} ({rep.gv})
                      </option>
                    ))}
                  </select>
                </div>

                {/* Nota Fiscal */}
                <div className="space-y-1">
                  <label className="text-[10px] font-bold text-slate-450 uppercase font-mono block">
                    Número da Nota Fiscal (NF) <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="Ex: 85215"
                    value={reqNf}
                    onChange={(e) => setReqNf(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-xs text-slate-200 font-mono focus:border-emerald-500 focus:outline-none"
                  />
                </div>

                {/* Mapa de Carga */}
                <div className="space-y-1">
                  <label className="text-[10px] font-bold text-slate-450 uppercase font-mono block">
                    Número do Mapa de Carga {(reqMotiveType === "Inversão" || reqMotiveType.includes("Falta")) ? <span className="text-amber-500">*</span> : "(Opcional)"}
                  </label>
                  <input
                    type="text"
                    placeholder="Ex: 50412"
                    value={reqMapa}
                    onChange={(e) => setReqMapa(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-xs text-slate-200 font-mono focus:border-emerald-500 focus:outline-none"
                  />
                </div>

                {/* Data de Entrega / Previsão */}
                <div className="space-y-1">
                  <label className="text-[10px] font-bold text-slate-400 uppercase font-mono block">
                    Data de Entrega / Previsão <span className="text-slate-500 font-normal ml-0.5">(Opcional)</span>
                  </label>
                  <input
                    type="date"
                    value={reqDataEntrega}
                    onChange={(e) => setReqDataEntrega(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-xs text-slate-200 font-mono focus:border-emerald-500 focus:outline-none"
                  />
                  {reqDataEntrega && (() => {
                    const parts = reqDataEntrega.split("-");
                    if (parts.length === 3) {
                      const year = parseInt(parts[0], 10);
                      const month = parseInt(parts[1], 10) - 1;
                      const day = parseInt(parts[2], 10);
                      const deliveryDateObj = new Date(year, month, day);
                      const dayOfWeek = deliveryDateObj.getDay();

                      const dayNames = ["Domingo", "Segunda-feira", "Terça-feira", "Quarta-feira", "Quinta-feira", "Sexta-feira", "Sábado"];
                      const dayName = dayNames[dayOfWeek];
                      const isMonday = dayOfWeek === 1;

                      let fridayDateStr = "";
                      if (isMonday) {
                        const fridayObj = new Date(deliveryDateObj);
                        fridayObj.setDate(fridayObj.getDate() - 3);
                        const fDay = String(fridayObj.getDate()).padStart(2, '0');
                        const fMonth = String(fridayObj.getMonth() + 1).padStart(2, '0');
                        fridayDateStr = `${fDay}/${fMonth}/${fridayObj.getFullYear()}`;
                      }

                      return (
                        <div className="space-y-1 mt-1.5 font-sans">
                          <span className={`text-[10.5px] font-bold block ${isMonday ? "text-amber-400" : "text-emerald-400"}`}>
                            📅 {dayName} ({String(day).padStart(2, '0')}/{String(month + 1).padStart(2, '0')}/{year})
                          </span>
                          {isMonday && (
                            <div className="p-2.5 bg-amber-950/80 border border-amber-500/70 rounded-lg text-[10.5px] text-amber-100 font-medium space-y-1 leading-normal">
                              <span className="font-extrabold text-amber-300 block uppercase">⚠️ LEMBRETE DE CARREGAMENTO (SEXTA-FEIRA)</span>
                              <span>Carregamento na <strong>Sexta-feira anterior ({fridayDateStr})</strong> para entrega na Segunda-feira!</span>
                            </div>
                          )}
                        </div>
                      );
                    }
                    return null;
                  })()}
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                {/* Código NB */}
                <div className="space-y-1">
                  <label className="text-[10px] font-bold text-slate-450 uppercase font-mono block">
                    Código NB (Cliente) {(reqMotiveType === "Inversão" || reqMotiveType.includes("Falta")) ? <span className="text-amber-500">*</span> : "(Opcional)"}
                  </label>
                  <input
                    type="text"
                    placeholder="Ex: 485120"
                    value={reqNb}
                    onChange={(e) => setReqNb(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-xs text-slate-200 font-mono focus:border-emerald-500 focus:outline-none"
                  />
                  {reqNb.trim() && (() => {
                    const db = getPdvDatabase();
                    const cleanNb = reqNb.trim();
                    let client = db[cleanNb];
                    if (!client) {
                      const nbAsNum = parseInt(cleanNb, 10);
                      if (!isNaN(nbAsNum)) {
                        const foundKey = Object.keys(db).find(k => parseInt(k, 10) === nbAsNum);
                        if (foundKey) client = db[foundKey];
                      }
                    }
                    const city = client?.municipio ? (client.uf ? `${client.municipio} - ${client.uf}` : client.municipio) : "";
                    if (client || city) {
                      return (
                        <div className="mt-1 text-[10.5px] font-sans leading-tight">
                          {client && <span className="text-emerald-400 block font-semibold">✅ {client.nomeFantasia}</span>}
                          {city && <span className="text-amber-300 font-bold block mt-0.5">📍 Cidade: {city}</span>}
                        </div>
                      );
                    }
                    return (
                      <div className="mt-1.5 bg-slate-900 border border-amber-700/50 rounded-xl p-2 flex items-center justify-between gap-2 text-[10.5px]">
                        <span className="text-amber-400 font-semibold leading-tight">
                          ⚠️ NB não cadastrado no banco do PDV.
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingPdvCode(null);
                            setPdvCode(cleanNb);
                            setPdvRazaoSocial("");
                            setPdvNomeFantasia("");
                            setPdvMunicipio("");
                            setActiveSubTab("pdvs");
                            window.scrollTo({ top: 0, behavior: "smooth" });
                          }}
                          title="Ir para tela de cadastro de PDV (NB)"
                          className="inline-flex items-center gap-1 px-2 py-1 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg font-mono font-bold text-[10px] shrink-0 cursor-pointer transition-all shadow-sm"
                        >
                          <Store className="w-3.5 h-3.5" />
                          <span>Cadastrar NB</span>
                        </button>
                      </div>
                    );
                  })()}
                </div>

                {/* Motorista */}
                <div className="space-y-1">
                  <label className="text-[10px] font-bold text-slate-450 uppercase font-mono block">
                    Motorista de Distribuição
                  </label>
                  <div className="flex items-center gap-1.5">
                    <select
                      value={reqMotorista}
                      onChange={(e) => setReqMotorista(e.target.value)}
                      className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-xs text-slate-200 focus:border-emerald-500 focus:outline-none"
                    >
                      <option value="">-- Selecione o Motorista --</option>
                      {(crewList && crewList.length > 0 ? crewList : getListaCrew()).filter(c => c.cargo.toUpperCase().includes("MOTORISTA")).map((crew) => (
                        <option key={crew.cpf || crew.nome} value={crew.nome}>
                          {crew.nome}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveSubTab("crew");
                        window.scrollTo({ top: 0, behavior: "smooth" });
                      }}
                      title="Motorista não cadastrado? Ir para Cadastro de Colaboradores"
                      className="p-2 bg-indigo-950/70 hover:bg-indigo-600 border border-indigo-800/80 hover:border-indigo-400 text-indigo-300 hover:text-white rounded-lg shrink-0 transition-all cursor-pointer"
                    >
                      <UserPlus className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* Ajudante 1 */}
                <div className="space-y-1">
                  <label className="text-[10px] font-bold text-slate-450 uppercase font-mono block">
                    Ajudante 1
                  </label>
                  <div className="flex items-center gap-1.5">
                    <select
                      value={reqAjudante1}
                      onChange={(e) => setReqAjudante1(e.target.value)}
                      className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-xs text-slate-200 focus:border-emerald-500 focus:outline-none"
                    >
                      <option value="">-- Selecione Ajudante 1 --</option>
                      {(crewList && crewList.length > 0 ? crewList : getListaCrew()).filter(c => c.cargo.toUpperCase().includes("AJUDANTE") || c.cargo.toUpperCase().includes("AUXILIAR")).map((crew) => (
                        <option key={crew.cpf || crew.nome} value={crew.nome}>
                          {crew.nome}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveSubTab("crew");
                        window.scrollTo({ top: 0, behavior: "smooth" });
                      }}
                      title="Ajudante não cadastrado? Ir para Cadastro de Colaboradores"
                      className="p-2 bg-indigo-950/70 hover:bg-indigo-600 border border-indigo-800/80 hover:border-indigo-400 text-indigo-300 hover:text-white rounded-lg shrink-0 transition-all cursor-pointer"
                    >
                      <UserPlus className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* Ajudante 2 */}
                <div className="space-y-1">
                  <label className="text-[10px] font-bold text-slate-450 uppercase font-mono block">
                    Ajudante 2
                  </label>
                  <div className="flex items-center gap-1.5">
                    <select
                      value={reqAjudante2}
                      onChange={(e) => setReqAjudante2(e.target.value)}
                      className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-xs text-slate-200 focus:border-emerald-500 focus:outline-none"
                    >
                      <option value="">-- Selecione Ajudante 2 --</option>
                      {(crewList && crewList.length > 0 ? crewList : getListaCrew()).filter(c => c.cargo.toUpperCase().includes("AJUDANTE") || c.cargo.toUpperCase().includes("AUXILIAR")).map((crew) => (
                        <option key={crew.cpf || crew.nome} value={crew.nome}>
                          {crew.nome}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveSubTab("crew");
                        window.scrollTo({ top: 0, behavior: "smooth" });
                      }}
                      title="Ajudante não cadastrado? Ir para Cadastro de Colaboradores"
                      className="p-2 bg-indigo-950/70 hover:bg-indigo-600 border border-indigo-800/80 hover:border-indigo-400 text-indigo-300 hover:text-white rounded-lg shrink-0 transition-all cursor-pointer"
                    >
                      <UserPlus className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {/* Bloco 2: Tipo de Ocorrência / Motivo */}
            <div className="space-y-3">
              <h4 className="text-[11px] font-mono font-extrabold text-slate-350 uppercase tracking-widest border-l-2 border-emerald-500 pl-2">
                2. Motivo / Natureza da Ocorrência
              </h4>

              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                {[
                  { value: "Produto Avariado", label: "🛠️ Avariado" },
                  { value: "Falta no SKU", label: "📦 Falta no SKU" },
                  { value: "Falta de SKU Completo", label: "🚨 Falta SKU Compl." },
                  { value: "Inversão", label: "🔄 Inversão" },
                  { value: "Outros", label: "📝 Outros" }
                ].map((item) => (
                  <button
                    key={item.value}
                    type="button"
                    onClick={() => {
                      setReqMotiveType(item.value);
                      setError(null);
                    }}
                    className={`py-2 px-2 border text-[10.5px] font-mono rounded-xl transition-all cursor-pointer font-bold ${
                      reqMotiveType === item.value
                        ? "bg-emerald-600 border-emerald-500 text-white shadow-lg shadow-emerald-950/40"
                        : "bg-slate-950 border-slate-850 text-slate-400 hover:text-white"
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              {reqMotiveType === "Outros" && (
                <div className="space-y-1 animate-fade-in">
                  <label className="text-[9px] text-slate-500 font-mono block">
                    Digite o motivo personalizado (Obrigatório):
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="Ex: Atraso de entrega, erro de setor..."
                    value={reqMotiveText}
                    onChange={(e) => setReqMotiveText(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-xs text-slate-200 font-mono focus:border-emerald-500 focus:outline-none"
                  />
                </div>
              )}

              {reqMotiveType === "Inversão" && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 p-4 bg-slate-950 border border-slate-850 rounded-xl animate-fade-in">
                  {/* Produto que deve ir */}
                  <div className="space-y-1 relative">
                    <label className="text-[9px] font-extrabold text-amber-500 uppercase font-mono block">
                      👉 Produto que deve Ir (Entregar) *
                    </label>
                    <input
                      type="text"
                      placeholder="Ex: 4125 ou Skol"
                      value={reqInversaoIr}
                      onChange={(e) => {
                        setReqInversaoIr(e.target.value);
                        setShowIrSuggestions(true);
                      }}
                      onFocus={() => setShowIrSuggestions(true)}
                      onBlur={() => setTimeout(() => setShowIrSuggestions(false), 200)}
                      className="w-full bg-slate-900 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 font-mono focus:border-amber-500 focus:outline-none"
                    />
                    {showIrSuggestions && irSuggestions.length > 0 && (
                      <div className="absolute left-0 right-0 top-[105%] z-50 bg-slate-900 border border-amber-500/50 rounded-xl shadow-2xl max-h-[160px] overflow-y-auto font-mono text-[9px] divide-y divide-slate-850">
                        {irSuggestions.map((prod) => (
                          <button
                            key={prod.codigo}
                            type="button"
                            onClick={() => {
                              setReqInversaoIr(`#${prod.codigo} - ${prod.descricao}`);
                              setShowIrSuggestions(false);
                            }}
                            className="w-full text-left p-2 hover:bg-amber-950/30 text-slate-200 flex flex-col cursor-pointer transition-colors"
                          >
                            <span className="font-bold text-amber-400">#{prod.codigo}</span>
                            <span className="text-slate-350 text-[8.5px]">{prod.descricao}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Produto que deve ser recolhido */}
                  <div className="space-y-1 relative">
                    <label className="text-[9px] font-extrabold text-indigo-400 uppercase font-mono block">
                      👈 Produto que deve ser recolhido (Recolher) *
                    </label>
                    <input
                      type="text"
                      placeholder="Ex: 4126 ou Stella"
                      value={reqInversaoRecolher}
                      onChange={(e) => {
                        setReqInversaoRecolher(e.target.value);
                        setShowRecolherSuggestions(true);
                      }}
                      onFocus={() => setShowRecolherSuggestions(true)}
                      onBlur={() => setTimeout(() => setShowRecolherSuggestions(false), 200)}
                      className="w-full bg-slate-900 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 font-mono focus:border-indigo-500 focus:outline-none"
                    />
                    {showRecolherSuggestions && recolherSuggestions.length > 0 && (
                      <div className="absolute left-0 right-0 top-[105%] z-50 bg-slate-900 border border-indigo-500/50 rounded-xl shadow-2xl max-h-[160px] overflow-y-auto font-mono text-[9px] divide-y divide-slate-850">
                        {recolherSuggestions.map((prod) => (
                          <button
                            key={prod.codigo}
                            type="button"
                            onClick={() => {
                              setReqInversaoRecolher(`#${prod.codigo} - ${prod.descricao}`);
                              setShowRecolherSuggestions(false);
                            }}
                            className="w-full text-left p-2 hover:bg-indigo-950/30 text-slate-200 flex flex-col cursor-pointer transition-colors"
                          >
                            <span className="font-bold text-indigo-400">#{prod.codigo}</span>
                            <span className="text-slate-350 text-[8.5px]">{prod.descricao}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Quantities, Unit and Add Button for Inversion */}
                  <div className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end pt-2 border-t border-slate-850/80">
                    <div className="space-y-1">
                      <label className="text-[9px] font-bold text-slate-400 font-mono uppercase block">Qtd a Enviar:</label>
                      <input
                        type="number"
                        min="1"
                        placeholder="Ex: 2"
                        value={reqInversaoIrQtd}
                        onChange={(e) => {
                          setReqInversaoIrQtd(e.target.value);
                          if (!reqInversaoRecolherQtd) setReqInversaoRecolherQtd(e.target.value);
                          setReqQuantidade(e.target.value);
                        }}
                        className="w-full bg-slate-900 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 font-mono focus:border-amber-500 focus:outline-none"
                      />
                    </div>

                    <div className="space-y-1">
                      <label className="text-[9px] font-bold text-slate-400 font-mono uppercase block">Qtd a Recolher:</label>
                      <input
                        type="number"
                        min="1"
                        placeholder="Ex: 2"
                        value={reqInversaoRecolherQtd}
                        onChange={(e) => setReqInversaoRecolherQtd(e.target.value)}
                        className="w-full bg-slate-900 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 font-mono focus:border-indigo-500 focus:outline-none"
                      />
                    </div>

                    <div className="space-y-1">
                      <label className="text-[9px] font-bold text-slate-400 font-mono uppercase block">Unidade:</label>
                      <select
                        value={reqUnidade}
                        onChange={(e) => setReqUnidade(e.target.value as "sku" | "und")}
                        className="w-full bg-slate-900 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 font-mono focus:border-emerald-500 focus:outline-none cursor-pointer font-bold"
                      >
                        <option value="sku">SKU (Caixa Fechada)</option>
                        <option value="und">UND (Unidade Avulsa)</option>
                      </select>
                    </div>

                    <div>
                      <button
                        type="button"
                        onClick={handleAddReqDraftItem}
                        className="w-full py-1.5 px-3 bg-emerald-600 hover:bg-emerald-500 text-white font-mono text-xs rounded-lg flex items-center justify-center gap-1.5 cursor-pointer font-bold transition-all shadow"
                      >
                        <Plus className="w-4 h-4" />
                        Adicionar Inversão
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Bloco 3: Adição de Itens / SKUs */}
            <div className="space-y-3 bg-slate-950/30 p-4 border border-slate-850 rounded-2xl">
              <h4 className="text-[11px] font-mono font-extrabold text-slate-350 uppercase tracking-widest border-l-2 border-emerald-500 pl-2">
                3. Adicionar SKU de Produto à Lista
              </h4>

              <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
                {/* SKU Code */}
                <div className="md:col-span-8 space-y-1 relative">
                  <label className="text-[9px] text-slate-450 font-mono block">
                    Código SKU ou Nome do Produto
                  </label>
                  <input
                    type="text"
                    placeholder="Digite código (Ex: 4125) ou termo de busca"
                    value={reqItem}
                    onChange={(e) => {
                      setReqItem(e.target.value);
                      setShowItemSuggestions(true);
                    }}
                    onFocus={() => setShowItemSuggestions(true)}
                    onBlur={() => setTimeout(() => setShowItemSuggestions(false), 200)}
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 font-mono focus:border-emerald-500 focus:outline-none"
                  />
                  {showItemSuggestions && itemSuggestions.length > 0 && (
                    <div className="absolute left-0 right-0 top-[105%] z-50 bg-slate-900 border border-emerald-500/50 rounded-xl shadow-2xl max-h-[150px] overflow-y-auto font-mono text-[9px] divide-y divide-slate-850">
                      {itemSuggestions.map((prod) => (
                        <button
                          key={prod.codigo}
                          type="button"
                          onClick={() => {
                            setReqItem(prod.codigo);
                            setShowItemSuggestions(false);
                          }}
                          className="w-full text-left p-2 hover:bg-emerald-950/30 text-slate-200 flex flex-col cursor-pointer transition-colors"
                        >
                          <span className="font-bold text-emerald-400">#{prod.codigo} - {prod.descricao}</span>
                          <span className="text-slate-500 text-[8px]">Fator: {prod.fatorHecto} HL</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Quantidade */}
                <div className="md:col-span-2 space-y-1">
                  <label className="text-[9px] text-slate-450 font-mono block">
                    Quantidade
                  </label>
                  <input
                    type="number"
                    min="1"
                    placeholder="Qtd"
                    value={reqQuantidade}
                    onChange={(e) => setReqQuantidade(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 font-mono focus:border-emerald-500 focus:outline-none"
                  />
                </div>

                {/* Button to Add */}
                <div className="md:col-span-2">
                  <button
                    type="button"
                    onClick={handleAddReqDraftItem}
                    className="w-full py-1.5 px-3 bg-slate-900 hover:bg-slate-850 border border-slate-850 hover:border-slate-750 text-slate-200 font-mono text-xs rounded-lg flex items-center justify-center gap-1.5 cursor-pointer font-bold transition-all"
                  >
                    <Plus className="w-4 h-4 text-emerald-400" />
                    Adicionar
                  </button>
                </div>
              </div>

              {/* Items Table inside creation form */}
              {reqDraftItems.length > 0 && (
                <div className="mt-4 border border-slate-850 rounded-xl overflow-hidden bg-slate-950 font-mono">
                  <div className="p-2.5 bg-slate-900 text-slate-400 text-[9px] font-bold uppercase tracking-wider border-b border-slate-850">
                    SKUs Adicionados para Envio ({reqDraftItems.length})
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-[10px]">
                      <thead>
                        <tr className="bg-slate-950 text-slate-550 border-b border-slate-900 uppercase text-[8.5px]">
                          <th className="p-2.5">CÓDIGO SKU</th>
                          <th className="p-2.5">PRODUTO DESCRITIVO</th>
                          <th className="p-2.5">QTD (CXS)</th>
                          <th className="p-2.5">HL TOTAL</th>
                          <th className="p-2.5">MOTIVO</th>
                          <th className="p-2.5 text-center">AÇÕES</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-900">
                        {reqDraftItems.map((item, idx) => (
                          <tr key={item.id} className="hover:bg-slate-900/40 text-slate-300">
                            <td className="p-2.5 font-bold text-emerald-450">#{item.itemCode}</td>
                            <td className="p-2.5 max-w-xs truncate">{item.itemDesc}</td>
                            <td className="p-2.5 font-extrabold">{item.quantidade}</td>
                            <td className="p-2.5 text-amber-400 font-bold">{item.hectolitros.toFixed(4)} HL</td>
                            <td className="p-2.5 text-[9px] text-slate-400 truncate">{item.motivo}</td>
                            <td className="p-2.5 text-center">
                              <button
                                type="button"
                                onClick={() => handleRemoveReqDraftItem(item.id)}
                                className="p-1 hover:bg-red-950/40 text-red-405 rounded-md transition-colors cursor-pointer"
                                title="Remover item da lista"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {/* Summary Footer */}
                  <div className="p-3 bg-slate-900/60 border-t border-slate-850 flex flex-col sm:flex-row justify-between items-center text-[10.5px] text-slate-400 gap-2 font-bold leading-relaxed">
                    <div>
                      Hectolitros Acumulados: <span className="text-amber-500 text-xs font-extrabold">{reqDraftItems.reduce((acc, curr) => acc + curr.hectolitros, 0).toFixed(4)} HL</span>
                    </div>
                    <div>
                      Valor Estimado: <span className="text-emerald-450 text-xs font-extrabold">
                        {new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(
                          reqDraftItems.reduce((sum, item) => sum + (98.50 * item.quantidade), 0)
                        )}
                      </span>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Bloco 4: Foto e Comprovantes */}
            <div className="space-y-3">
              <h4 className="text-[11px] font-mono font-extrabold text-slate-350 uppercase tracking-widest border-l-2 border-emerald-500 pl-2">
                4. Foto / Comprovante Digital
              </h4>

              {reqMotiveType === "Falta de SKU Completo" ? (
                <div className="p-4 bg-emerald-950/20 border border-emerald-900/40 rounded-xl text-emerald-200 text-xs leading-relaxed space-y-1">
                  <p className="font-extrabold">💡 SEM OBRIGATORIEDADE DE FOTO PARA FALTA DE SKU COMPLETO</p>
                  <p className="text-[10.5px] text-emerald-350">
                    Como o item não existe fisicamente na carga para ser fotografado, não é necessário anexar foto ou comprovante para registrar este tipo de falta. O campo foi liberado.
                  </p>
                </div>
              ) : (
                <div className="space-y-3 border border-slate-850 p-4 bg-slate-950/40 rounded-xl text-left">
                  <label className="text-[10px] font-bold text-slate-400 block font-mono">
                    Foto da Avaria ou Imagem de Canhoto / Documento <span className="text-red-500">*</span>
                  </label>
                  
                  <div className="flex flex-col sm:flex-row gap-4 items-center">
                    {reqFotoUrl ? (
                      <div className="flex flex-col items-center gap-2 bg-slate-950 border border-slate-850 p-3 rounded-lg max-w-xs w-full font-mono">
                        <img
                          src={reqFotoUrl}
                          alt="Prévia selecionada"
                          className="h-24 object-contain rounded border border-slate-800"
                        />
                        <button
                          type="button"
                          onClick={() => setReqFotoUrl("")}
                          className="px-2 py-1 bg-red-950 text-red-400 text-[9px] font-bold rounded hover:bg-red-900 transition-colors cursor-pointer"
                        >
                          Remover Foto
                        </button>
                      </div>
                    ) : (
                      <div className="flex-1 flex flex-col justify-center border-2 border-dashed border-slate-850 hover:border-slate-700 bg-slate-950 p-6 rounded-xl text-center">
                        <Camera className="w-8 h-8 text-slate-500 mx-auto mb-2" />
                        <span className="text-xs font-bold text-slate-300">Escolha uma Imagem do Computador</span>
                        <span className="text-[9px] text-slate-500 font-mono mt-1">Formatos suportados: PNG, JPG (Max 2MB)</span>
                        <input
                          type="file"
                          accept="image/*"
                          onChange={handleImageCaptureInForm}
                          className="hidden"
                          id="manager-photo-upload"
                        />
                        <label
                          htmlFor="manager-photo-upload"
                          className="mt-3 px-4 py-2 bg-slate-900 border border-slate-800 hover:bg-slate-850 text-slate-300 text-[10px] font-bold font-mono rounded-lg cursor-pointer max-w-xs mx-auto active:scale-95 transition-all text-center"
                        >
                          Selecionar Arquivo
                        </label>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Bloco 5: Observações */}
            <div className="space-y-1.5">
              <label className="text-[10px] font-bold text-slate-400 uppercase font-mono block">
                Observações Complementares (Opcional)
              </label>
              <textarea
                rows={2}
                placeholder="Ex: Nota fiscal veio com sobra física de outro produto, motorista relata que..."
                value={reqObservacao}
                onChange={(e) => setReqObservacao(e.target.value)}
                className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-xs text-slate-200 focus:border-emerald-500 focus:outline-none"
              />
            </div>

            {/* Botão Submeter */}
            <div className="pt-3 border-t border-slate-850 flex justify-end">
              <button
                type="submit"
                className="px-6 py-3 bg-emerald-600 hover:bg-emerald-500 active:scale-95 text-white font-mono text-xs font-extrabold rounded-xl shadow-xl shadow-emerald-950/20 flex items-center gap-2 cursor-pointer transition-all uppercase tracking-wider"
              >
                <PlusCircle className="w-4 h-4 text-emerald-100" />
                <span>Gerar e Transmitir Solicitação</span>
              </button>
            </div>
            
          </form>
        </div>
      )}

      {activeSubTab === "pdvs" && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start text-left">
          {/* Form on left (lg:col-span-5) */}
          <div className="lg:col-span-5 bg-slate-900 border border-slate-800 p-5 rounded-2xl shadow-xl space-y-4">
            <h3 className="text-sm font-bold font-mono text-white border-b border-slate-800 pb-2 uppercase tracking-wide flex items-center gap-2">
              <PlusCircle className="w-4 h-4 text-indigo-400" />
              {editingPdvCode ? `Editar PDV #${editingPdvCode}` : "Cadastrar Novo PDV (NB)"}
            </h3>
            
            <form onSubmit={handleRegisterPdv} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-[10px] text-slate-400 font-mono block">Código SSTR (NB) <span className="text-red-500">*</span></label>
                  <input
                    type="text"
                    required
                    placeholder="Ex: 5000"
                    value={pdvCode}
                    onChange={(e) => setPdvCode(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-slate-200 font-mono focus:border-indigo-500 focus:outline-none"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-[10px] text-slate-400 font-mono block">CPF ou CNPJ <span className="text-red-500">*</span></label>
                  <input
                    type="text"
                    required
                    placeholder="000.000.000-00 ou 00.000.000/0001-00"
                    value={pdvDocumento}
                    onChange={(e) => setPdvDocumento(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-slate-200 font-mono focus:border-indigo-500 focus:outline-none"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-[10px] text-slate-400 font-mono block">Razão Social <span className="text-red-500">*</span></label>
                <input
                  type="text"
                  required
                  placeholder="Ex: DAVI DOMINGOS DA SILVA"
                  value={pdvRazaoSocial}
                  onChange={(e) => setPdvRazaoSocial(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-slate-200 font-sans uppercase focus:border-indigo-500 focus:outline-none"
                />
              </div>

              <div className="space-y-1">
                <label className="text-[10px] text-slate-400 font-mono block">Nome Fantasia <span className="text-red-500">*</span></label>
                <input
                  type="text"
                  required
                  placeholder="Ex: CONV GRATIDAO"
                  value={pdvNomeFantasia}
                  onChange={(e) => setPdvNomeFantasia(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-slate-200 font-sans uppercase focus:border-indigo-500 focus:outline-none"
                />
              </div>

              <div className="space-y-1">
                <label className="text-[10px] text-slate-400 font-mono block">Endereço Completo (Rua/Av. e Nº) <span className="text-red-500">*</span></label>
                <input
                  type="text"
                  required
                  placeholder="Ex: RUA JOSE BONIFACIO, 125"
                  value={pdvEndereco}
                  onChange={(e) => setPdvEndereco(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-slate-200 font-sans uppercase focus:border-indigo-500 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-[10px] text-slate-400 font-mono block">Bairro <span className="text-red-500">*</span></label>
                  <input
                    type="text"
                    required
                    placeholder="Ex: CENTRO"
                    value={pdvBairro}
                    onChange={(e) => setPdvBairro(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-slate-200 font-sans uppercase focus:border-indigo-500 focus:outline-none"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-[10px] text-slate-400 font-mono block">Complemento</label>
                  <input
                    type="text"
                    placeholder="Ex: GALPÃO A / PRÓX. PRAÇA"
                    value={pdvComplemento}
                    onChange={(e) => setPdvComplemento(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-slate-200 font-sans uppercase focus:border-indigo-500 focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-12 gap-2.5">
                <div className="col-span-6 space-y-1">
                  <label className="text-[10px] text-slate-400 font-mono block">Município <span className="text-red-500">*</span></label>
                  <input
                    type="text"
                    required
                    placeholder="Ex: GUARABIRA"
                    value={pdvMunicipio}
                    onChange={(e) => setPdvMunicipio(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-slate-200 font-sans uppercase focus:border-indigo-500 focus:outline-none"
                  />
                </div>
                <div className="col-span-2 space-y-1">
                  <label className="text-[10px] text-slate-400 font-mono block">UF <span className="text-red-500">*</span></label>
                  <input
                    type="text"
                    required
                    maxLength={2}
                    placeholder="PB"
                    value={pdvUf}
                    onChange={(e) => setPdvUf(e.target.value.toUpperCase())}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-2 py-2 text-xs text-center text-slate-200 font-mono uppercase focus:border-indigo-500 focus:outline-none"
                  />
                </div>
                <div className="col-span-4 space-y-1">
                  <label className="text-[10px] text-slate-400 font-mono block">CEP</label>
                  <input
                    type="text"
                    placeholder="58200-000"
                    value={pdvCep}
                    onChange={(e) => setPdvCep(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-slate-200 font-mono focus:border-indigo-500 focus:outline-none"
                  />
                </div>
              </div>

              {editingPdvCode ? (
                <div className="flex gap-2 pt-1">
                  <button
                    type="submit"
                    className="flex-1 py-2.5 px-4 bg-indigo-600 hover:bg-indigo-500 text-white font-mono text-xs font-bold rounded-xl shadow-lg shadow-indigo-950/20 cursor-pointer transition-all uppercase tracking-wider"
                  >
                    Salvar Alterações
                  </button>
                  <button
                    type="button"
                    onClick={resetPdvForm}
                    className="px-4 py-2.5 bg-slate-800 hover:bg-slate-750 text-slate-350 hover:text-white font-sans font-semibold text-xs rounded-xl transition-colors cursor-pointer text-center block"
                  >
                    Cancelar
                  </button>
                </div>
              ) : (
                <button
                  type="submit"
                  className="w-full py-2.5 px-4 bg-indigo-600 hover:bg-indigo-500 text-white font-mono text-xs font-bold rounded-xl shadow-lg shadow-indigo-950/20 cursor-pointer transition-all uppercase tracking-wider"
                >
                  Cadastrar / Atualizar PDV
                </button>
              )}
            </form>

            <div className="relative flex py-2 items-center">
              <div className="flex-grow border-t border-slate-800"></div>
              <span className="flex-shrink mx-3 text-slate-500 font-mono text-[9px] uppercase tracking-wider">Ou Importar por Arquivo</span>
              <div className="flex-grow border-t border-slate-800"></div>
            </div>

            <div
              onDragEnter={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setDragActive(true);
              }}
              onDragOver={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setDragActive(true);
              }}
              onDragLeave={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setDragActive(false);
              }}
              onDrop={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setDragActive(false);
                if (e.dataTransfer.files && e.dataTransfer.files[0]) {
                  handlePdvImportFile(e.dataTransfer.files[0]);
                }
              }}
              className={`border-2 border-dashed rounded-xl p-5 text-center transition-all duration-200 cursor-pointer ${
                dragActive 
                  ? "border-indigo-500 bg-indigo-950/20" 
                  : "border-slate-800 bg-slate-950/30 hover:bg-slate-950/60 hover:border-slate-700"
              }`}
              onClick={() => {
                const fileInput = document.getElementById("pdv-csv-file-input");
                if (fileInput) fileInput.click();
              }}
            >
              <input
                id="pdv-csv-file-input"
                type="file"
                accept=".csv,.txt,.xlsx,.xls"
                className="hidden"
                onChange={(e) => {
                  if (e.target.files && e.target.files[0]) {
                    handlePdvImportFile(e.target.files[0]);
                  }
                }}
              />
              <div className="flex flex-col items-center justify-center space-y-2">
                <div className="p-2 bg-slate-950 border border-slate-850 rounded-lg text-slate-400">
                  <Upload className="w-5 h-5 text-indigo-400 animate-pulse" />
                </div>
                <div className="space-y-0.5">
                  <p className="text-xs font-bold text-slate-200">
                    Arrastar e Soltar Arquivo (CSV, TXT ou Excel)
                  </p>
                  <p className="text-[10px] text-slate-400">
                    ou clique aqui para selecionar o documento
                  </p>
                </div>
                <div className="pt-2 border-t border-slate-850/50 w-full text-[8px] text-slate-500 font-mono leading-tight">
                  Formato: CdPDV;Documento;NomeFantasia;RazoSocial;Endereo;Complemento;Bairro;Cidade;UF;CEP
                </div>
              </div>
            </div>
          </div>

          {/* List on right (lg:col-span-7) */}
          <div className="lg:col-span-7 bg-slate-900 border border-slate-800 p-5 rounded-2xl shadow-xl space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-800 pb-2">
              <h3 className="text-sm font-bold font-mono text-white uppercase tracking-wide flex items-center gap-2">
                <Database className="w-4 h-4 text-indigo-400" /> PDVs Cadastrados no Sistema
              </h3>
              <div className="text-[10px] font-mono text-slate-400 bg-slate-950 border border-slate-850 px-2 py-1 rounded">
                Total: {Object.keys(pdvDb).length}
              </div>
            </div>

            {/* Search filter bar */}
            <div className="relative">
              <Search className="absolute left-3 top-2.5 w-4 h-4 text-slate-500" />
              <input
                type="text"
                placeholder="Buscar por NB, Razão Social, Fantasia ou Cidade..."
                value={searchPdv}
                onChange={(e) => setSearchPdv(e.target.value)}
                className="w-full bg-slate-950 border border-slate-800 rounded-xl pl-9 pr-4 py-2 text-xs text-slate-200 font-sans focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div className="max-h-[400px] overflow-y-auto border border-slate-850 rounded-xl font-sans text-xs">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-950 text-slate-400 text-[10px] font-bold uppercase border-b border-slate-850">
                    <th className="p-3">NB</th>
                    <th className="p-3">RAZÃO SOCIAL / FANTASIA</th>
                    <th className="p-3">MUNICÍPIO</th>
                    <th className="p-3 text-center">AÇÃO</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-850">
                  {filteredPdvs.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="p-8 text-center text-slate-500 font-mono text-xs">
                        Nenhum PDV correspondente encontrado.
                      </td>
                    </tr>
                  ) : (
                    filteredPdvs.slice(0, 100).map((pdv: any) => {
                      const isCustom = customPdvKeys.has(pdv.codigo);
                      const fullAddress = [
                        pdv.endereco,
                        pdv.complemento,
                        pdv.bairro ? `BAIRRO: ${pdv.bairro}` : "",
                        pdv.cep ? `CEP: ${pdv.cep}` : ""
                      ].filter(Boolean).join(" • ");
                      return (
                        <tr key={pdv.codigo} className="hover:bg-slate-850/30 text-slate-350">
                          <td className="p-3 font-mono font-bold text-white text-xs align-top">
                            <div>{pdv.codigo}</div>
                            {pdv.documento && (
                              <div className="text-[9.5px] text-indigo-300 font-normal mt-0.5">{pdv.documento}</div>
                            )}
                          </td>
                          <td className="p-3 space-y-0.5 align-top">
                            <p className="font-bold text-slate-200 uppercase text-xs">{pdv.razaoSocial}</p>
                            <p className="text-[10px] text-slate-400 font-mono uppercase">{pdv.nomeFantasia}</p>
                            {fullAddress ? (
                              <p className="text-[10px] text-emerald-400/90 font-sans uppercase leading-tight pt-0.5">{fullAddress}</p>
                            ) : (
                              <p className="text-[10px] text-amber-400/80 font-mono italic pt-0.5">Endereço incompleto</p>
                            )}
                          </td>
                          <td className="p-3 text-slate-300 font-mono uppercase text-[11px] align-top">
                            {pdv.municipio}{pdv.uf ? ` - ${pdv.uf}` : ""}
                          </td>
                           <td className="p-3 text-center align-top">
                            <div className="inline-flex items-center gap-1.5 justify-center">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingPdvCode(pdv.codigo);
                                  setPdvCode(pdv.codigo);
                                  setPdvDocumento(pdv.documento || "");
                                  setPdvRazaoSocial(pdv.razaoSocial || "");
                                  setPdvNomeFantasia(pdv.nomeFantasia || "");
                                  setPdvEndereco(pdv.endereco || "");
                                  setPdvComplemento(pdv.complemento || "");
                                  setPdvBairro(pdv.bairro || "");
                                  setPdvMunicipio(pdv.municipio || "");
                                  setPdvUf(pdv.uf || "PB");
                                  setPdvCep(pdv.cep || "");
                                }}
                                className="p-1.5 bg-slate-950 text-slate-400 hover:text-indigo-400 border border-slate-850 hover:border-slate-800 rounded-lg transition-colors cursor-pointer"
                                title="Editar dados e endereço completo do PDV"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              {isCustom ? (
                                <button
                                  type="button"
                                  onClick={() => handleDeleteCustomPdv(pdv.codigo)}
                                  className="p-1.5 bg-rose-950/20 text-rose-400 border border-rose-900/30 hover:bg-rose-900 hover:text-white rounded-lg transition-colors cursor-pointer"
                                  title="Excluir PDV Cadastrado"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              ) : (
                                <span className="text-[9px] font-mono text-slate-500 bg-slate-950 px-1.5 py-1 rounded border border-slate-850/60 select-none">
                                  Padrão
                                </span>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
            {filteredPdvs.length > 100 && (
              <p className="text-[10px] text-slate-500 italic text-center">Mostrando apenas os primeiros 100 resultados de {filteredPdvs.length}. Utilize a busca para refinar.</p>
            )}
          </div>
        </div>
      )}

      {activeSubTab === "produtos" && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start text-left bg-slate-950/10" id="gestor-produtos-sub-con">
          
          {/* Add a product */}
          <div className="lg:col-span-5 space-y-4">
            <div className="bg-slate-900 border border-slate-800 p-5 rounded-2xl space-y-4">
              <div className="flex items-center space-x-2 text-white border-b border-slate-800 pb-3">
                <PlusCircle className="w-4 h-4 text-emerald-400" />
                <h3 className="font-bold text-xs font-mono uppercase tracking-wider">
                  {editingProductCodigo ? "Editar Produto" : "Novo Produto / SKU"}
                </h3>
              </div>

              <form onSubmit={handleAddProduct} className="space-y-3.5">
                <div className="space-y-1">
                  <label className="text-[10px] font-bold text-slate-400 uppercase font-mono block">Código do Produto (SKU)</label>
                  <input
                    type="text"
                    required
                    placeholder="Apenas números. Ex: 29508"
                    value={newProductCodigo}
                    onChange={(e) => setNewProductCodigo(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg p-2 text-xs text-white focus:border-indigo-500 focus:outline-none font-mono"
                    disabled={!!editingProductCodigo}
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-[10px] font-bold text-slate-400 uppercase font-mono block">Descrição do Produto</label>
                  <input
                    type="text"
                    required
                    placeholder="Ex: SUKITA PET 2L CAIXA C/6"
                    value={newProductDescricao}
                    onChange={(e) => setNewProductDescricao(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg p-2 text-xs text-white focus:border-indigo-500 focus:outline-none font-sans uppercase"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="text-[10px] font-bold text-slate-400 uppercase font-mono block">Fator (Uds/SKU)</label>
                    <input
                      type="number"
                      required
                      placeholder="Ex: 12"
                      value={newProductFator}
                      onChange={(e) => setNewProductFator(e.target.value)}
                      className="w-full bg-slate-950 border border-slate-800 rounded-lg p-2 text-xs text-white focus:border-indigo-500 focus:outline-none font-mono"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="text-[10px] font-bold text-slate-400 uppercase font-mono block">Valor (R$)</label>
                    <input
                      type="text"
                      required
                      placeholder="Ex: 98.50"
                      value={newProductValor}
                      onChange={(e) => setNewProductValor(e.target.value)}
                      className="w-full bg-slate-950 border border-slate-800 rounded-lg p-2 text-xs text-white focus:border-indigo-500 focus:outline-none font-mono"
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="text-[10px] font-bold text-slate-400 uppercase font-mono block">Fator Hectolitro (HL)</label>
                  <input
                    type="text"
                    required
                    placeholder="Ex: 0.12"
                    value={newProductFatorHecto}
                    onChange={(e) => setNewProductFatorHecto(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg p-2 text-xs text-white focus:border-indigo-500 focus:outline-none font-mono"
                  />
                  <span className="text-[8px] text-slate-500 leading-tight block">Fator multiplicador para converter quantidade física em hectolitros.</span>
                </div>

                {editingProductCodigo ? (
                  <div className="flex gap-2">
                    <button
                      type="submit"
                      className="flex-1 py-2 bg-emerald-600 hover:bg-emerald-700 font-sans font-bold text-xs text-white rounded-lg transition-colors cursor-pointer text-center block shadow-lg shadow-emerald-950/40"
                    >
                      Salvar Alterações
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setNewProductCodigo("");
                        setNewProductDescricao("");
                        setNewProductFator("12");
                        setNewProductValor("98.50");
                        setNewProductFatorHecto("0.05");
                        setEditingProductCodigo(null);
                      }}
                      className="px-4 py-2 bg-slate-800 hover:bg-slate-750 text-slate-350 hover:text-white font-sans font-semibold text-xs rounded-lg transition-colors cursor-pointer text-center block"
                    >
                      Cancelar
                    </button>
                  </div>
                ) : (
                  <button
                    type="submit"
                    className="w-full py-2 bg-emerald-600 hover:bg-emerald-700 font-sans font-bold text-xs text-white rounded-lg transition-colors cursor-pointer text-center block shadow-lg shadow-emerald-950/40"
                  >
                    Adicionar Produto / SKU
                  </button>
                )}
              </form>
            </div>

            {/* Batch product import */}
            <div className="bg-slate-900 border border-slate-800 p-5 rounded-2xl space-y-4">
              <div className="flex items-center space-x-2 text-white border-b border-slate-800 pb-3">
                <Upload className="w-4 h-4 text-indigo-400" />
                <h3 className="font-bold text-xs font-mono uppercase tracking-wider">Importar em Lote (Produtos)</h3>
              </div>

              <div className="space-y-3">
                <p className="text-[9.5px] text-slate-450 leading-relaxed font-sans">
                  Cole uma lista de produtos na ordem do Excel: <strong>CÓDIGO; DESCRIÇÃO; FATOR(UNIDADES NO SKU); VALOR; FATOR HECTO</strong>. O sistema processará e salvará na base local.
                </p>

                <div className="space-y-1">
                  <label className="text-[10px] font-bold text-slate-400 uppercase font-mono block">Colar Texto (CSV / TXT)</label>
                  <textarea
                    value={productPasteText}
                    onChange={(e) => setProductPasteText(e.target.value)}
                    placeholder="347;SUKITA PET 1L CAIXA C/12;12;112.50;0.12&#10;503;SUKITA PET 2L CAIXA C/6;6;95.00;0.12"
                    rows={4}
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg p-2 text-[11px] text-slate-200 focus:border-indigo-500 focus:outline-none font-mono"
                  />
                </div>

                <div className="relative flex py-1 items-center">
                  <div className="flex-grow border-t border-slate-800/60"></div>
                  <span className="flex-shrink mx-2 text-slate-600 font-mono text-[8px] uppercase tracking-wider">Ou Arrastar Planilha</span>
                  <div className="flex-grow border-t border-slate-800/60"></div>
                </div>

                {/* Drag and Drop File area */}
                <div
                  onDragEnter={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setProductDragActive(true);
                  }}
                  onDragOver={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setProductDragActive(true);
                  }}
                  onDragLeave={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setProductDragActive(false);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setProductDragActive(false);
                    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
                      handleProductImportFile(e.dataTransfer.files[0]);
                    }
                  }}
                  onClick={() => {
                    const fileInput = document.getElementById("product-csv-file-input");
                    if (fileInput) fileInput.click();
                  }}
                  className={`border border-dashed rounded-xl p-4 text-center transition-all duration-150 cursor-pointer ${
                    productDragActive 
                      ? "border-indigo-500 bg-indigo-950/10" 
                      : "border-slate-800 bg-slate-950/20 hover:bg-slate-950/40 hover:border-slate-700"
                  }`}
                >
                  <input
                    id="product-csv-file-input"
                    type="file"
                    accept=".csv,.txt,.xlsx,.xls"
                    className="hidden"
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => {
                      if (e.target.files && e.target.files[0]) {
                        handleProductImportFile(e.target.files[0]);
                        e.target.value = "";
                      }
                    }}
                  />
                  <div className="flex flex-col items-center justify-center space-y-1">
                    <Upload className="w-4 h-4 text-slate-500" />
                    <p className="text-[10px] font-bold text-slate-350">Arraste ou clique para selecionar CSV ou Planilha Excel</p>
                    <p className="text-[8px] text-slate-500 font-mono">Formato: COD;DESCRIÇÃO;FATOR;VALOR;FATOR_HECTO na ordem do Excel</p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => handleProductImportText(productPasteText)}
                  disabled={!productPasteText.trim()}
                  className={`w-full py-2 rounded-xl font-mono text-xs font-bold transition-all uppercase tracking-wider ${
                    !productPasteText.trim()
                      ? "bg-slate-850 text-slate-600 border border-slate-800/40 cursor-not-allowed"
                      : "bg-indigo-600 hover:bg-indigo-500 text-white shadow-lg shadow-indigo-950/20 cursor-pointer hover:scale-[1.01]"
                  }`}
                >
                  Processar e Atualizar Produtos
                </button>
              </div>
            </div>
          </div>

          {/* List layout of products */}
          <div className="lg:col-span-7 bg-slate-900 border border-slate-800 p-5 rounded-2xl space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between border-b border-slate-800 pb-3 gap-2">
              <h3 className="font-bold text-xs text-white font-mono uppercase flex items-center gap-1.5">
                <Database className="w-3.5 h-3.5 text-indigo-400" />
                <span>Base de Produtos e Fatores de Conversão (HL)</span>
              </h3>
              
              <div className="flex items-center gap-2 flex-wrap">
                {/* Delete All Icon Button */}
                <button
                  type="button"
                  onClick={() => setConfirmClearAllProducts(true)}
                  disabled={productsList.length === 0}
                  className={`px-2.5 py-1 rounded-lg text-[10px] font-mono font-bold uppercase transition-all flex items-center gap-1 border ${
                    productsList.length === 0
                      ? "bg-slate-950 text-slate-700 border-slate-850 cursor-not-allowed opacity-50"
                      : "bg-red-950/40 hover:bg-red-900/60 border-red-800/60 text-red-300 hover:text-white cursor-pointer"
                  }`}
                  title="Apagar TODOS os registros da base de produtos"
                >
                  <Trash2 className="w-3 h-3 text-red-400" />
                  <span>Apagar Tudo</span>
                </button>

                {/* Delete Selected Items Button */}
                {selectedProductCodes.size > 0 && (
                  <button
                    type="button"
                    onClick={handleDeleteSelectedProducts}
                    className="px-2.5 py-1 bg-red-600 hover:bg-red-500 text-white rounded-lg text-[10px] font-mono font-bold uppercase transition-all flex items-center gap-1 shadow-md cursor-pointer animate-fade-in"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>Apagar Selecionados ({selectedProductCodes.size})</span>
                  </button>
                )}

                <div className="relative shrink-0">
                  <Search className="w-3 h-3 text-slate-500 absolute left-2.5 top-2.5" />
                  <input
                    type="text"
                    placeholder="Buscar produto ou SKU..."
                    value={searchProduct}
                    onChange={(e) => setSearchProduct(e.target.value)}
                    className="w-full sm:w-[160px] bg-slate-950 border border-slate-800 rounded-lg pl-8 pr-2 py-1 text-[11px] text-white focus:outline-none focus:border-indigo-500 font-sans"
                  />
                </div>
              </div>
            </div>

            {/* Confirm Clear All Products Modal */}
            {confirmClearAllProducts && (
              <div className="p-3 bg-red-950/80 border border-red-800 rounded-xl space-y-2 text-left animate-fade-in">
                <div className="flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                  <p className="text-[11px] text-red-200 font-sans">
                    <strong>ATENÇÃO CRÍTICA:</strong> Tem certeza que deseja apagar <strong>TODOS os {productsList.length} cadastros de produtos</strong>? Esta ação removerá totalmente a lista da base local e da nuvem.
                  </p>
                </div>
                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setConfirmClearAllProducts(false)}
                    className="px-3 py-1 bg-slate-900 border border-slate-800 hover:bg-slate-800 text-slate-300 text-[10px] font-mono rounded-lg cursor-pointer"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    onClick={handleClearAllProducts}
                    className="px-3 py-1 bg-red-600 hover:bg-red-500 text-white text-[10px] font-mono font-bold uppercase rounded-lg shadow cursor-pointer"
                  >
                    Sim, Apagar Tudo
                  </button>
                </div>
              </div>
            )}

            <div className="overflow-y-auto rounded-xl max-h-[500px] border border-slate-850/40">
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="bg-slate-950/80 sticky top-0 text-slate-450 font-mono text-[9px] uppercase font-bold border-b border-slate-800">
                    <th className="p-3 w-8 text-center">
                      <input
                        type="checkbox"
                        checked={
                          productsList.length > 0 &&
                          productsList.every(p => selectedProductCodes.has(p.codigo))
                        }
                        onChange={(e) => {
                          if (e.target.checked) {
                            setSelectedProductCodes(new Set(productsList.map(p => p.codigo)));
                          } else {
                            setSelectedProductCodes(new Set());
                          }
                        }}
                        className="rounded border-slate-800 bg-slate-900 text-indigo-600 focus:ring-0 cursor-pointer"
                        title="Selecionar todos os produtos"
                      />
                    </th>
                    <th className="p-3">SKU</th>
                    <th className="p-3">Descrição Comercial</th>
                    <th className="p-3 text-center">Fator (Uds/SKU)</th>
                    <th className="p-3 text-center">Valor (R$)</th>
                    <th className="p-3 text-center">Fator HL</th>
                    <th className="p-3 text-center">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-850">
                  {(() => {
                    const q = searchProduct.trim().toLowerCase();
                    const filtered = productsList.filter(
                      p => p.codigo.includes(q) || p.descricao.toLowerCase().includes(q)
                    );
                    
                    if (filtered.length === 0) {
                      return (
                        <tr>
                          <td colSpan={7} className="p-8 text-center text-slate-500 font-mono">Nenhum produto cadastrado na base.</td>
                        </tr>
                      );
                    }
                    
                    // Show top 100 products for performance
                    return filtered.slice(0, 100).map(p => (
                      <tr 
                        key={p.codigo} 
                        className={`hover:bg-slate-950/20 ${selectedProductCodes.has(p.codigo) ? "bg-indigo-950/20" : ""}`}
                      >
                        <td className="p-3 text-center">
                          <input
                            type="checkbox"
                            checked={selectedProductCodes.has(p.codigo)}
                            onChange={(e) => {
                              const next = new Set(selectedProductCodes);
                              if (e.target.checked) {
                                next.add(p.codigo);
                              } else {
                                next.delete(p.codigo);
                              }
                              setSelectedProductCodes(next);
                            }}
                            className="rounded border-slate-800 bg-slate-900 text-indigo-600 focus:ring-0 cursor-pointer"
                          />
                        </td>
                        <td className="p-3 font-mono text-indigo-400 font-semibold text-[11px]">#{p.codigo}</td>
                        <td className="p-3 font-sans font-medium text-slate-200 uppercase text-[11px]">{p.descricao}</td>
                        <td className="p-3 font-mono text-center text-slate-350">{p.fator !== undefined ? p.fator : 12}</td>
                        <td className="p-3 font-mono text-center text-emerald-400 font-semibold">R$ {(p.valor !== undefined ? p.valor : 0).toFixed(2)}</td>
                        <td className="p-3 font-mono text-center text-slate-300 font-semibold">{p.fatorHecto.toFixed(4)} HL</td>
                        <td className="p-3">
                          <div className="flex items-center justify-center gap-1.5">
                            <button
                              onClick={() => {
                                setNewProductCodigo(p.codigo);
                                setNewProductDescricao(p.descricao);
                                setNewProductFator(p.fator !== undefined ? p.fator.toString() : "12");
                                setNewProductValor(p.valor !== undefined ? p.valor.toString() : "0");
                                setNewProductFatorHecto(p.fatorHecto.toString());
                                setEditingProductCodigo(p.codigo);
                                document.getElementById("gestor-produtos-sub-con")?.scrollIntoView({ behavior: 'smooth' });
                              }}
                              className="p-1 rounded border border-slate-800 bg-slate-950 text-slate-450 hover:bg-slate-850 hover:text-white cursor-pointer transition-all"
                              title="Editar Produto"
                            >
                              <Pencil className="w-3 h-3" />
                            </button>
                            <button
                              onClick={() => handleDeleteProduct(p.codigo)}
                              className={`p-1 rounded border transition-all ${
                                confirmDeleteProduct === p.codigo
                                  ? "border-red-900 bg-red-950 text-red-300 font-bold px-2 text-[9px] uppercase cursor-pointer"
                                  : "border-slate-800 bg-slate-950 text-slate-450 hover:bg-slate-850 hover:text-red-400 cursor-pointer"
                              }`}
                              title="Remover Produto"
                            >
                              {confirmDeleteProduct === p.codigo ? "Confirmar" : <Trash2 className="w-3 h-3" />}
                            </button>
                          </div>
                        </td>
                      </tr>
                    ));
                  })()}
                </tbody>
              </table>
            </div>
            
            {(() => {
              const q = searchProduct.trim().toLowerCase();
              const filteredCount = productsList.filter(
                p => p.codigo.includes(q) || p.descricao.toLowerCase().includes(q)
              ).length;
              if (filteredCount > 100) {
                return (
                  <p className="text-[10px] text-slate-500 italic text-center">
                    Mostrando apenas os primeiros 100 resultados de {filteredCount}. Utilize o campo de busca acima para refinar.
                  </p>
                );
              }
              return null;
            })()}
          </div>
        </div>
      )}

      {false && activeSubTab === "espelho" && (
        <div className="bg-slate-900 border border-slate-800 p-5 rounded-2xl shadow-xl space-y-4 text-left">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-800 pb-3">
            <div className="space-y-1">
              <h3 className="text-sm font-bold font-mono text-white uppercase tracking-wide flex items-center gap-2">
                <FileText className="w-4 h-4 text-indigo-400" /> Espelho de Reposições e Trocas Aprovadas
              </h3>
              <p className="text-[11px] text-slate-400 font-sans">
                Consulte e imprima a lista consolidada de todas as anomalias e devoluções homologadas e liquidadas ("cadastradas") na data de referência.
              </p>
            </div>
            <button
              onClick={() => setIsPrintingEspelho(true)}
              disabled={espelhoFiltrado.length === 0}
              className={`px-4 py-2 rounded-xl font-mono text-xs font-bold transition-all flex items-center gap-2 uppercase tracking-wider shadow-md ${
                espelhoFiltrado.length === 0
                  ? "bg-slate-800 text-slate-600 border border-slate-850 cursor-not-allowed"
                  : "bg-indigo-600 hover:bg-indigo-500 text-white shadow-indigo-950/25 cursor-pointer hover:scale-[1.02] active:scale-95"
              }`}
            >
              <Printer className="w-4 h-4" />
              <span>Imprimir Espelho</span>
            </button>
          </div>

          {/* Filters Bar */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3 bg-slate-950/40 p-4 border border-slate-850 rounded-xl items-end">
            <div className="md:col-span-4 space-y-1">
              <label className="text-[10px] text-slate-400 font-mono block">Data de Referência (Aprovação/Cadastro)</label>
              <input
                type="date"
                defaultValue={new Date().toISOString().split("T")[0]}
                onChange={(e) => {
                  if (e.target.value) {
                    const [year, month, day] = e.target.value.split("-");
                    setFilterEspelhoDate(`${day}/${month}/${year}`);
                  } else {
                    setFilterEspelhoDate(new Date().toLocaleDateString("pt-BR"));
                  }
                }}
                className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-1.5 text-xs text-slate-200 font-mono focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div className="md:col-span-8 space-y-1">
              <label className="text-[10px] text-slate-400 font-mono block">Filtrar por palavras-chave</label>
              <div className="relative">
                <Search className="absolute left-3 top-2.5 w-3.5 h-3.5 text-slate-500" />
                <input
                  type="text"
                  placeholder="Buscar por NB, Cliente, Produto, Cidade..."
                  value={searchEspelho}
                  onChange={(e) => setSearchEspelho(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 rounded-lg pl-9 pr-3 py-1.5 text-xs text-slate-200 font-sans focus:border-indigo-500 focus:outline-none"
                />
              </div>
            </div>
          </div>

          {/* Main Table */}
          <div className="border border-slate-850 rounded-xl overflow-hidden bg-slate-950 font-sans text-xs">
            <div className="p-3 bg-slate-900/60 border-b border-slate-850 flex justify-between items-center text-[10.5px] font-mono text-slate-400">
              <span>Registros encontrados na data <strong className="text-white font-bold">{filterEspelhoDate}</strong>:</span>
              <span className="font-bold text-indigo-400 bg-indigo-950/40 border border-indigo-900/40 px-2 py-0.5 rounded">{espelhoFiltrado.length} Reposições</span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-950 text-slate-400 text-[10px] font-bold uppercase border-b border-slate-850">
                    <th className="p-3">NB</th>
                    <th className="p-3">CLIENTE / CIDADE</th>
                    <th className="p-3">PRODUTO (SKU)</th>
                    <th className="p-3 text-center">QUANTIDADE / UNIDADE</th>
                    <th className="p-3">MAPA / NF</th>
                    <th className="p-3">CANAL</th>
                    <th className="p-3">HORÁRIO APROV.</th>
                    <th className="p-3 text-center">AÇÃO</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-850">
                  {espelhoFiltrado.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="p-8 text-center text-slate-500 font-mono text-xs italic">
                        Nenhuma reposição/troca foi localizada com o status "Aprovada/Cadastrada" para a data {filterEspelhoDate}.
                      </td>
                    </tr>
                  ) : (
                    espelhoFiltrado.map((item, idx) => (
                      <tr key={idx} className="hover:bg-slate-850/20 text-slate-350">
                        <td className="p-3 font-mono font-bold text-white text-xs align-middle">{item.nb}</td>
                        <td className="p-3 space-y-0.5 uppercase align-middle">
                          <p className="font-bold text-slate-200 text-xs">{item.razaoSocial}</p>
                          <div className="flex gap-2 items-center text-[10px]">
                            <span className="text-slate-400 font-mono">{item.nomeFantasia}</span>
                            <span className="text-slate-500">•</span>
                            <span className="text-sky-300 font-bold font-mono text-xs uppercase bg-sky-950 border border-sky-500/80 px-2 py-0.5 rounded badge-3d flex items-center gap-1">📍 {item.municipio}</span>
                          </div>
                        </td>
                        <td className="p-3 uppercase align-middle">
                          <p className="font-bold text-slate-300">{item.productDesc}</p>
                          <p className="text-[10px] text-slate-500 font-mono">SKU: #{item.productCode}</p>
                        </td>
                        <td className="p-3 text-center align-middle font-mono">
                          <span className="font-black text-amber-300 text-xs bg-slate-900/90 border border-slate-700/80 px-2.5 py-1 rounded badge-3d inline-block shadow-sm">
                            {item.quantidade}/{item.unidadeType === "SKU" ? "SKU" : "UND"}
                          </span>
                        </td>
                        <td className="p-3 font-mono text-[10.5px] align-middle">
                          <p className="text-slate-300">NF: {item.nf || "N/A"}</p>
                          <p className="text-slate-500 text-[9px]">MAPA: {item.mapa || "N/A"}</p>
                        </td>
                        <td className="p-3 font-mono text-[10.5px] text-indigo-400 font-semibold uppercase align-middle">{item.solicitante}</td>
                        <td className="p-3 text-slate-400 font-mono text-[10.5px] align-middle">
                          {item.cadastroDate ? item.cadastroDate.split(" ")[1] || "---" : "---"}
                        </td>
                        <td className="p-3 text-center align-middle">
                          <button
                            onClick={() => handleDeleteApprovedItemInManagers(item.requestId, item.productCode)}
                            className="px-2 py-1 bg-red-950/80 hover:bg-red-900 border border-red-800/60 rounded text-red-300 text-[10px] font-bold font-mono transition-colors cursor-pointer flex items-center justify-center gap-1 mx-auto btn-3d"
                            title="Excluir item do Espelho do Dia e do sistema"
                          >
                            <Trash2 className="w-3 h-3" />
                            <span>Excluir</span>
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Safety operations help cards */}
      <div className="bg-slate-900/45 p-4 rounded-xl border border-slate-850 text-slate-400 font-mono text-[10px] space-y-1.5 leading-relaxed text-left">
        <span className="font-bold text-slate-200 block uppercase font-sans text-[9px] tracking-wide mb-1 flex items-center gap-1.5">
          <AlertCircle className="w-3.5 h-3.5 text-blue-400" /> Notas de Sincronização Local:
        </span>
        <p>1. Todas as alterações efetuadas em motoristas, ajudantes e representantes são salvas em tempo-real no navegador, e atualizam campos retroativos imediatamente.</p>
        <p>2. Os CPFs cadastrados para os motoristas e ajudantes serão sugeridos automaticamente durante o preenchimento de vales físicos de faturamento.</p>
        <p>3. A exclusão de um setor remove as restrições e visualizações referentes a esse canal no Portal do Representante.</p>
      </div>
    </div>
  );
}
