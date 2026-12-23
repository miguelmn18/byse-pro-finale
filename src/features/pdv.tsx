// @ts-nocheck
import React, { useState, useEffect, useRef } from "react";
import {
  Search,
  X,
  UserPlus,
  ShoppingCart,
  ArrowLeft,
  RotateCcw,
} from "lucide-react";
import { inputStyle, lbl } from "../utils/helpers";
import { SectionTitle } from "../components/common";
import { CustomerRegistration } from "./CustomerRegistration";

export function PDV({
  isEmployee = false,
  device,
  customers = [],
  setCustomers,
  products = [],
  setProducts,
  stockLocations = [],
  sellers = [],
  sales = [],
  setSales,
  onSaleCompleted,
  apiUrl,
  card,
  border,
  subtext,
  accent,
  text,
}) {
  // Aceita VITE_API_URL com ou sem o sufixo /api, evitando /api/api nas rotas.
  const API_URL = String(
    apiUrl || import.meta.env.VITE_API_URL ||
      (window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1"
        ? "http://localhost:3333"
        : "https://superb-enjoyment-production-9659.up.railway.app")
  ).replace(/\/+$/, "").replace(/\/api$/i, "");

  // ==========================================
  // CONTROLO DE TEMPO E PERSISTÊNCIA CONTÍNUA (localStorage)
  // ==========================================
  // A persistência é isolada por loja/login. Nunca armazenamos imagens ou o objeto
  // completo do produto no carrinho: isso poderia estourar a quota do navegador.
  const getPdvUserId = () => {
    try {
      const user = JSON.parse(localStorage.getItem("byse_user") || "{}");
      return String(user.id || localStorage.getItem("userId") || "guest");
    } catch {
      return String(localStorage.getItem("userId") || "guest");
    }
  };
  const STORAGE_KEY = `byse_pdv_persistent_data_${getPdvUserId()}`;
  const LEGACY_STORAGE_KEY = "byse_pdv_persistent_data";
  const TIMEOUT_DURATION = 10 * 60 * 1000; // 10 minutos

  const compactCartItem = (item = {}) => ({
    id: item.id ?? item.productId ?? item.product_id,
    name: String(item.name || item.nome || "Produto"),
    price: Number(item.price ?? item.preco ?? 0) || 0,
    qty: Math.max(1, Number(item.qty ?? item.quantity ?? 1) || 1),
    variationName: String(item.variationName || item.variation || ""),
    variation: String(item.variationName || item.variation || ""),
  });

  const compactCustomer = (customer) => customer ? ({
    id: customer.id,
    name: String(customer.name || customer.nome || ""),
    phone: String(customer.phone || customer.telefone || ""),
    cashback: Number(customer.cashback || 0),
  }) : null;

  const getInitialState = (key, defaultValue) => {
    try {
      let saved = localStorage.getItem(STORAGE_KEY);
      // Migração de sessões antigas: lê a chave global somente como fallback.
      if (!saved) saved = localStorage.getItem(LEGACY_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        const elapsed = Date.now() - Number(parsed.timestamp || 0);
        if (elapsed < TIMEOUT_DURATION) {
          const value = parsed[key] !== undefined ? parsed[key] : defaultValue;
          if (key === "cart" && Array.isArray(value)) return value.map(compactCartItem);
          if (key === "selectedCustomer" || key === "foundCustomer") return compactCustomer(value);
          return value;
        }
        localStorage.removeItem(STORAGE_KEY);
        localStorage.removeItem(LEGACY_STORAGE_KEY);
      }
    } catch (e) {
      console.warn("Sessão antiga do PDV inválida ou excedida; iniciando uma sessão limpa.", e);
      try { localStorage.removeItem(STORAGE_KEY); } catch {}
      try { localStorage.removeItem(LEGACY_STORAGE_KEY); } catch {}
    }
    return defaultValue;
  };

  const [step, setStep] = useState(() => getInitialState("step", "gate"));
  const [phoneQuery, setPhoneQuery] = useState(() =>
    getInitialState("phoneQuery", ""),
  );
  const [foundCustomer, setFoundCustomer] = useState(() =>
    getInitialState("foundCustomer", null),
  );
  const [selectedCustomer, setSelectedCustomer] = useState(() =>
    getInitialState("selectedCustomer", null),
  );
  const [cart, setCart] = useState(() => getInitialState("cart", []));
  const [discount, setDiscount] = useState(() =>
    getInitialState("discount", 0),
  );

  const [customerSuggestions, setCustomerSuggestions] = useState([]);
  const [lastCompletedSale, setLastCompletedSale] = useState(null);

  const [productQuery, setProductQuery] = useState("");
  const [selectedCategory, setSelectedCategory] = useState("Todos produtos");
  // Patrão começa "sem vendedor" para não creditar comissão a alguém por engano.
  const [seller, setSeller] = useState(isEmployee ? sellers[0]?.name || "" : "");
  const [paymentMethod, setPaymentMethod] = useState("Pix");
  const [gender, setGender] = useState("Prefiro não informar");
  const [salesChannel, setSalesChannel] = useState("Loja física");
  const [deliveryType, setDeliveryType] = useState("Retirada");

  // Estado para modal/seleção de variação de um produto clicado
  const [activeProductForVariation, setActiveProductForVariation] =
    useState(null);
  const [selectedVariationOption, setSelectedVariationOption] = useState("");

  const [cashbackPercent, setCashbackPercent] = useState(0);
  const [cashbackValidityDays, setCashbackValidityDays] = useState(30);
  const [cashbackMessage, setCashbackMessage] = useState(
    "Oi {nome}, você tem {saldo} em cashback te esperando na nossa loja! Aproveite antes de vencer em {vencimento}. 🎁",
  );

  // A mensagem de venda é uma configuração permanente por usuário/loja.
  // O localStorage funciona como fallback imediato; a fonte oficial continua sendo a API/Railway.
  const DEFAULT_SALE_WHATSAPP_MESSAGE =
    "Olá {nome}! Obrigado pela sua compra na BYSE PRO. Você ganhou {cashback} de cashback. Seu saldo já está disponível para a próxima compra. 🎁";
  const getSaleMessageStorageKey = () => {
    try {
      const user = JSON.parse(localStorage.getItem("byse_user") || "{}");
      const userId = user.id || localStorage.getItem("userId") || "guest";
      return `byse_pdv_sale_whatsapp_message_${userId}`;
    } catch {
      return "byse_pdv_sale_whatsapp_message_guest";
    }
  };

  const [saleWhatsappMessage, setSaleWhatsappMessage] = useState(() => {
    try {
      const saved = localStorage.getItem(getSaleMessageStorageKey());
      return saved !== null ? saved : DEFAULT_SALE_WHATSAPP_MESSAGE;
    } catch {
      return DEFAULT_SALE_WHATSAPP_MESSAGE;
    }
  });

  // Número de WhatsApp do próprio usuário/loja, persistido por login no backend.
  const getSaleWhatsappPhoneStorageKey = () => {
    try {
      const user = JSON.parse(localStorage.getItem("byse_user") || "{}");
      const userId = user.id || localStorage.getItem("userId") || "guest";
      return `byse_pdv_sale_whatsapp_phone_${userId}`;
    } catch {
      return "byse_pdv_sale_whatsapp_phone_guest";
    }
  };

  const [saleWhatsappPhone, setSaleWhatsappPhone] = useState(() => {
    try {
      return localStorage.getItem(getSaleWhatsappPhoneStorageKey()) || "";
    } catch {
      return "";
    }
  });
  const [savingWhatsappPhone, setSavingWhatsappPhone] = useState(false);
  const [whatsappPhoneSaveStatus, setWhatsappPhoneSaveStatus] = useState("");
  const [activeReminderButton, setActiveReminderButton] = useState(false);

  useEffect(() => {
    // Persiste somente os campos necessários para retomar o atendimento.
    // Fotos/base64, estoque completo, variações e metadados do produto ficam fora.
    const currentState = {
      step,
      phoneQuery: String(phoneQuery || "").slice(0, 40),
      foundCustomer: compactCustomer(foundCustomer),
      selectedCustomer: compactCustomer(selectedCustomer),
      cart: Array.isArray(cart) ? cart.map(compactCartItem) : [],
      discount: Number(discount) || 0,
      timestamp: Date.now(),
    };

    try {
      // Remove primeiro a sessão antiga (que podia conter fotos/base64 gigantes)
      // para liberar espaço antes de gravar a versão compacta.
      try { localStorage.removeItem(LEGACY_STORAGE_KEY); } catch {}
      localStorage.setItem(STORAGE_KEY, JSON.stringify(currentState));
    } catch (error) {
      // QuotaExceededError nunca deve derrubar a tela do PDV.
      console.warn("Não foi possível persistir a sessão do PDV no navegador. A venda continua disponível.", error);
      try {
        const minimalState = {
          step,
          phoneQuery: "",
          foundCustomer: null,
          selectedCustomer: compactCustomer(selectedCustomer),
          cart: Array.isArray(cart) ? cart.map(compactCartItem) : [],
          discount: Number(discount) || 0,
          timestamp: Date.now(),
        };
        try { localStorage.removeItem(STORAGE_KEY); } catch {}
        localStorage.setItem(STORAGE_KEY, JSON.stringify(minimalState));
      } catch (fallbackError) {
        console.warn("Armazenamento local indisponível; a sessão continuará apenas em memória.", fallbackError);
      }
    }
  }, [step, phoneQuery, foundCustomer, selectedCustomer, cart, discount]);

  useEffect(() => {
    fetchUserSettings();

    const handleCashbackConfigUpdated = (event) => {
      const config = event?.detail || {};
      if (config.cashbackPercentage !== undefined)
        setCashbackPercent(Number(config.cashbackPercentage) || 0);
      if (config.cashbackValidityDays !== undefined)
        setCashbackValidityDays(Math.max(1, Number(config.cashbackValidityDays) || 30));
      if (config.cashbackMessage)
        setCashbackMessage(config.cashbackMessage);
    };

    window.addEventListener("byse:cashback-config-updated", handleCashbackConfigUpdated);
    return () => window.removeEventListener("byse:cashback-config-updated", handleCashbackConfigUpdated);
  }, []);

  const fetchUserSettings = async () => {
    try {
      const token = localStorage.getItem("byse_token");
      const user = JSON.parse(localStorage.getItem("byse_user") || "{}");
      const headers = {
        Authorization: `Bearer ${token}`,
        "x-user-id": user.id || localStorage.getItem("userId") || "user_1",
      };
      const res = await fetch(`${API_URL}/api/pdv/config`, { headers });
      if (res.ok) {
        const data = await res.json();
        if (data.cashbackPercentage !== undefined)
          setCashbackPercent(Number(data.cashbackPercentage));
        if (data.cashbackValidityDays !== undefined)
          setCashbackValidityDays(Number(data.cashbackValidityDays));
        if (data.cashbackMessage) setCashbackMessage(data.cashbackMessage);

        // A API/Railway é a fonte oficial. Se ainda não existir uma mensagem salva,
        // usamos o valor local como fallback e, se necessário, o padrão.
        const serverSaleMessage =
          typeof data.saleWhatsappMessage === "string"
            ? data.saleWhatsappMessage
            : typeof data.salesWhatsappMessage === "string"
              ? data.salesWhatsappMessage
              : null;

        if (serverSaleMessage !== null) {
          setSaleWhatsappMessage(serverSaleMessage);
          try {
            localStorage.setItem(getSaleMessageStorageKey(), serverSaleMessage);
          } catch {}
        } else {
          try {
            const localSaleMessage = localStorage.getItem(
              getSaleMessageStorageKey(),
            );
            if (localSaleMessage !== null)
              setSaleWhatsappMessage(localSaleMessage);
          } catch {}
        }

        if (typeof data.saleWhatsappPhone === "string") {
          setSaleWhatsappPhone(data.saleWhatsappPhone);
          try {
            localStorage.setItem(
              getSaleWhatsappPhoneStorageKey(),
              data.saleWhatsappPhone,
            );
          } catch {}
        }

        if (data.activeReminderButton !== undefined)
          setActiveReminderButton(Boolean(data.activeReminderButton));
      }
    } catch (e) {
      console.error("Erro ao buscar configurações do PDV", e);
    }
  };

  const saveUserSettings = async (updatedSettings = {}) => {
    try {
      const token = localStorage.getItem("byse_token");
      const user = JSON.parse(localStorage.getItem("byse_user") || "{}");
      const headers = {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
        "x-user-id": user.id || localStorage.getItem("userId") || "user_1",
      };

      // Quando a mensagem for alterada, salva imediatamente no navegador também.
      // Isso evita perder a última edição caso a tela seja recarregada antes da resposta da API.
      if (
        Object.prototype.hasOwnProperty.call(
          updatedSettings,
          "saleWhatsappMessage",
        )
      ) {
        try {
          localStorage.setItem(
            getSaleMessageStorageKey(),
            String(updatedSettings.saleWhatsappMessage ?? ""),
          );
        } catch {}
      }

      const currentConfig = {
        cashbackPercentage: cashbackPercent,
        cashbackValidityDays,
        cashbackMessage,
        saleWhatsappMessage,
        saleWhatsappPhone,
        activeReminderButton,
        ...updatedSettings,
      };

      const response = await fetch(`${API_URL}/api/pdv/config`, {
        method: "PUT",
        headers,
        body: JSON.stringify(currentConfig),
      });

      if (!response.ok) {
        throw new Error(
          `Falha ao salvar configuração do PDV (${response.status})`,
        );
      }

      return true;
    } catch (e) {
      console.error("Erro ao salvar configurações", e);
      return false;
    }
  };

  const handleSaleWhatsappMessageChange = (value) => {
    setSaleWhatsappMessage(value);
    try {
      localStorage.setItem(getSaleMessageStorageKey(), value);
    } catch {}
  };

  const handleSaleWhatsappMessageBlur = async () => {
    // O blur grava a edição completa no banco.
    await saveUserSettings({ saleWhatsappMessage });
  };

  const handleSaleWhatsappPhoneChange = (value) => {
    // Permite digitar número nacional com DDD, com ou sem +55.
    const cleaned = value.replace(/[^\d+()\s-]/g, "");
    setSaleWhatsappPhone(cleaned);
    setWhatsappPhoneSaveStatus("");
    try {
      localStorage.setItem(getSaleWhatsappPhoneStorageKey(), cleaned);
    } catch {}
  };

  const handleSaleWhatsappPhoneBlur = async () => {
    setSavingWhatsappPhone(true);
    setWhatsappPhoneSaveStatus("");
    const ok = await saveUserSettings({ saleWhatsappPhone });
    setSavingWhatsappPhone(false);
    setWhatsappPhoneSaveStatus(
      ok
        ? "Número salvo para este login."
        : "Não foi possível salvar no servidor. Tente novamente.",
    );
  };

  // Os IDs vêm exclusivamente do banco; não criar IDs locais fictícios,
  // pois as chaves de products.stocks precisam ser exatamente as mesmas.
  const availableStockLocations = Array.isArray(stockLocations)
    ? stockLocations
    : [];

  const getDefaultStockLocation = () => {
    const physicalLocation = availableStockLocations.find((location) =>
      /loja\s*f[ií]sica/i.test(String(location.name || "")),
    );
    return String(
      physicalLocation?.id || availableStockLocations[0]?.id || "",
    );
  };

  const [selectedStockLoc, setSelectedStockLoc] = useState(
    getDefaultStockLocation,
  );

  useEffect(() => {
    if (!availableStockLocations.length) return;
    const stillExists = availableStockLocations.some(
      (location) => String(location.id) === String(selectedStockLoc),
    );
    if (!stillExists) setSelectedStockLoc(getDefaultStockLocation());
  }, [stockLocations, selectedStockLoc]);

  const categories = [
    "Todos produtos",
    ...Array.from(new Set(products.map((p) => p.category || "Sem categoria"))),
  ];

  const handleCustomerInputChange = (value) => {
    setPhoneQuery(value);
    setFoundCustomer(null);

    if (!value || value.trim().length === 0) {
      setCustomerSuggestions([]);
      return;
    }

    const queryClean = value.trim().toLowerCase();
    const queryDigits = queryClean.replace(/\D/g, "");

    const matches = customers.filter((c) => {
      const nameMatch = c.name && c.name.toLowerCase().includes(queryClean);
      const phoneDigits = c.phone ? c.phone.replace(/\D/g, "") : "";
      const phoneMatch =
        queryDigits.length > 0 && phoneDigits.includes(queryDigits);
      return nameMatch || phoneMatch;
    });

    setCustomerSuggestions(matches);

    if (matches.length === 1) {
      setFoundCustomer(matches[0]);
    }
  };

  const search = () => {
    if (!phoneQuery || phoneQuery.trim().length === 0) {
      setFoundCustomer(null);
      setCustomerSuggestions([]);
      return;
    }

    const queryClean = phoneQuery.trim().toLowerCase();
    const queryDigits = queryClean.replace(/\D/g, "");

    const match = customers.find((c) => {
      const nameMatch = c.name && c.name.toLowerCase().includes(queryClean);
      const phoneDigits = c.phone ? c.phone.replace(/\D/g, "") : "";
      const phoneMatch =
        queryDigits.length > 0 && phoneDigits.includes(queryDigits);
      return nameMatch || phoneMatch;
    });

    if (match) {
      setFoundCustomer(match);
      setCustomerSuggestions([match]);
    } else {
      setFoundCustomer(null);
      setCustomerSuggestions([]);
    }
  };

  const handleKeyDownSearch = (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      if (customerSuggestions.length === 1) {
        startOrderWithFoundCustomer(customerSuggestions[0]);
      } else if (foundCustomer) {
        startOrderWithFoundCustomer(foundCustomer);
      } else {
        search();
      }
    }
  };

  const saveNewCustomer = async (newCustomerData) => {
    const newCust = {
      id: "c" + Date.now(),
      ...newCustomerData,
      data_aniversario:
        newCustomerData.data_aniversario || newCustomerData.birthDate || null,
      cashback: 0,
    };

    const token = localStorage.getItem("byse_token");
    const user = JSON.parse(localStorage.getItem("byse_user") || "{}");
    const headers = {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
      "x-user-id": user.id || localStorage.getItem("userId") || "user_1",
    };

    try {
      await fetch(`${API_URL}/api/clientes`, {
        method: "POST",
        headers,
        body: JSON.stringify(newCust),
      });

      if (typeof setCustomers === "function") {
        setCustomers([...customers, newCust]);
      }
      setSelectedCustomer(newCust);
      setStep("order");
    } catch (error) {
      console.error("Erro ao salvar cliente:", error);
      alert("Erro ao salvar novo cliente no servidor.");
    }
  };

  const startOrderWithoutCustomer = () => {
    setSelectedCustomer(null);
    setStep("order");
  };

  const startOrderWithFoundCustomer = (cust) => {
    setSelectedCustomer(cust);
    setStep("order");
  };

  const backToGate = () => {
    localStorage.removeItem(STORAGE_KEY);
    setStep("gate");
    setPhoneQuery("");
    setFoundCustomer(null);
    setCustomerSuggestions([]);
    setSelectedCustomer(null);
    setCart([]);
    setProductQuery("");
    setLastCompletedSale(null);
    setDiscount(0);
  };

  // Cancela somente a compra que ainda não foi finalizada.
  // Como finalizeSale() ainda não foi executada, não há venda para estornar
  // nem alterações de estoque, cashback ou mensagens de WhatsApp para reverter.
  const handleCancelPurchase = () => {
    const confirmed = window.confirm(
      "Deseja realmente cancelar esta compra? Todos os produtos adicionados ao carrinho e os dados deste atendimento serão descartados."
    );

    if (!confirmed) return;

    localStorage.removeItem(STORAGE_KEY);
    setStep("gate");
    setPhoneQuery("");
    setFoundCustomer(null);
    setCustomerSuggestions([]);
    setSelectedCustomer(null);
    setCart([]);
    setDiscount(0);
    setProductQuery("");
    setSelectedCategory("Todos produtos");
    setActiveProductForVariation(null);
    setSelectedVariationOption("");
    setLastCompletedSale(null);
  };

  const handleProductClick = (prod) => {
    const variationsList =
      prod.variations || prod.options || prod.variationList || [];
    if (Array.isArray(variationsList) && variationsList.length > 0) {
      setActiveProductForVariation(prod);
      const firstOpt =
        typeof variationsList[0] === "string"
          ? variationsList[0]
          : variationsList[0].name || "";
      setSelectedVariationOption(firstOpt.trim());
    } else {
      addToCartWithVariation(prod, "");
    }
  };

  const addToCartWithVariation = (prod, chosenVariation) => {
    const cleanVariation = (chosenVariation || "").trim();

    setCart((prev) => {
      const existsIndex = prev.findIndex(
        (item) =>
          String(item.id) === String(prod.id) &&
          (item.variationName || item.variation || "").trim() ===
            cleanVariation,
      );

      if (existsIndex > -1) {
        return prev.map((item, idx) =>
          idx === existsIndex ? { ...item, qty: item.qty + 1 } : item,
        );
      }

      return [
        ...prev,
        compactCartItem({
          id: prod.id,
          name: prod.name,
          price: prod.price,
          qty: 1,
          variationName: cleanVariation,
          variation: cleanVariation,
        }),
      ];
    });
    setActiveProductForVariation(null);
    setSelectedVariationOption("");
  };

  const filteredProducts = products.filter((p) => {
    const matchesCategory =
      selectedCategory === "Todos produtos" || p.category === selectedCategory;
    const query = productQuery.toLowerCase();
    const matchesQuery =
      (p.name && p.name.toLowerCase().includes(query)) ||
      (p.barcode && p.barcode.toLowerCase().includes(query)) ||
      (p.code && p.code.toLowerCase().includes(query));
    return matchesCategory && matchesQuery;
  });

  const subtotal = cart.reduce(
    (acc, item) => acc + (Number(item.price) || 0) * item.qty,
    0,
  );
  const total = Math.max(0, subtotal - Number(discount));
  const earnedCashbackCalc = selectedCustomer
    ? total * (cashbackPercent / 100)
    : 0;

  const handlePrintReceipt = (saleData) => {
    if (!saleData) return;
    window.print();
  };

  const handleDownloadPDF = (saleData) => {
    if (!saleData) return;
    window.print();
  };

  const finalizeSale = async () => {
    if (cart.length === 0) {
      alert("O carrinho está vazio!");
      return;
    }

    if (!availableStockLocations.length || !selectedStockLoc) {
      alert(
        "Os locais de estoque ainda não foram carregados. Atualize a tela e tente novamente.",
      );
      return;
    }

    const currentLocObj = availableStockLocations.find(
      (l) => String(l.id) === String(selectedStockLoc),
    );

    const localName = currentLocObj ? currentLocObj.name : "Estoque Principal";

    const formattedItems = cart.map((item) => {
      const varName = String(item.variationName || item.variation || "").trim();

      const itemQty = Math.max(1, Number(item.qty || item.quantity || 1));

      return {
        // Somente os dados necessários para registrar a venda; imagens/base64
        // e demais metadados do catálogo não devem ser enviados no payload.
        id: item.id,
        name: item.name,
        productId: item.id,
        product_id: item.id,

        price: Number(item.price || 0),
        qty: itemQty,
        quantity: itemQty,

        // ID do local escolhido
        stockLocation: String(selectedStockLoc),
        stock_location: String(selectedStockLoc),

        // Nome correspondente ao local escolhido
        local: localName,
        location: localName,

        // Variação
        variationName: varName,
        variation: varName,
      };
    });

    const cashbackEarnedVal = earnedCashbackCalc;

    const newSale = {
      id: `pur_${Date.now()}`,

      customerId: selectedCustomer ? selectedCustomer.id : null,

      customer_id: selectedCustomer ? selectedCustomer.id : null,

      customer_name: selectedCustomer ? selectedCustomer.name : "Cliente Geral",

      seller: seller,

      payment_method: paymentMethod,

      discount: Number(discount) || 0,

      total: total,

      subtotal: subtotal,

      earned_cashback: cashbackEarnedVal,

      gender: gender,

      sales_channel: salesChannel,

      delivery_type: deliveryType,

      items: formattedItems,

      date: new Date().toISOString(),
    };

    const token = localStorage.getItem("byse_token");

    const user = JSON.parse(localStorage.getItem("byse_user") || "{}");

    const headers = {
      "Content-Type": "application/json",

      Authorization: `Bearer ${token}`,

      "x-user-id": user.id || localStorage.getItem("userId") || "user_1",
    };

    try {
      const response = await fetch(`${API_URL}/api/sales`, {
        method: "POST",
        headers,
        body: JSON.stringify(newSale),
      });

      const saleResponseData = await response.json().catch(() => ({}));

      if (!response.ok || saleResponseData.success === false) {
        throw new Error(
          saleResponseData.error ||
          saleResponseData.message ||
          "Falha ao salvar a venda no servidor.",
        );
      }

      localStorage.removeItem(STORAGE_KEY);

      if (selectedCustomer && typeof setCustomers === "function" && cashbackEarnedVal > 0) {
        // A data retornada pela API é a mesma gravada no banco de dados.
        const expirationDate =
          saleResponseData.cashbackExpirationDate ||
          (() => {
            const d = new Date();
            d.setUTCDate(d.getUTCDate() + Number(saleResponseData.cashbackValidityDays || cashbackValidityDays || 30));
            return d.toISOString().slice(0, 10);
          })();

        const updatedCustomersList = customers.map((c) =>
          String(c.id) === String(selectedCustomer.id)
            ? {
                ...c,
                cashback: Number(c.cashback || 0) + cashbackEarnedVal,
                cashbackExpirationDate: expirationDate,
                cashback_expiration_date: expirationDate,
                cashback_expiry: expirationDate,
              }
            : c,
        );

        setCustomers(updatedCustomersList);
      }

      if (typeof setSales === "function") {
        setSales([...sales, newSale]);
      }

      if (typeof onSaleCompleted === "function") {
        onSaleCompleted();
      }

      setLastCompletedSale(newSale);

      // WhatsApp: envio direto pelo backend/Baileys, sem abrir nova aba.
      // Destinatário: somente o cliente cadastrado selecionado.
      const registeredCustomer =
        selectedCustomer?.id != null
          ? customers.find(
              (customer) => String(customer.id) === String(selectedCustomer.id),
            )
          : null;

      const customerPhone =
        registeredCustomer?.phone ||
        registeredCustomer?.telefone ||
        registeredCustomer?.whatsapp ||
        registeredCustomer?.celular ||
        "";

      let customerPhoneDigits = String(customerPhone).replace(/\D/g, "");

      // Normaliza o número para o padrão internacional brasileiro.
      if (customerPhoneDigits.startsWith("00")) {
        customerPhoneDigits = customerPhoneDigits.slice(2);
      }

      if (customerPhoneDigits.startsWith("55")) {
        // Já contém o código do Brasil.
      } else {
        customerPhoneDigits = `55${customerPhoneDigits}`;
      }

      if (registeredCustomer && customerPhoneDigits.length >= 12) {
        const nomeCliente =
          registeredCustomer.name || registeredCustomer.nome || "Cliente";

        const cashbackGanhoFormatado = cashbackEarnedVal.toLocaleString(
          "pt-BR",
          {
            style: "currency",
            currency: "BRL",
          },
        );

        const vencimentoFormatado = new Date(
          Date.now() + Number(cashbackValidityDays || 30) * 86400000,
        ).toLocaleDateString("pt-BR");

        const mensagemBase =
          typeof saleWhatsappMessage === "string"
            ? saleWhatsappMessage
            : cashbackMessage;

        const mensagemPronta = mensagemBase
          .replace(/{nome}/g, nomeCliente)
          .replace(/{saldo}/g, cashbackGanhoFormatado)
          .replace(/{cashback}/g, cashbackGanhoFormatado)
          .replace(/{vencimento}/g, vencimentoFormatado)
          .replace(
            /{total}/g,
            total.toLocaleString("pt-BR", {
              style: "currency",
              currency: "BRL",
            }),
          );

        try {
          const respostaWhatsApp = await fetch(
            `${API_URL}/api/whatsapp/send-single`,
            {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${token}`,
                "x-user-id": String(
                  user.id || localStorage.getItem("userId") || "user_1",
                ),
              },
              body: JSON.stringify({
                phone: customerPhoneDigits,
                text: mensagemPronta,
              }),
            },
          );

          const respostaTexto = await respostaWhatsApp.text();

          let resultadoWhatsApp = {};

          try {
            resultadoWhatsApp = respostaTexto ? JSON.parse(respostaTexto) : {};
          } catch {
            resultadoWhatsApp = {
              mensagem: respostaTexto,
            };
          }

          if (!respostaWhatsApp.ok) {
            console.error("Erro retornado pelo backend:", {
              status: respostaWhatsApp.status,
              resposta: resultadoWhatsApp,
            });

            throw new Error(
              `HTTP ${respostaWhatsApp.status}: ${
                resultadoWhatsApp.error ||
                resultadoWhatsApp.message ||
                resultadoWhatsApp.mensagem ||
                "Falha ao enviar WhatsApp"
              }`,
            );
          }

          console.log("Resposta do envio WhatsApp:", resultadoWhatsApp);
        } catch (whatsappError) {
          // A venda já foi salva; não tente gravá-la novamente.
          console.error(
            "Falha ao enviar WhatsApp da venda:",
            whatsappError?.message || whatsappError,
          );

          alert(
            "A venda foi salva, mas o WhatsApp não pôde ser enviado. " +
              "Confira o console e os logs do servidor.",
          );
        }
      } else if (selectedCustomer && !registeredCustomer) {
        console.info(
          "WhatsApp não enviado: o cliente selecionado não foi localizado no cadastro.",
        );
      } else if (registeredCustomer) {
        console.warn(
          "WhatsApp não enviado: confira o telefone cadastrado do cliente.",
        );
      } else {
        // Venda geral: não envia mensagem sem um cliente selecionado.
        console.info("Venda geral: nenhuma mensagem de WhatsApp será enviada.");
      }

      alert(
        "Venda finalizada com sucesso! O cashback foi creditado a partir de hoje e o estoque atualizado.",
      );
    } catch (error) {
      console.error("❌ Erro ao finalizar venda:", error);

      alert(
        error?.message ||
          "Erro ao conectar com o servidor para salvar a venda. Verifique se a API está rodando.",
      );
    }
  };

  const updateCashbackPercent = async (value) => {
    const normalized = Math.min(100, Math.max(0, Number(value) || 0));
    setCashbackPercent(normalized);
    await saveUserSettings({ cashbackPercentage: normalized });
  };

  return (
    <div style={{ padding: device === "desktop" ? 20 : 10 }}>
      <style>{`
        /*
         * Impressão do comprovante:
         * força página A4 em retrato e limita a largura à área imprimível.
         * As regras ficam restritas à impressão para não alterar a tela do PDV.
         */
        @media print {
          @page {
            size: A4 portrait;
            margin: 10mm;
          }

          html,
          body {
            width: 100% !important;
            min-width: 0 !important;
            margin: 0 !important;
            padding: 0 !important;
            background: #fff !important;
          }

          body * {
            visibility: hidden !important;
          }

          #printable-receipt,
          #printable-receipt * {
            visibility: visible !important;
          }

          #printable-receipt {
            display: block !important;
            position: fixed !important;
            inset: 0 auto auto 0 !important;
            width: 190mm !important;
            max-width: 100% !important;
            min-width: 0 !important;
            min-height: 0 !important;
            height: auto !important;
            margin: 0 !important;
            box-sizing: border-box !important;
            overflow: visible !important;
            font-family: monospace !important;
            padding: 4px !important;
            color: #000 !important;
            background: #fff !important;
            font-size: 10px !important;
            line-height: 1.2 !important;
            page-break-inside: avoid !important;
          }

          #printable-receipt * {
            box-sizing: border-box !important;
            max-width: 100% !important;
            overflow-wrap: anywhere !important;
          }
        }
      `}</style>

      {/* Modal de seleção de Variações (Sabor/Cor/etc) */}
      {activeProductForVariation && (
        <div
          style={{
            position: "fixed",
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            background: "rgba(0,0,0,0.6)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 1000,
            padding: 16,
          }}
        >
          <div
            style={{
              background: card,
              border: `1px solid ${border}`,
              borderRadius: 14,
              padding: 24,
              width: "100%",
              maxWidth: 400,
              boxShadow: "0 10px 25px rgba(0,0,0,0.3)",
            }}
          >
            <h3 style={{ color: text, margin: "0 0 8px 0", fontSize: 18 }}>
              Escolha a Variação
            </h3>
            <p style={{ color: subtext, fontSize: 13, marginBottom: 16 }}>
              Produto: <strong>{activeProductForVariation.name}</strong>
            </p>

            <div style={{ marginBottom: 20 }}>
              <label style={lbl(subtext)}>
                Selecione a opção desejada (ex: Chocolate, Morango):
              </label>
              <select
                value={selectedVariationOption}
                onChange={(e) => setSelectedVariationOption(e.target.value)}
                style={{
                  ...inputStyle(border, text),
                  backgroundColor: card,
                  color: text,
                  width: "100%",
                  marginTop: 6,
                }}
              >
                {(
                  activeProductForVariation.variations ||
                  activeProductForVariation.options ||
                  activeProductForVariation.variationList ||
                  []
                ).map((opt, idx) => {
                  const optName = (
                    typeof opt === "string" ? opt : opt.name || String(opt)
                  ).trim();
                  return (
                    <option
                      key={idx}
                      value={optName}
                      style={{ backgroundColor: card, color: text }}
                    >
                      {optName}
                    </option>
                  );
                })}
              </select>
            </div>

            <div style={{ display: "flex", gap: 10 }}>
              <button
                onClick={() => setActiveProductForVariation(null)}
                style={{
                  flex: 1,
                  background: "transparent",
                  color: text,
                  border: `1px solid ${border}`,
                  padding: 10,
                  borderRadius: 8,
                  cursor: "pointer",
                  fontWeight: "bold",
                }}
              >
                Cancelar
              </button>
              <button
                onClick={() =>
                  addToCartWithVariation(
                    activeProductForVariation,
                    selectedVariationOption,
                  )
                }
                style={{
                  flex: 1,
                  background: accent,
                  color: "#fff",
                  border: "none",
                  padding: 10,
                  borderRadius: 8,
                  cursor: "pointer",
                  fontWeight: "bold",
                }}
              >
                Adicionar ao Carrinho
              </button>
            </div>
          </div>
        </div>
      )}

      <div id="printable-receipt" style={{ display: "none" }}>
        <div
          style={{
            textAlign: "center",
            fontWeight: "bold",
            fontSize: 12,
            marginBottom: 6,
          }}
        >
          BYSE PRO — COMPROVANTE
        </div>
        <div style={{ borderBottom: "1px dashed #000", margin: "4px 0" }}></div>
        <div>
          <strong>Data:</strong>{" "}
          {lastCompletedSale
            ? new Date(lastCompletedSale.date).toLocaleString("pt-BR")
            : ""}
        </div>
        <div>
          <strong>Cliente:</strong>{" "}
          {lastCompletedSale ? lastCompletedSale.customer_name : ""}
        </div>
        <div>
          <strong>Vendedor:</strong>{" "}
          {lastCompletedSale ? lastCompletedSale.seller : ""}
        </div>
        <div>
          <strong>Pagamento:</strong>{" "}
          {lastCompletedSale ? lastCompletedSale.payment_method : ""}
        </div>
        <div>
          <strong>Canal:</strong>{" "}
          {lastCompletedSale ? lastCompletedSale.sales_channel : ""}
        </div>
        <div style={{ borderBottom: "1px dashed #000", margin: "4px 0" }}></div>
        <div style={{ fontWeight: "bold" }}>ITENS DA COMPRA:</div>
        {lastCompletedSale &&
          lastCompletedSale.items &&
          lastCompletedSale.items.map((i, index) => (
            <div
              key={index}
              style={{
                display: "flex",
                justifyContent: "space-between",
                margin: "2px 0",
              }}
            >
              <span>
                {i.qty}x {i.name}{" "}
                {i.variationName ? `(${i.variationName})` : ""}
              </span>
              <span>
                {(Number(i.price) * i.qty).toLocaleString("pt-BR", {
                  style: "currency",
                  currency: "BRL",
                })}
              </span>
            </div>
          ))}
        <div style={{ borderBottom: "1px dashed #000", margin: "4px 0" }}></div>
        <div style={{ display: "flex", justifyContent: "space-between" }}>
          <span>Subtotal:</span>
          <span>
            {lastCompletedSale
              ? lastCompletedSale.subtotal.toLocaleString("pt-BR", {
                  style: "currency",
                  currency: "BRL",
                })
              : ""}
          </span>
        </div>
        <div style={{ display: "flex", justifyContent: "space-between" }}>
          <span>Desconto:</span>
          <span>
            {lastCompletedSale
              ? lastCompletedSale.discount.toLocaleString("pt-BR", {
                  style: "currency",
                  currency: "BRL",
                })
              : ""}
          </span>
        </div>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            fontWeight: "bold",
            fontSize: 11,
            marginTop: 3,
          }}
        >
          <span>TOTAL:</span>
          <span>
            {lastCompletedSale
              ? lastCompletedSale.total.toLocaleString("pt-BR", {
                  style: "currency",
                  currency: "BRL",
                })
              : ""}
          </span>
        </div>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            marginTop: 2,
          }}
        >
          <span>Cashback Gerado:</span>
          <span>
            {lastCompletedSale
              ? lastCompletedSale.earned_cashback.toLocaleString("pt-BR", {
                  style: "currency",
                  currency: "BRL",
                })
              : ""}
          </span>
        </div>
        <div style={{ borderBottom: "1px dashed #000", margin: "6px 0" }}></div>
        <div style={{ textAlign: "center", fontStyle: "italic", fontSize: 9 }}>
          Obrigado pela preferência! Volte sempre.
        </div>
      </div>

      {step === "gate" && (
        <div>
          <SectionTitle
            title="PDV — Ponto de Venda & Cashback"
            sub="Encontre um cliente, cadastre um novo ou comece uma venda rápida. As configurações ficam abaixo."
          />

          {/* Área principal do PDV: prioriza busca e início da venda na primeira tela. */}
          <section
            className="byse-pdv-gate"
            aria-label="Iniciar atendimento"
            style={{
              minHeight: "min(680px, calc(100vh - 190px))",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              padding: "22px 0 34px",
              boxSizing: "border-box",
            }}
          >
            <div
              style={{
                width: "100%",
                maxWidth: 1040,
                margin: "0 auto",
                background: card,
                border: `1px solid ${border}`,
                borderRadius: 20,
                padding: "clamp(20px, 4vw, 42px)",
                boxSizing: "border-box",
                boxShadow: "0 16px 40px rgba(0,0,0,0.10)",
              }}
            >
              <div style={{ textAlign: "center", marginBottom: 28 }}>
                <div
                  style={{
                    width: 54,
                    height: 54,
                    borderRadius: 16,
                    margin: "0 auto 14px",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    color: "#fff",
                    background: accent,
                  }}
                >
                  <Search size={26} />
                </div>
                <h2
                  style={{
                    color: text,
                    fontSize: "clamp(22px, 3vw, 32px)",
                    lineHeight: 1.2,
                    margin: "0 0 9px",
                    fontWeight: 750,
                  }}
                >
                  Quem vamos atender hoje?
                </h2>
                <p
                  style={{
                    color: subtext,
                    fontSize: 14,
                    lineHeight: 1.6,
                    margin: 0,
                  }}
                >
                  Pesquise pelo nome ou telefone para localizar um cliente e
                  iniciar o pedido.
                </p>
              </div>

              <label
                style={{ ...lbl(subtext), display: "block", marginBottom: 9 }}
              >
                BUSCAR CLIENTE
              </label>
              <div
                style={{
                  display: "flex",
                  gap: 10,
                  alignItems: "stretch",
                  position: "relative",
                }}
              >
                <div style={{ position: "relative", flex: 1, minWidth: 0 }}>
                  <Search
                    size={20}
                    color={subtext}
                    style={{
                      position: "absolute",
                      left: 16,
                      top: "50%",
                      transform: "translateY(-50%)",
                      pointerEvents: "none",
                    }}
                  />
                  <input
                    value={phoneQuery}
                    onChange={(e) => handleCustomerInputChange(e.target.value)}
                    onKeyDown={handleKeyDownSearch}
                    placeholder="Digite o nome ou telefone do cliente..."
                    aria-label="Buscar cliente por nome ou telefone"
                    style={{
                      ...inputStyle(border, text),
                      width: "100%",
                      minHeight: 58,
                      boxSizing: "border-box",
                      paddingLeft: 48,
                      paddingRight: 14,
                      fontSize: 16,
                      borderRadius: 12,
                    }}
                  />
                </div>
                <button
                  onClick={search}
                  style={{
                    minWidth: 118,
                    minHeight: 58,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 8,
                    background: accent,
                    color: "#fff",
                    border: "none",
                    borderRadius: 12,
                    padding: "0 20px",
                    cursor: "pointer",
                    fontWeight: 700,
                    fontSize: 15,
                  }}
                >
                  <Search size={18} /> Buscar
                </button>
              </div>

              {/* Ações de clientes ficam integradas ao mesmo painel de busca. */}
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))",
                  gap: 10,
                  marginTop: 14,
                }}
              >
                <button
                  onClick={() => {
                    setPhoneQuery("");
                    setFoundCustomer(null);
                    setCustomerSuggestions(customers);
                  }}
                  style={{
                    minHeight: 48,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 9,
                    background: "transparent",
                    color: text,
                    border: `1px solid ${border}`,
                    borderRadius: 10,
                    padding: "10px 14px",
                    cursor: "pointer",
                    fontWeight: 650,
                  }}
                >
                  <UserPlus size={18} /> Ver clientes cadastrados
                </button>
                <button
                  onClick={() => setStep("register")}
                  style={{
                    minHeight: 48,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 9,
                    background: "transparent",
                    color: accent,
                    border: `1px solid ${accent}`,
                    borderRadius: 10,
                    padding: "10px 14px",
                    cursor: "pointer",
                    fontWeight: 700,
                  }}
                >
                  <UserPlus size={18} /> Cadastrar cliente
                </button>
                <button
                  onClick={startOrderWithoutCustomer}
                  style={{
                    minHeight: 48,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 9,
                    background: `${accent}12`,
                    color: accent,
                    border: `1px solid ${accent}55`,
                    borderRadius: 10,
                    padding: "10px 14px",
                    cursor: "pointer",
                    fontWeight: 750,
                  }}
                >
                  <ShoppingCart size={18} /> Venda rápida sem cadastro
                </button>
              </div>

              {customerSuggestions.length > 0 && (
                <div
                  style={{
                    marginTop: 16,
                    background: card,
                    border: `1px solid ${border}`,
                    borderRadius: 12,
                    maxHeight: 240,
                    overflowY: "auto",
                    boxShadow: "0 8px 22px rgba(0,0,0,0.10)",
                  }}
                >
                  <div
                    style={{
                      padding: "11px 14px",
                      fontSize: 12,
                      color: subtext,
                      borderBottom: `1px solid ${border}`,
                    }}
                  >
                    {phoneQuery.trim()
                      ? `Clientes encontrados (${customerSuggestions.length}) — selecione para iniciar o pedido`
                      : `Clientes cadastrados (${customerSuggestions.length}) — selecione para iniciar o pedido`}
                  </div>
                  {customerSuggestions.map((cust) => (
                    <button
                      type="button"
                      key={cust.id}
                      onClick={() => startOrderWithFoundCustomer(cust)}
                      style={{
                        width: "100%",
                        boxSizing: "border-box",
                        padding: "13px 15px",
                        cursor: "pointer",
                        border: "none",
                        borderBottom: `1px solid ${border}55`,
                        background: "transparent",
                        display: "flex",
                        gap: 12,
                        justifyContent: "space-between",
                        alignItems: "center",
                        textAlign: "left",
                      }}
                      onMouseEnter={(e) => {
                        e.currentTarget.style.background = `${accent}12`;
                      }}
                      onMouseLeave={(e) => {
                        e.currentTarget.style.background = "transparent";
                      }}
                    >
                      <span>
                        <span
                          style={{
                            display: "block",
                            fontWeight: 700,
                            color: text,
                            fontSize: 14,
                          }}
                        >
                          {cust.name}
                        </span>
                        <span
                          style={{
                            display: "block",
                            color: subtext,
                            fontSize: 12,
                            marginTop: 3,
                          }}
                        >
                          {cust.phone || "Sem telefone cadastrado"}
                        </span>
                      </span>
                      <span
                        style={{
                          color: accent,
                          fontWeight: 700,
                          fontSize: 13,
                          whiteSpace: "nowrap",
                        }}
                      >
                        {Number(cust.cashback || 0).toLocaleString("pt-BR", {
                          style: "currency",
                          currency: "BRL",
                        })}
                      </span>
                    </button>
                  ))}
                </div>
              )}

              {!foundCustomer &&
                customerSuggestions.length === 0 &&
                phoneQuery.trim().length >= 2 && (
                  <p
                    style={{ color: subtext, margin: "14px 0 0", fontSize: 13 }}
                  >
                    Nenhum cliente encontrado. Confira o nome ou telefone, ou
                    use “Cadastrar cliente”.
                  </p>
                )}

              {foundCustomer && customerSuggestions.length <= 1 && (
                <div
                  style={{
                    marginTop: 14,
                    padding: 14,
                    background: `${accent}12`,
                    border: `1px solid ${accent}35`,
                    borderRadius: 12,
                  }}
                >
                  <p style={{ color: text, margin: "0 0 10px", fontSize: 14 }}>
                    Cliente selecionado: <strong>{foundCustomer.name}</strong> ·{" "}
                    {foundCustomer.phone || "Sem telefone"} · Saldo de cashback:{" "}
                    <strong>
                      {Number(foundCustomer.cashback || 0).toLocaleString(
                        "pt-BR",
                        {
                          style: "currency",
                          currency: "BRL",
                        },
                      )}
                    </strong>
                  </p>
                  <button
                    onClick={() => startOrderWithFoundCustomer(foundCustomer)}
                    style={{
                      width: "100%",
                      minHeight: 46,
                      cursor: "pointer",
                      background: accent,
                      color: "#fff",
                      border: "none",
                      borderRadius: 9,
                      fontWeight: 750,
                    }}
                  >
                    Iniciar pedido com este cliente
                  </button>
                </div>
              )}
            </div>
          </section>

          {/* Configurações secundárias ficam abaixo da área principal e exigem rolagem. */}
          {!isEmployee && (
          <section
            aria-label="Configurações de mensagens e cashback"
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))",
              gap: 14,
              margin: "10px 0 24px",
              alignItems: "start",
            }}
          >
            <div
              style={{
                background: card,
                border: `1px solid ${border}`,
                borderRadius: 14,
                padding: 18,
                minWidth: 0,
              }}
            >
              <h3 style={{ color: "red", margin: "0 0 12px", fontSize: 15 }}>
                Mensagem de WhatsApp após a venda
              </h3>
              <textarea
                value={saleWhatsappMessage}
                onChange={(e) =>
                  handleSaleWhatsappMessageChange(e.target.value)
                }
                onBlur={handleSaleWhatsappMessageBlur}
                rows={4}
                placeholder="Digite a mensagem que será enviada ao cliente após finalizar a venda..."
                style={{
                  ...inputStyle(border, text),
                  width: "100%",
                  minHeight: 100,
                  resize: "vertical",
                  boxSizing: "border-box",
                }}
              />
              <div
                style={{
                  color: subtext,
                  fontSize: 11,
                  marginTop: 7,
                  lineHeight: 1.5,
                }}
              >
                Variáveis: <strong>{"{nome}"}</strong>,{" "}
                <strong>{"{cashback}"}</strong>, <strong>{"{saldo}"}</strong>,{" "}
                <strong>{"{vencimento}"}</strong> e <strong>{"{total}"}</strong>
                . Salva ao sair do campo.
              </div>
            </div>

            <div
              style={{
                background: card,
                border: `1px solid ${border}`,
                borderRadius: 14,
                padding: 18,
                minWidth: 0,
              }}
            >
              <h3 style={{ color: "red", margin: "0 0 12px", fontSize: 15 }}>
                Número de Whatsapp
              </h3>
              <input
                type="tel"
                value={saleWhatsappPhone}
                onChange={(e) => handleSaleWhatsappPhoneChange(e.target.value)}
                onBlur={handleSaleWhatsappPhoneBlur}
                placeholder="Ex.: (83) 99999-9999 ou +55 83 99999-9999"
                autoComplete="tel"
                style={{
                  ...inputStyle(border, text),
                  width: "100%",
                  boxSizing: "border-box",
                }}
              />
              <div
                style={{
                  color: subtext,
                  fontSize: 11,
                  lineHeight: 1.5,
                  marginTop: 7,
                }}
              >
                Número associado a este login. Informe o WhatsApp que enviará as
                notificações para whatsapp dos clientes.
              </div>
              {whatsappPhoneSaveStatus && (
                <div
                  role="status"
                  style={{
                    color: whatsappPhoneSaveStatus.startsWith("Número salvo")
                      ? "#16a34a"
                      : "#dc2626",
                    fontSize: 11,
                    marginTop: 7,
                  }}
                >
                  {whatsappPhoneSaveStatus}
                </div>
              )}
              {savingWhatsappPhone && (
                <div style={{ color: subtext, fontSize: 11, marginTop: 7 }}>
                  Salvando número...
                </div>
              )}
            </div>

            <div
              style={{
                background: card,
                border: `1px solid ${border}`,
                borderRadius: 14,
                padding: 18,
                minWidth: 0,
              }}
            >
              <h3 style={{ color: "red", margin: "0 0 8px", fontSize: 15 }}>
                🔔 Lembretes de cashback
              </h3>
              <p
                style={{
                  color: subtext,
                  fontSize: 13,
                  lineHeight: 1.55,
                  margin: "0 0 14px",
                }}
              >
                Configure se os lembretes automáticos de cashback devem ficar
                ativos para esta loja.
              </p>
              <button
                type="button"
                onClick={() => {
                  const newState = !activeReminderButton;
                  setActiveReminderButton(newState);
                  saveUserSettings({ activeReminderButton: newState });
                }}
                style={{
                  width: "100%",
                  minHeight: 48,
                  background: activeReminderButton
                    ? `${accent}18`
                    : "transparent",
                  color: text,
                  border: `1px solid ${activeReminderButton ? accent : border}`,
                  borderRadius: 10,
                  padding: "10px 12px",
                  cursor: "pointer",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 10,
                  fontWeight: 700,
                }}
              >
                <span>
                  {activeReminderButton
                    ? "Lembretes ativos"
                    : "Lembretes desativados"}
                </span>
                <span
                  style={{ color: activeReminderButton ? accent : subtext }}
                >
                  {activeReminderButton ? "Ligado ✓" : "Desligado"}
                </span>
              </button>
              <div
                style={{
                  fontSize: 11,
                  color: subtext,
                  marginTop: 9,
                  lineHeight: 1.5,
                }}
              >
                A automação também depende das integrações e dos serviços
                configurados no sistema.
              </div>
            </div>
          </section>
          )}
        </div>
      )}

      {step === "register" && (
        <div>
          <button
            onClick={backToGate}
            style={{
              background: "transparent",
              border: "none",
              cursor: "pointer",
              marginBottom: 10,
              display: "flex",
              alignItems: "center",
              gap: 5,
              color: text,
            }}
          >
            <X size={16} /> Voltar
          </button>
          <CustomerRegistration
            card={card}
            border={border}
            text={text}
            subtext={subtext}
            accent={accent}
            onSave={saveNewCustomer}
          />
        </div>
      )}

      {step === "order" && (
        <div
          className="byse-pdv-order"
          style={{
            display: "grid",
            gridTemplateColumns: device === "desktop" ? "2fr 1fr" : "minmax(0, 1fr)",
            gap: 20,
          }}
        >
          <div>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 10,
                marginBottom: 15,
              }}
            >
              <button
                onClick={backToGate}
                style={{
                  background: "transparent",
                  border: `1px solid ${border}`,
                  borderRadius: 8,
                  padding: 8,
                  cursor: "pointer",
                  color: text,
                  display: "flex",
                  alignItems: "center",
                  gap: 5,
                }}
              >
                <ArrowLeft size={16} /> Trocar cliente
              </button>
              <div
                style={{
                  background: card,
                  border: `1px solid ${border}`,
                  padding: "8px 12px",
                  borderRadius: 8,
                  fontSize: 14,
                  color: text,
                }}
              >
                Cliente:{" "}
                <strong>
                  {selectedCustomer
                    ? `${selectedCustomer.name} (Cashback Atual: ${Number(selectedCustomer.cashback || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })})`
                    : "Sem cliente (Venda Geral)"}
                </strong>
              </div>
            </div>

            <div style={{ marginBottom: 15 }}>
              <div
                style={{
                  position: "relative",
                  display: "flex",
                  alignItems: "center",
                }}
              >
                <Search
                  size={18}
                  color={subtext}
                  style={{ position: "absolute", left: 12 }}
                />
                <input
                  value={productQuery}
                  onChange={(e) => setProductQuery(e.target.value)}
                  placeholder="Pesquisar produto por nome ou código de barras..."
                  style={{
                    ...inputStyle(border, text),
                    paddingLeft: 38,
                    width: "100%",
                  }}
                />
                {productQuery && (
                  <button
                    onClick={() => setProductQuery("")}
                    style={{
                      position: "absolute",
                      right: 10,
                      background: "transparent",
                      border: "none",
                      cursor: "pointer",
                      color: subtext,
                    }}
                  >
                    <X size={16} />
                  </button>
                )}
              </div>
            </div>

            <div
              style={{
                display: "flex",
                gap: 8,
                overflowX: "auto",
                paddingBottom: 10,
                marginBottom: 15,
              }}
            >
              {categories.map((cat) => (
                <button
                  key={cat}
                  onClick={() => setSelectedCategory(cat)}
                  style={{
                    background: selectedCategory === cat ? accent : card,
                    color: selectedCategory === cat ? "#fff" : text,
                    border: `1px solid ${border}`,
                    borderRadius: 20,
                    padding: "6px 14px",
                    whiteSpace: "nowrap",
                    cursor: "pointer",
                    fontSize: 13,
                  }}
                >
                  {cat}
                </button>
              ))}
            </div>

            <div className="byse-pdv-products"
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fill, minmax(200px, 1fr))",
                gap: 12,
              }}
            >
              {filteredProducts.length === 0 ? (
                <p
                  style={{
                    color: subtext,
                    fontSize: 14,
                    gridColumn: "1 / -1",
                  }}
                >
                  Nenhum produto cadastrado ou encontrado.
                </p>
              ) : (
                filteredProducts.map((prod) => (
                  <div
                    key={prod.id}
                    onClick={() => handleProductClick(prod)}
                    style={{
                      background: card,
                      border: `1px solid ${border}`,
                      borderRadius: 10,
                      padding: 15,
                      cursor: "pointer",
                    }}
                  >
                    <p
                      style={{
                        fontWeight: "bold",
                        color: text,
                        fontSize: 14,
                        marginBottom: 4,
                      }}
                    >
                      {prod.name}
                    </p>
                    <p
                      style={{
                        color: subtext,
                        fontSize: 11,
                        marginBottom: 8,
                      }}
                    >
                      {prod.barcode ? `Cód: ${prod.barcode}` : prod.category}
                    </p>
                    <p
                      style={{
                        color: accent,
                        fontWeight: "600",
                      }}
                    >
                      {Number(prod.price || 0).toLocaleString("pt-BR", {
                        style: "currency",
                        currency: "BRL",
                      })}
                    </p>
                  </div>
                ))
              )}
            </div>
          </div>

          <div
            style={{
              background: card,
              border: `1px solid ${border}`,
              borderRadius: 14,
              padding: 16,
              height: "fit-content",
              display: "flex",
              flexDirection: "column",
              gap: 12,
            }}
          >
            <h3
              style={{
                color: text,
                margin: 0,
                fontSize: 16,
                borderBottom: `1px solid ${border}`,
                paddingBottom: 8,
              }}
            >
              Carrinho de Compras
            </h3>

            {cart.length === 0 ? (
              <p style={{ color: subtext, fontSize: 13, margin: "4px 0" }}>
                Nenhum item adicionado.
              </p>
            ) : (
              <div
                style={{
                  maxHeight: 140,
                  overflowY: "auto",
                  display: "flex",
                  flexDirection: "column",
                  gap: 6,
                  paddingRight: 4,
                }}
              >
                {cart.map((item, idx) => (
                  <div
                    key={idx}
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      fontSize: 13,
                      color: text,
                    }}
                  >
                    <span>
                      {item.qty}x {item.name}{" "}
                      {item.variationName ? (
                        <strong style={{ color: accent }}>
                          ({item.variationName})
                        </strong>
                      ) : (
                        ""
                      )}
                    </span>
                    <span style={{ fontWeight: 500 }}>
                      {((Number(item.price) || 0) * item.qty).toLocaleString(
                        "pt-BR",
                        {
                          style: "currency",
                          currency: "BRL",
                        },
                      )}
                    </span>
                  </div>
                ))}
              </div>
            )}

            <div
              style={{
                background: `${border}15`,
                borderRadius: 10,
                padding: 10,
                display: "flex",
                flexDirection: "column",
                gap: 8,
                border: `1px solid ${border}`,
              }}
            >
              <div>
                <label style={lbl(subtext)}>Vendedor</label>
                <select
                  value={seller}
                  onChange={(e) => setSeller(e.target.value)}
                  style={{
                    ...inputStyle(border, text),
                    backgroundColor: card,
                    color: text,
                    width: "100%",
                    marginTop: 2,
                  }}
                >
                  {!isEmployee && (
                    <option value="" style={{ backgroundColor: card, color: text }}>
                      Loja (sem vendedor)
                    </option>
                  )}
                  {sellers.map((s) => (
                    <option
                      key={s.id || s.name}
                      value={s.name}
                      style={{ backgroundColor: card, color: text }}
                    >
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label style={lbl(subtext)}>Local de Estoque (Baixa)</label>
                <select
                  value={selectedStockLoc}
                  onChange={(e) => setSelectedStockLoc(e.target.value)}
                  style={{
                    ...inputStyle(border, text),
                    backgroundColor: card,
                    color: text,
                    width: "100%",
                    marginTop: 2,
                  }}
                >
                  {availableStockLocations.map((loc) => (
                    <option
                      key={loc.id}
                      value={loc.id}
                      style={{ backgroundColor: card, color: text }}
                    >
                      {loc.name}
                    </option>
                  ))}
                </select>
              </div>

              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "1fr 1fr",
                  gap: 8,
                }}
              >
                <div>
                  <label style={lbl(subtext)}>Pagamento</label>
                  <select
                    value={paymentMethod}
                    onChange={(e) => setPaymentMethod(e.target.value)}
                    style={{
                      ...inputStyle(border, text),
                      backgroundColor: card,
                      color: text,
                      width: "100%",
                      marginTop: 2,
                    }}
                  >
                    <option
                      value="Pix"
                      style={{ backgroundColor: card, color: text }}
                    >
                      Pix
                    </option>
                    <option
                      value="Crédito"
                      style={{ backgroundColor: card, color: text }}
                    >
                      Crédito
                    </option>
                    <option
                      value="Crédito parcelado"
                      style={{ backgroundColor: card, color: text }}
                    >
                      Crédito parcelado
                    </option>
                    <option
                      value="Débito"
                      style={{ backgroundColor: card, color: text }}
                    >
                      Débito
                    </option>
                    <option
                      value="Dinheiro"
                      style={{ backgroundColor: card, color: text }}
                    >
                      Dinheiro
                    </option>
                    <option
                      value="Fiado"
                      style={{ backgroundColor: card, color: text }}
                    >
                      Fiado
                    </option>
                  </select>
                </div>

                <div>
                  <label style={lbl(subtext)}>Desconto (R$)</label>
                  <input
                    type="number"
                    value={discount}
                    onChange={(e) => setDiscount(e.target.value)}
                    style={{
                      ...inputStyle(border, text),
                      backgroundColor: card,
                      color: text,
                      width: "100%",
                      marginTop: 2,
                    }}
                  />
                </div>
              </div>

              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "1fr 1fr",
                  gap: 8,
                }}
              >
                <div>
                  <label style={lbl(subtext)}>Canal</label>
                  <select
                    value={salesChannel}
                    onChange={(e) => setSalesChannel(e.target.value)}
                    style={{
                      ...inputStyle(border, text),
                      backgroundColor: card,
                      color: text,
                      width: "100%",
                      marginTop: 2,
                    }}
                  >
                    <option
                      value="Loja física"
                      style={{ backgroundColor: card, color: text }}
                    >
                      Loja física
                    </option>
                    <option
                      value="Instagram"
                      style={{ backgroundColor: card, color: text }}
                    >
                      Instagram
                    </option>
                    <option
                      value="WhatsApp"
                      style={{ backgroundColor: card, color: text }}
                    >
                      WhatsApp
                    </option>
                    <option
                      value="Degustação"
                      style={{ backgroundColor: card, color: text }}
                    >
                      Degustação
                    </option>
                  </select>
                </div>

                <div>
                  <label style={lbl(subtext)}>Entrega</label>
                  <select
                    value={deliveryType}
                    onChange={(e) => setDeliveryType(e.target.value)}
                    style={{
                      ...inputStyle(border, text),
                      backgroundColor: card,
                      color: text,
                      width: "100%",
                      marginTop: 2,
                    }}
                  >
                    <option
                      value="Retirada"
                      style={{ backgroundColor: card, color: text }}
                    >
                      Retirada
                    </option>
                    <option
                      value="Delivery"
                      style={{ backgroundColor: card, color: text }}
                    >
                      Delivery
                    </option>
                  </select>
                </div>
              </div>

              <div>
                <label style={lbl(subtext)}>Gênero do Cliente</label>
                <select
                  value={gender}
                  onChange={(e) => setGender(e.target.value)}
                  style={{
                    ...inputStyle(border, text),
                    backgroundColor: card,
                    color: text,
                    width: "100%",
                    marginTop: 2,
                  }}
                >
                  <option
                    value="Prefiro não informar"
                    style={{ backgroundColor: card, color: text }}
                  >
                    Prefiro não informar
                  </option>
                  <option
                    value="Masculino"
                    style={{ backgroundColor: card, color: text }}
                  >
                    Masculino
                  </option>
                  <option
                    value="Feminino"
                    style={{ backgroundColor: card, color: text }}
                  >
                    Feminino
                  </option>
                </select>
              </div>
            </div>

            <div
              style={{
                display: "flex",
                flexDirection: "column",
                gap: 6,
                borderTop: `1px solid ${border}`,
                paddingTop: 10,
              }}
            >
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  fontSize: 13,
                  color: text,
                }}
              >
                <span>Subtotal:</span>
                <span>
                  {subtotal.toLocaleString("pt-BR", {
                    style: "currency",
                    currency: "BRL",
                  })}
                </span>
              </div>
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  fontSize: 13,
                  color: text,
                }}
              >
                <span>Desconto:</span>
                <span>
                  {Number(discount || 0).toLocaleString("pt-BR", {
                    style: "currency",
                    currency: "BRL",
                  })}
                </span>
              </div>
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  fontSize: 13,
                  color: accent,
                }}
              >
                <span>Cashback da Compra ({cashbackPercent}%):</span>
                <span>
                  {earnedCashbackCalc.toLocaleString("pt-BR", {
                    style: "currency",
                    currency: "BRL",
                  })}
                </span>
              </div>
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  fontSize: 16,
                  fontWeight: "bold",
                  color: accent,
                  borderTop: `1px dashed ${border}`,
                  paddingTop: 6,
                  marginTop: 2,
                }}
              >
                <span>Total:</span>
                <span>
                  {total.toLocaleString("pt-BR", {
                    style: "currency",
                    currency: "BRL",
                  })}
                </span>
              </div>
            </div>

            <button
              onClick={finalizeSale}
              style={{
                background: accent,
                color: "#fff",
                border: "none",
                borderRadius: 8,
                padding: 12,
                fontWeight: "bold",
                cursor: "pointer",
                textAlign: "center",
                marginTop: 6,
                width: "100%",
              }}
            >
              Finalizar Venda & Gerar Cashback Imediato
            </button>

            <button
              type="button"
              onClick={handleCancelPurchase}
              style={{
                background: "transparent",
                color: "#ef4444",
                border: "1px solid #ef4444",
                borderRadius: 8,
                padding: 12,
                fontWeight: "bold",
                cursor: "pointer",
                textAlign: "center",
                marginTop: 4,
                width: "100%",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                gap: 8,
                transition: "all 0.2s ease",
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.background = "#ef444415";
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.background = "transparent";
              }}
            >
              <X size={17} />
              Cancelar Compra
            </button>

            {lastCompletedSale && (
              <div
                style={{
                  display: "flex",
                  gap: 8,
                  marginTop: 6,
                }}
              >
                <button
                  onClick={() => handlePrintReceipt(lastCompletedSale)}
                  style={{
                    flex: 1,
                    background: "transparent",
                    color: text,
                    border: `1px solid ${border}`,
                    borderRadius: 8,
                    padding: 8,
                    cursor: "pointer",
                    fontSize: 12,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 5,
                  }}
                >
                  Imprimir Comprovante
                </button>
                <button
                  onClick={() => handleDownloadPDF(lastCompletedSale)}
                  style={{
                    flex: 1,
                    background: "transparent",
                    color: text,
                    border: `1px solid ${border}`,
                    borderRadius: 8,
                    padding: 8,
                    cursor: "pointer",
                    fontSize: 12,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 5,
                  }}
                >
                  Baixar / Imprimir PDF
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
