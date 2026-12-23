// @ts-nocheck
import express from "express";
import cors from "cors";
import cron from "node-cron";
import crypto from "crypto";
import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import QRCode from "qrcode";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import "dotenv/config";
import { pool, initDb } from "./db.js";
import makeWASocket, {
  DisconnectReason,
  useMultiFileAuthState,
} from "@whiskeysockets/baileys";
import registerSuzyRoutes from "./routes/suzy.routes.js";
import registerTeamRoutes, {
  findEmployee,
  findEmployeeByName,
  toEmployee,
} from "./routes/team.routes.js";
import registerAnalyticsRoutes from "./routes/analytics.routes.js";
import registerBrandRoutes from "./routes/brand.routes.js";
import registerOrderRoutes from "./routes/orders.routes.js";
import { employeeCanAccess } from "./auth/permissions.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const app = express();
const PORT = Number(process.env.PORT || 3333);
const JWT_SECRET = process.env.JWT_SECRET;
const FRONTEND_URL =
  process.env.FRONTEND_URL || "https://byse-pro-finale-kappa.vercel.app";

if (!JWT_SECRET || JWT_SECRET.length < 32) {
  throw new Error("JWT_SECRET deve existir e ter pelo menos 32 caracteres.");
}

const allowedOrigins = [
  "https://byse-pro-finale-kappa.vercel.app",
  "http://localhost:5173",
  "http://localhost:3333",
  ...(process.env.FRONTEND_URL
    ? [process.env.FRONTEND_URL.replace(/\/$/, "")]
    : []),
];

const corsOptions = {
  origin: (origin, callback) => {
    // Permite chamadas sem Origin, como ferramentas de servidor.
    if (!origin || allowedOrigins.includes(origin)) {
      return callback(null, true);
    }

    console.warn(`[CORS] Origem não autorizada: ${origin}`);
    return callback(new Error("Origem não autorizada pelo CORS"));
  },
  credentials: true,
  methods: ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowedHeaders: [
    "Content-Type",
    "Authorization",
    "X-Requested-With",
    "x-user-id",
  ],
  optionsSuccessStatus: 204,
  maxAge: 86400,
};

// O CORS precisa vir antes dos parsers e de todas as rotas.
app.use(cors(corsOptions));

app.use(express.json({ limit: "10mb" }));
app.use(express.urlencoded({ extended: true, limit: "10mb" }));

const sessions = new Map();
const authRoot = path.resolve(__dirname, "../whatsapp-sessions");
fs.mkdirSync(authRoot, { recursive: true });

const json = (value, fallback) => {
  if (value == null) return fallback;
  if (typeof value === "object") return value;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
};

const calculateDaysCounter = (createdAt, vencimentoDia01) => {
  if (!createdAt) return 0;
  const start = new Date(createdAt);
  const end = new Date(vencimentoDia01);
  if (isNaN(start.getTime()) || isNaN(end.getTime())) return 0;
  const diffTime = end.getTime() - start.getTime();
  return Math.max(0, Math.floor(diffTime / (1000 * 60 * 60 * 24)));
};

const normalizeCustomer = (c) => {
  const createdAtDate = c.created_at ? new Date(c.created_at) : new Date();
  const year = createdAtDate.getFullYear();
  const month = String(createdAtDate.getMonth() + 1).padStart(2, "0");
  const fixedVencimento = `${year}-${month}-01`;
  const diasContador = calculateDaysCounter(c.created_at, fixedVencimento);

  return {
  id: c.id,
  name: c.name,
  phone: c.phone,
  cpf: c.cpf || "",
  birthDate: c.data_aniversario || "",
  data_aniversario: c.data_aniversario || null,

  cashback: Number(c.cashback || 0),

  cashbackExpirationDate:
    c.cashback_expiration_date || c.cashback_expiry || null,

  cashback_expiration_date:
    c.cashback_expiration_date || c.cashback_expiry || null,

  cashbackLost: Number(c.cashback_lost || 0),

  status: c.status || "Ativo",
  whatsappOptIn: Boolean(c.whatsapp_opt_in),
  remindersEnabled: c.reminders_enabled !== 0,

  statusMensalidade:
    c.status_mensalidade || "Pendente (Não Pago)",

  status_mensalidade:
    c.status_mensalidade || "Pendente (Não Pago)",

  dataVencimento: fixedVencimento,
  data_vencimento: fixedVencimento,

  diasContadorVencimento: diasContador,

  valorMensalidade: Number(c.valor_mensalidade || 0),
  valor_mensalidade: Number(c.valor_mensalidade || 0),

  preTreinoTipo: c.pre_treino_tipo || "avulso",
  preTreinoInicio: c.pre_treino_inicio || "",
  preTreinoFim: c.pre_treino_fim || "",
  preTreinoValorAvulso: Number(c.pre_treino_valor_avulso || 0),
};
};

const normalizeProduct = (p) => {
  const controlStockVal =
    p.control_stock !== undefined
      ? p.control_stock
      : p.controlStock !== undefined
        ? p.controlStock
        : true;
  const vipPriceVal = p.vip_price !== undefined ? p.vip_price : p.vipPrice;
  const vipPrice3xVal =
    p.vip_price_3x !== undefined ? p.vip_price_3x : p.vipPrice3x;
  const imageUrlVal = p.image_url || p.imageUrl || null;

  return {
    ...p,
    cost: Number(p.cost || 0),
    price: Number(p.price || 0),
    imposto: Number(p.imposto || 0),
    frete: Number(p.frete || 0),
    controlStock: controlStockVal,
    control_stock: controlStockVal,
    vipPrice: vipPriceVal == null ? null : Number(vipPriceVal),
    vip_price: vipPriceVal == null ? null : Number(vipPriceVal),
    vipPrice3x: vipPrice3xVal == null ? null : Number(vipPrice3xVal),
    vip_price_3x: vipPrice3xVal == null ? null : Number(vipPrice3xVal),
    imageUrl: imageUrlVal,
    image_url: imageUrlVal,
    stocks: json(p.stocks, {}),
    variations: json(p.variations, []),
  };
};

// "sub" é sempre o id da loja; "emp" identifica o funcionário dentro dela.
const signToken = (user) =>
  jwt.sign(
    { sub: user.id, email: user.email, ...(user.employeeId ? { emp: user.employeeId } : {}) },
    JWT_SECRET,
    {
    expiresIn: "7d",
    issuer: "byse-pro",
  });

async function authMiddleware(req, res, next) {
  const raw = req.headers.authorization || "";
  const token = raw.startsWith("Bearer ") ? raw.slice(7) : "";

  if (!token)
    return res.status(401).json({ error: "Usuário não autenticado." });

  try {
    const payload = jwt.verify(token, JWT_SECRET, { issuer: "byse-pro" });
    req.user = {
      id: String(payload.sub),
      email: payload.email,
      role: payload.emp ? "employee" : "owner",
    };

    if (payload.emp) req.user.employeeId = String(payload.emp);
  } catch {
    return res.status(401).json({
      error: "Sessão expirada ou token inválido.",
    });
  }

  if (req.user.role !== "employee") return next();

  try {
    // Consultado a cada requisição: desativar o funcionário corta o acesso na hora.
    const employee = await findEmployee(pool, req.user.id, req.user.employeeId);

    if (!employee?.active) {
      return res.status(401).json({ error: "Acesso desativado. Fale com o responsável pela loja." });
    }
    if (!employeeCanAccess(req.method, req.path)) {
      return res.status(403).json({ error: "Seu perfil não tem acesso a esta área." });
    }

    req.user.employee = employee;
    return next();
  } catch (error) {
    console.error("[AUTH]", error);
    return res.status(500).json({ error: "Erro ao validar o acesso." });
  }
}

async function userExists(userId) {
  const r = await pool.query("SELECT id FROM users WHERE id = $1", [userId]);
  return r.rows.length > 0;
}

app.get("/api/health", async (_req, res) => {
  try {
    await pool.query("SELECT 1");
    res.json({ ok: true, service: "byse-pro-api" });
  } catch {
    res.status(503).json({ ok: false });
  }
});

// ==========================================
// AUTENTICAÇÃO
// ==========================================

app.post("/api/register", async (req, res) => {
  try {
    const name = String(req.body.name || "").trim();
    const email = String(req.body.email || "")
      .trim()
      .toLowerCase();
    const password = String(req.body.password || "");

    const setupKey = String(process.env.ADMIN_SETUP_KEY || "");
    const sentKey = String(req.body.setupKey || "");
    const sha = (value) => crypto.createHash("sha256").update(value).digest();

    if (!setupKey)
      return res.status(503).json({
        error: "Defina a variável ADMIN_SETUP_KEY no servidor para criar contas de administrador.",
      });

    if (!crypto.timingSafeEqual(sha(setupKey), sha(sentKey)))
      return res.status(403).json({ error: "Chave de administrador incorreta." });

    if (!name || !email.includes("@") || password.length < 6)
      return res.status(400).json({
        error:
          "Informe nome, e-mail válido e senha com pelo menos 6 caracteres.",
      });

    const exists = await pool.query("SELECT id FROM users WHERE email = $1", [
      email,
    ]);

    if (exists.rows.length)
      return res.status(409).json({
        error: "Este e-mail já está cadastrado.",
      });

    const id = crypto.randomUUID();
    const hash = await bcrypt.hash(password, 12);

    await pool.query(
      "INSERT INTO users (id,name,email,password) VALUES ($1,$2,$3,$4)",
      [id, name, email, hash],
    );

    const user = { id, name, email };

    res.status(201).json({
      token: signToken(user),
      user,
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({
      error: "Erro ao criar usuário.",
    });
  }
});

app.post("/api/login", async (req, res) => {
  try {
    const email = String(req.body.email || "")
      .trim()
      .toLowerCase();
    const password = String(req.body.password || "");

    if (!email || !password)
      return res.status(400).json({
        error: "E-mail e senha são obrigatórios.",
      });

    const r = await pool.query(
      "SELECT id,name,email,password FROM users WHERE email = $1",
      [email],
    );

    if (!r.rows.length) {
      const found = await pool.query(
        `SELECT e.*, COALESCE(s.commission_pct,0) AS commission_pct
         FROM employees e
         LEFT JOIN sellers s ON s.id=e.seller_id AND s.user_id=e.owner_id
         WHERE e.email=$1 AND e.active`,
        [email],
      );
      const row = found.rows[0];

      if (!row || !(await bcrypt.compare(password, row.password)))
        return res.status(401).json({ error: "E-mail ou senha inválidos." });

      const employee = toEmployee(row);
      const sessionUser = {
        id: row.owner_id,
        employeeId: employee.id,
        role: "employee",
        name: employee.fullName,
        email: employee.email,
        mustChangePassword: employee.mustChangePassword,
      };

      return res.json({ token: signToken(sessionUser), user: sessionUser });
    }

    const valid = await bcrypt.compare(password, r.rows[0].password);

    if (!valid)
      return res.status(401).json({
        error: "E-mail ou senha inválidos.",
      });

    const user = {
      id: r.rows[0].id,
      name: r.rows[0].name,
      email: r.rows[0].email,
    };

    res.json({
      token: signToken(user),
      user,
    });
  } catch (e) {
    console.error("[LOGIN]", e);
    res.status(500).json({
      error: "Erro interno no servidor.",
    });
  }
});

app.get("/api/me", authMiddleware, async (req, res) => {
  if (req.user.role === "employee") {
    const e = req.user.employee;
    return res.json({ id: req.user.id, employeeId: e.id, role: "employee", name: e.fullName, email: e.email });
  }

  const r = await pool.query("SELECT id,name,email FROM users WHERE id = $1", [
    req.user.id,
  ]);

  if (!r.rows.length)
    return res.status(401).json({
      error: "Usuário não encontrado.",
    });

  res.json(r.rows[0]);
});

app.get("/api/app-state/:key", authMiddleware, async (req, res) => {
  const r = await pool.query(
    "SELECT state FROM user_app_states WHERE user_id=$1 AND state_key=$2",
    [req.user.id, req.params.key],
  );

  res.json(r.rows[0] ? json(r.rows[0].state, {}) : {});
});

app.put("/api/app-state/:key", authMiddleware, async (req, res) => {
  await pool.query(
    `INSERT INTO user_app_states(user_id,state_key,state,updated_at)
     VALUES($1,$2,$3,NOW())
     ON CONFLICT(user_id,state_key)
     DO UPDATE SET state=EXCLUDED.state,updated_at=NOW()`,
    [req.user.id, req.params.key, JSON.stringify(req.body ?? {})],
  );

  res.json({ success: true });
});

// ==========================================
// CATÁLOGO PÚBLICO
// ==========================================


app.get("/api/public/catalogo/:userId", async (req, res) => {
  try {
    const userId = String(req.params.userId || "").trim();

    if (!userId) {
      return res.status(400).json({
        error: "Identificador da loja inválido."
      });
    }

    // Cache curto, separado entre cliente comum e VIP.
    res.set(
      "Cache-Control",
      "private, max-age=10, stale-while-revalidate=20"
    );
    res.vary("Authorization");

    if (!JWT_SECRET) {
      return res.status(500).json({
        error: "Configuração de segurança indisponível."
      });
    }

    // Consultas independentes executadas simultaneamente.
    const [
      userResult,
      productsResult,
      stateResult,
      salesResult
    ] = await Promise.all([
      pool.query(
        `SELECT id, name, vip_catalog_password_hash
         FROM users
         WHERE id = $1`,
        [userId]
      ),

      pool.query(
        `SELECT *
         FROM products
         WHERE user_id = $1
         ORDER BY name`,
        [userId]
      ),

      pool.query(
        `SELECT state
         FROM user_app_states
         WHERE user_id = $1
         AND state_key = $2`,
        [userId, "catalogo"]
      ),

      pool.query(
        `SELECT items
         FROM sales
         WHERE user_id = $1`,
        [userId]
      )
    ]);

    const user = userResult.rows[0];

    if (!user) {
      return res.status(404).json({
        error: "Loja não encontrada."
      });
    }

    // Verificação do token VIP.
    let isVip = false;

    const authHeader = req.headers.authorization || "";

    const token = authHeader.startsWith("Bearer ")
      ? authHeader.slice(7).trim()
      : "";

    if (token) {
      try {
        const payload = jwt.verify(token, JWT_SECRET, {
          issuer: "byse-pro-catalog",
          algorithms: ["HS256"]
        });

        isVip =
          String(payload?.sub) === userId &&
          payload?.scope === "catalog-vip";
      } catch {
        isVip = false;
      }
    }

    const cfg = json(stateResult.rows[0]?.state, {});

    // Conversão segura de valores booleanos.
    const asBoolean = (value, fallback = false) => {
      if (
        value === undefined ||
        value === null ||
        value === ""
      ) {
        return fallback;
      }

      if (typeof value === "boolean") return value;
      if (typeof value === "number") return value === 1;

      return [
        "true",
        "1",
        "yes",
        "sim",
        "on"
      ].includes(String(value).trim().toLowerCase());
    };

    // Cálculo dos produtos mais vendidos.
    const soldQuantities = {};

    for (const sale of salesResult.rows || []) {
      const items = json(sale.items, []);

      if (!Array.isArray(items)) continue;

      for (const item of items) {
        const id =
          item.productId ??
          item.product_id ??
          item.product?.id ??
          item.id ??
          item.productName ??
          item.name;

        if (id == null) continue;

        const quantity = Number(
          item.qty ?? item.quantity ?? 1
        );

        if (
          !Number.isFinite(quantity) ||
          quantity <= 0
        ) {
          continue;
        }

        const key = String(id);

        soldQuantities[key] =
          (soldQuantities[key] || 0) + quantity;
      }
    }

    const bestSellingProductIds = Object.entries(
      soldQuantities
    )
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([id]) => id);

    // Banner promocional.
    const catalogBannerEnabled = asBoolean(
      cfg.catalogBannerEnabled ??
      cfg.catalog_banner_enabled,
      false
    );

    const catalogBannerTitle = String(
      cfg.catalogBannerTitle ??
      cfg.catalog_banner_title ??
      ""
    ).trim();

    const catalogBannerMessage = String(
      cfg.catalogBannerMessage ??
      cfg.catalog_banner_message ??
      ""
    ).trim();

    // Imagem personalizada do banner da marca.
    const catalogBrandBannerImage = String(
      cfg.catalogBrandBannerImage ??
      cfg.catalog_brand_banner_image ??
      ""
    ).trim();

    // Imagens das categorias.
    const rawCategoryImages =
      cfg.categoryImages ??
      cfg.category_images ??
      {};

    const categoryImages =
      rawCategoryImages &&
      typeof rawCategoryImages === "object" &&
      !Array.isArray(rawCategoryImages)
        ? rawCategoryImages
        : {};

    // Ofertas semanais.
    const weeklyOfferProductIds = Array.isArray(
      cfg.weeklyOfferProductIds
    )
      ? cfg.weeklyOfferProductIds.map(String)
      : Array.isArray(cfg.weekly_offer_product_ids)
        ? cfg.weekly_offer_product_ids.map(String)
        : [];

    // Novidades.
    const weeklyNewProductIds = Array.isArray(
      cfg.weeklyNewProductIds
    )
      ? cfg.weeklyNewProductIds.map(String)
      : Array.isArray(cfg.weekly_new_product_ids)
        ? cfg.weekly_new_product_ids.map(String)
        : [];

    // Visibilidade do catálogo.
    const catalogVisible = asBoolean(
      cfg.catalogVisible ??
      cfg.catalog_visible,
      true
    );

    // =====================================================
    // IDENTIDADE PERSONALIZADA DA MARCA
    // =====================================================

    const publicBrandName = String(
      cfg.publicBrandName ??
      cfg.public_brand_name ??
      "M-BYSE"
    ).trim() || "M-BYSE";

    // =====================================================
    // INFORMAÇÕES DA LOJA
    // =====================================================

    const address = String(
      cfg.address ??
      cfg.storeAddress ??
      cfg.store_address ??
      ""
    ).trim();

    const storeSlogan = String(
      cfg.storeSlogan ??
      cfg.store_slogan ??
      ""
    ).trim();

    const storeDescription =
      cfg.storeDescription ??
      cfg.store_description ??
      cfg.description ??
      "";

    // =====================================================
    // MÉTODOS DE PAGAMENTO
    // =====================================================

    const rawPaymentMethods =
      cfg.paymentMethods ??
      cfg.payment_methods ??
      [];

    const paymentMethods = Array.isArray(rawPaymentMethods)
      ? rawPaymentMethods
      : [];

    // =====================================================
    // MODALIDADE DE ATENDIMENTO
    // =====================================================

    const rawDeliveryMode = String(
      cfg.deliveryMode ??
      cfg.delivery_mode ??
      "delivery"
    ).trim().toLowerCase();

    const deliveryMode =
      rawDeliveryMode === "pickup"
        ? "pickup"
        : "delivery";

    // =====================================================
    // ABRANGÊNCIA DA ENTREGA
    // =====================================================

    const rawDeliveryCoverage = String(
      cfg.deliveryCoverage ??
      cfg.delivery_coverage ??
      "local"
    ).trim().toLowerCase();

    const deliveryCoverage =
      rawDeliveryCoverage === "brazil"
        ? "brazil"
        : "local";

    // =====================================================
    // INFORMAÇÕES COMPLEMENTARES
    // =====================================================

    const whatsapp = String(
      cfg.whatsapp ?? ""
    ).trim();

    const instagram = String(
      cfg.instagram ?? ""
    ).trim();

    const bannerUrl = String(
      cfg.bannerUrl ??
      cfg.banner_url ??
      ""
    ).trim();

    const businessHours =
      cfg.businessHours ??
      cfg.business_hours ??
      "";

    const paymentInfo =
      cfg.paymentInfo ??
      cfg.payment_info ??
      "";

    const deliveryInfo =
      cfg.deliveryInfo ??
      cfg.delivery_info ??
      "";

    const pickupInfo =
      cfg.pickupInfo ??
      cfg.pickup_info ??
      "";

    const termsAndConditions =
      cfg.termsAndConditions ??
      cfg.terms_and_conditions ??
      "";

    const privacyPolicy =
      cfg.privacyPolicy ??
      cfg.privacy_policy ??
      "";

    // =====================================================
    // NORMALIZAÇÃO DOS PRODUTOS
    // =====================================================

    const products = (productsResult.rows || []).map(
      (product) => {
        const normalized = normalizeProduct(product);
        const result = { ...normalized };

        // Dados internos da loja: nunca são enviados ao visitante.
        delete result.cost;
        delete result.imposto;
        delete result.frete;
        delete result.user_id;

        // Preços VIP somente para clientes autenticados.
        if (!isVip) {
          delete result.vipPrice;
          delete result.vip_price;
          delete result.vipPrice3x;
          delete result.vip_price_3x;
        }

        // Oculta somente os valores.
        // Não remove produtos, imagens ou informações.
        if (!catalogVisible && !isVip) {
          delete result.price;
          delete result.salePrice;
          delete result.sale_price;
          delete result.originalPrice;
          delete result.original_price;
          delete result.costPrice;
          delete result.cost_price;
        }

        return result;
      }
    );

    // =====================================================
    // RESPOSTA DO CATÁLOGO PÚBLICO
    // =====================================================

    return res.json({
      // Identificação da loja.
      storeName: user.name || "Loja",

      // NOVO: nome personalizado da marca.
      publicBrandName,
      public_brand_name: publicBrandName,

      // Contato e localização.
      whatsapp,
      address,
      instagram,

      // Banner principal.
      bannerUrl,

      // Descrição e slogan.
      storeDescription,
      storeSlogan,
      store_slogan: storeSlogan,

      // Horários.
      businessHours,

      // Métodos de pagamento.
      paymentMethods,
      payment_methods: paymentMethods,

      paymentInfo,

      // Informações de entrega e retirada.
      deliveryInfo,
      pickupInfo,

      // NOVO: modalidade de atendimento.
      deliveryMode,
      delivery_mode: deliveryMode,

      // NOVO: abrangência da entrega.
      deliveryCoverage,
      delivery_coverage: deliveryCoverage,

      // Políticas.
      termsAndConditions,
      privacyPolicy,

      // Banner promocional.
      catalogBannerEnabled,
      catalogBannerTitle,
      catalogBannerMessage,

      catalog_banner_enabled: catalogBannerEnabled,
      catalog_banner_title: catalogBannerTitle,
      catalog_banner_message: catalogBannerMessage,

      // Imagem personalizada do banner da marca.
      catalogBrandBannerImage,
      catalog_brand_banner_image: catalogBrandBannerImage,

      // Imagens e visibilidade das categorias.
      categoryImages,
      catalogVisible,

      // Produtos mais vendidos.
      bestSellingProductIds,

      // Ofertas semanais.
      weeklyOfferProductIds: isVip
        ? []
        : weeklyOfferProductIds,

      // Novidades.
      weeklyNewProductIds,

      // Detalhes das ofertas.
      weeklyOfferDetails: isVip
        ? {}
        : cfg.weeklyOfferDetails &&
          typeof cfg.weeklyOfferDetails === "object"
          ? cfg.weeklyOfferDetails
          : {},

      // Situação VIP.
      isVip,

      vipEnabled: Boolean(
        user.vip_catalog_password_hash
      ),

      // Produtos da loja.
      products
    });

  } catch (error) {
    console.error("[PUBLIC CATALOG ERROR]", error);

    return res.status(500).json({
      error: "Erro ao carregar catálogo público."
    });
  }
});



app.post("/api/public/catalogo/:userId/vip/verify", async (req, res) => {
  try {
    const userId = String(
      req.params.userId || ""
    ).trim();

    const password = String(
      req.body?.password ?? ""
    );

    if (!userId || !password) {
      return res.status(400).json({
        success: false,
        error: "Informe a senha VIP.",
      });
    }

    if (!JWT_SECRET) {
      console.error(
        "[VIP VERIFY] JWT_SECRET não configurado."
      );

      return res.status(500).json({
        success: false,
        error: "Configuração de segurança indisponível.",
      });
    }

    // =====================================================
    // BUSCAR SENHA VIP DA LOJA
    // =====================================================

    const result = await pool.query(
      `SELECT vip_catalog_password_hash
       FROM users
       WHERE id = $1`,
      [userId]
    );

    if (
      !result.rows.length ||
      !result.rows[0].vip_catalog_password_hash
    ) {
      return res.status(404).json({
        success: false,
        error: "Acesso VIP não configurado.",
      });
    }

    // =====================================================
    // COMPARAR SENHA
    // =====================================================

    const passwordHash =
      result.rows[0].vip_catalog_password_hash;

    const passwordIsValid = await bcrypt.compare(
      password,
      passwordHash
    );

    if (!passwordIsValid) {
      console.log(
        "[VIP VERIFY] Senha inválida para loja:",
        userId
      );

      return res.status(401).json({
        success: false,
        error: "Senha VIP inválida.",
      });
    }

    // =====================================================
    // GERAR TOKEN VIP
    // =====================================================

    const accessToken = jwt.sign(
      {
        sub: userId,
        scope: "catalog-vip",
      },
      JWT_SECRET,
      {
        expiresIn: "12h",
        issuer: "byse-pro-catalog",
        algorithm: "HS256",
      }
    );

    console.log(
      "[VIP VERIFY] Acesso liberado para loja:",
      userId
    );

    return res.json({
      success: true,
      accessToken,
      expiresIn: 43200,
    });

  } catch (err) {
    console.error("[VIP VERIFY ERROR]", err);

    return res.status(500).json({
      success: false,
      error: "Erro ao verificar a senha VIP.",
    });
  }
});


app.get("/api/catalogo/config", authMiddleware, async (req, res) => {
  try {
    res.set("Cache-Control", "no-store");

    const [userResult, stateResult] = await Promise.all([
      pool.query(
        "SELECT vip_catalog_password_hash FROM users WHERE id = $1",
        [req.user.id]
      ),

      pool.query(
        `SELECT state
         FROM user_app_states
         WHERE user_id = $1
         AND state_key = $2`,
        [req.user.id, "catalogo"]
      )
    ]);

    const cfg = json(stateResult.rows[0]?.state, {});

    return res.json({
      ...cfg,

      vipConfigured: Boolean(
        userResult.rows[0]?.vip_catalog_password_hash
      ),

      publicUrl:
        `${FRONTEND_URL.replace(/\/$/, "")}/publicCatalog/${req.user.id}`
    });

  } catch (error) {
    console.error("[CATALOGO CONFIG GET ERROR]", error);

    return res.status(500).json({
      error: "Erro ao carregar configurações do catálogo."
    });
  }
});


app.put("/api/catalogo/config", authMiddleware, async (req, res) => {
  const {
    vipPassword,
    publicUrl,
    vipConfigured,
    ...receivedCfg
  } = req.body || {};

  try {
    const cfg = {
      ...receivedCfg,

      weeklyOfferProductIds: Array.isArray(
        receivedCfg.weeklyOfferProductIds
      )
        ? receivedCfg.weeklyOfferProductIds.map(String).slice(0, 8)
        : [],

      weeklyNewProductIds: Array.isArray(
        receivedCfg.weeklyNewProductIds
      )
        ? receivedCfg.weeklyNewProductIds.map(String).slice(0, 8)
        : [],

      weeklyOfferDetails:
        receivedCfg.weeklyOfferDetails &&
        typeof receivedCfg.weeklyOfferDetails === "object" &&
        !Array.isArray(receivedCfg.weeklyOfferDetails)
          ? Object.fromEntries(
              Object.entries(receivedCfg.weeklyOfferDetails)
                .slice(0, 100)
                .map(([productId, detail]) => {
                  const originalPrice = Number(
                    detail?.originalPrice ??
                    detail?.original_price ??
                    0
                  );

                  const offerPrice = Number(
                    detail?.offerPrice ??
                    detail?.offer_price ??
                    0
                  );

                  const valid =
                    Number.isFinite(originalPrice) &&
                    Number.isFinite(offerPrice) &&
                    originalPrice > 0 &&
                    offerPrice > 0 &&
                    offerPrice < originalPrice;

                  return [
                    String(productId),

                    valid
                      ? {
                          originalPrice: Number(originalPrice.toFixed(2)),
                          offerPrice: Number(offerPrice.toFixed(2)),

                          discountAmount: Number(
                            (originalPrice - offerPrice).toFixed(2)
                          ),

                          discountPercent: Number(
                            (
                              ((originalPrice - offerPrice) /
                                originalPrice) *
                              100
                            ).toFixed(2)
                          )
                        }
                      : {
                          originalPrice: Number.isFinite(originalPrice)
                            ? originalPrice
                            : 0,

                          offerPrice: 0,
                          discountAmount: 0,
                          discountPercent: 0
                        }
                  ];
                })
            )
          : {}
    };

    // Gera o hash antes da transação.
    let vipHash;

    if (vipPassword !== undefined) {
      vipHash = String(vipPassword).trim()
        ? await bcrypt.hash(String(vipPassword), 12)
        : null;
    }

    const client = await pool.connect();

    try {
      await client.query("BEGIN");

      await client.query(
        `INSERT INTO user_app_states(
          user_id,
          state_key,
          state,
          updated_at
        )
        VALUES($1, 'catalogo', $2, NOW())
        ON CONFLICT(user_id, state_key)
        DO UPDATE SET
          state = EXCLUDED.state,
          updated_at = NOW()`,
        [
          req.user.id,
          JSON.stringify(cfg)
        ]
      );

      if (vipPassword !== undefined) {
        await client.query(
          `UPDATE users
           SET vip_catalog_password_hash = $1
           WHERE id = $2`,
          [
            vipHash,
            req.user.id
          ]
        );
      }

      await client.query("COMMIT");

    } catch (transactionError) {
      await client.query("ROLLBACK");
      throw transactionError;

    } finally {
      client.release();
    }

    return res.json({
      success: true,

      ...cfg,

      publicUrl:
        `${FRONTEND_URL.replace(/\/$/, "")}/publicCatalog/${req.user.id}`,

      vipConfigured:
        vipPassword !== undefined
          ? Boolean(vipHash)
          : undefined,

      weeklyOfferProductIds: cfg.weeklyOfferProductIds,
      weeklyNewProductIds: cfg.weeklyNewProductIds,
      weeklyOfferDetails: cfg.weeklyOfferDetails
    });

  } catch (error) {
    console.error("[CATALOGO CONFIG PUT ERROR]", error);

    return res.status(500).json({
      error: "Erro ao salvar configurações do catálogo."
    });
  }
});


// ==========================================
// CLIENTES
// ==========================================

async function getCustomers(req, res) {
  try {
    const r = await pool.query(
      "SELECT * FROM customers WHERE user_id=$1 ORDER BY created_at DESC",
      [req.user.id],
    );

    res.json(r.rows.map(normalizeCustomer));
  } catch (e) {
    console.error(e);
    res.status(500).json({
      error: "Erro ao buscar clientes.",
    });
  }
}

async function saveCustomer(req, res) {
  try {
    const c = req.body || {};
    const id = c.id || `cli_${crypto.randomUUID()}`;

    const name = String(c.name || c.nome || "").trim();

    const phone = String(c.phone || c.telefone || "").trim();

    if (!name || !phone)
      return res.status(400).json({
        error: "Nome e telefone são obrigatórios.",
      });

    if (req.user.role === "employee") {
      const existing = await pool.query("SELECT * FROM customers WHERE id=$1 AND user_id=$2", [id, req.user.id]);
      if (existing.rows.length) return res.json(normalizeCustomer(existing.rows[0]));
      for (const key of ["cashback", "cashbackLost", "cashback_lost", "cashbackExpirationDate",
        "cashback_expiration_date", "cashback_expiry", "valorMensalidade", "valor_mensalidade"]) {
        delete c[key];
      }
    }

    const cashbackExp =
      c.cashbackExpirationDate ||
      c.cashback_expiration_date ||
      c.cashback_expiry ||
      null;

    const currentDate = new Date();
    const year = currentDate.getFullYear();
    const month = String(currentDate.getMonth() + 1).padStart(2, "0");

    const fixedVencimento = `${year}-${month}-01`;

    await pool.query(
      `INSERT INTO customers(
        id,user_id,name,phone,cpf,data_aniversario,
        cashback,cashback_expiration_date,cashback_expiry,
        cashback_lost,status,whatsapp_opt_in,
        reminders_enabled,status_mensalidade,
        data_vencimento,valor_mensalidade,
        pre_treino_tipo,pre_treino_inicio,
        pre_treino_fim,pre_treino_valor_avulso
      )
      VALUES(
        $1,$2,$3,$4,$5,$6,$7,$8,$8,$9,
        $10,$11,$12,$13,$14,$15,$16,$17,$18,$19
      )
      ON CONFLICT(id,user_id)
      DO UPDATE SET
        name=$3,
        phone=$4,
        cpf=$5,
        data_aniversario=$6,
        cashback=$7,
        cashback_expiration_date=$8,
        cashback_expiry=$8,
        cashback_lost=$9,
        status=$10,
        whatsapp_opt_in=$11,
        reminders_enabled=$12,
        status_mensalidade=$13,
        data_vencimento=$14,
        valor_mensalidade=$15,
        pre_treino_tipo=$16,
        pre_treino_inicio=$17,
        pre_treino_fim=$18,
        pre_treino_valor_avulso=$19`,
      [
        id,
        req.user.id,
        name,
        phone,
        c.cpf || null,
        c.birthDate || c.data_aniversario || null,
        Number(c.cashback || 0),
        cashbackExp,
        Number(c.cashbackLost || c.cashback_lost || 0),
        c.status || "Ativo",
        c.whatsappOptIn ? 1 : Number(c.whatsapp_opt_in || 0),
        c.remindersEnabled === false ? 0 : 1,
        c.statusMensalidade || c.status_mensalidade || "Pendente (Não Pago)",
        fixedVencimento,
        Number(c.valorMensalidade ?? c.valor_mensalidade ?? 0),
        c.preTreinoTipo || c.pre_treino_tipo || "avulso",
        c.preTreinoInicio || c.pre_treino_inicio || null,
        c.preTreinoFim || c.pre_treino_fim || fixedVencimento,
        Number(c.preTreinoValorAvulso ?? c.pre_treino_valor_avulso ?? 0),
      ],
    );

    const r = await pool.query(
      "SELECT * FROM customers WHERE id=$1 AND user_id=$2",
      [id, req.user.id],
    );

    res.status(201).json(normalizeCustomer(r.rows[0]));
  } catch (e) {
    console.error("[CUSTOMER]", e);

    res.status(500).json({
      error: "Erro ao salvar cliente.",
    });
  }
}


app.get("/api/customers", authMiddleware, getCustomers);

app.get("/api/clientes", authMiddleware, getCustomers);

app.post("/api/customers", authMiddleware, saveCustomer);

app.post("/api/clientes", authMiddleware, saveCustomer);

app.delete("/api/customers/:id", authMiddleware, async (req, res) => {
  try {
    await pool.query(
      "DELETE FROM customers WHERE id=$1 AND user_id=$2",
      [req.params.id, req.user.id]
    );

    res.json({ success: true });
  } catch (error) {
    console.error("[CUSTOMER DELETE]", error);
    res.status(500).json({
      error: "Erro ao excluir cliente."
    });
  }
});

app.delete("/api/clientes/:id", authMiddleware, async (req, res) => {
  try {
    await pool.query(
      "DELETE FROM customers WHERE id=$1 AND user_id=$2",
      [req.params.id, req.user.id]
    );

    res.json({ success: true });
  } catch (error) {
    console.error("[CLIENTE DELETE]", error);
    res.status(500).json({
      error: "Erro ao excluir cliente."
    });
  }
});


// Cadastro público feito pelo checkout do catálogo.
// O userId vincula o cliente à loja dona da vitrine.

app.post("/api/public/catalogo/:userId/customers", async (req, res) => {
  try {
    const userId = String(req.params.userId || "").trim();
    const name = String(req.body?.name || req.body?.nome || "").trim();
    const phone = String(req.body?.phone || req.body?.telefone || "")
      .replace(/\D/g, "");

    if (!userId || !(await userExists(userId))) {
      return res.status(404).json({ error: "Loja não encontrada." });
    }

    if (!name) {
      return res.status(400).json({
        error: "Informe o nome do cliente."
      });
    }

    if (!/^55\d{10}$/.test(phone)) {
      return res.status(400).json({
        error: "WhatsApp inválido. Use 55 + DDD + 8 números."
      });
    }

    const birthDate =
      req.body?.birthDate ||
      req.body?.data_aniversario ||
      null;

    const existing = await pool.query(
      `SELECT *
       FROM customers
       WHERE user_id=$1 AND phone=$2
       ORDER BY created_at DESC
       LIMIT 1`,
      [userId, phone]
    );

    if (existing.rows.length) {
      const updated = await pool.query(
        `UPDATE customers
         SET name=$1,
             data_aniversario=COALESCE($4, data_aniversario)
         WHERE id=$2 AND user_id=$3
         RETURNING *`,
        [name, existing.rows[0].id, userId, birthDate]
      );

      return res.status(200).json(
        normalizeCustomer(updated.rows[0])
      );
    }

    const customerId = `cli_${crypto.randomUUID()}`;
    const now = new Date();

    const fixedVencimento =
      `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-01`;

    await pool.query(
      `INSERT INTO customers(
        id,user_id,name,phone,cpf,data_aniversario,
        cashback,cashback_expiration_date,cashback_expiry,
        cashback_lost,status,whatsapp_opt_in,
        reminders_enabled,status_mensalidade,
        data_vencimento,valor_mensalidade,
        pre_treino_tipo,pre_treino_inicio,
        pre_treino_fim,pre_treino_valor_avulso
      ) VALUES(
        $1,$2,$3,$4,NULL,$6,
        0,NULL,NULL,0,'Ativo',0,
        1,'Pendente (Não Pago)',
        $5,0,'avulso',NULL,$5,0
      )`,
      [
        customerId,
        userId,
        name,
        phone,
        fixedVencimento,
        birthDate
      ]
    );

    const saved = await pool.query(
      `SELECT *
       FROM customers
       WHERE id=$1 AND user_id=$2`,
      [customerId, userId]
    );

    return res.status(201).json(
      normalizeCustomer(saved.rows[0])
    );

  } catch (error) {
    console.error("[PUBLIC CATALOG CUSTOMER]", error);

    return res.status(500).json({
      error: "Não foi possível registrar o cliente."
    });
  }
});

// ==========================================
// PRODUTOS / ESTOQUE
// ==========================================

async function getProducts(req, res) {
  try {
    const r = await pool.query(
      "SELECT * FROM products WHERE user_id=$1 ORDER BY created_at DESC",
      [req.user.id],
    );

    const products = r.rows.map(normalizeProduct);

    if (req.user.role === "employee") {
      for (const product of products) {
        delete product.cost;
        delete product.imposto;
        delete product.frete;
      }
    }

    res.json(products);
  } catch (e) {
    console.error("[GET PRODUCTS]", e);

    res.status(500).json({
      error: "Erro ao buscar produtos.",
    });
  }
}

async function saveProduct(req, res) {
  try {
    const p = req.body || {};

    const name = String(p.name || p.nome || "").trim();
    const price = Number(p.price ?? p.preco ?? 0);

    const id =
      req.params.id ||
      p.id ||
      `prod_${crypto.randomUUID()}`;

    if (!name || !Number.isFinite(price) || price <= 0) {
      return res.status(400).json({
        error: "O nome do produto e um preço de venda válido são obrigatórios.",
      });
    }

    const controlStockVal =
      p.controlStock !== undefined
        ? p.controlStock
        : p.control_stock !== undefined
          ? p.control_stock
          : true;

    const vipPriceVal =
      p.vipPrice !== undefined
        ? p.vipPrice
        : p.vip_price !== undefined
          ? p.vip_price
          : null;

    const vipPrice3xVal =
      p.vipPrice3x !== undefined
        ? p.vipPrice3x
        : p.vip_price_3x !== undefined
          ? p.vip_price_3x
          : null;

    const imageUrlVal =
      p.imageUrl !== undefined
        ? p.imageUrl
        : p.image_url !== undefined
          ? p.image_url
          : null;

    const variationsArray = Array.isArray(p.variations)
      ? p.variations
      : [];

    await pool.query(
      `INSERT INTO products(
        id,user_id,name,category,barcode,code,
        cost,price,imposto,frete,vip_price,
        vip_price_3x,description,control_stock,
        image_url,stocks,variations
      )
      VALUES(
        $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,
        $11,$12,$13,$14,$15,$16,$17
      )
      ON CONFLICT(id,user_id)
      DO UPDATE SET
        name=$3,
        category=$4,
        barcode=$5,
        code=$6,
        cost=$7,
        price=$8,
        imposto=$9,
        frete=$10,
        vip_price=$11,
        vip_price_3x=$12,
        description=$13,
        control_stock=$14,
        image_url=$15,
        stocks=$16,
        variations=$17`,
      [
        id,
        req.user.id,
        name,
        p.category || "Sem categoria",
        p.barcode || null,
        p.code || null,
        Number(p.cost || 0),
        price,
        Number(p.imposto || 0),
        Number(p.frete || 0),
        vipPriceVal == null ? null : Number(vipPriceVal),
        vipPrice3xVal == null ? null : Number(vipPrice3xVal),
        p.description || null,
        Boolean(controlStockVal),
        imageUrlVal,
        JSON.stringify(p.stocks || {}),
        JSON.stringify(variationsArray),
      ]
    );

    const r = await pool.query(
      "SELECT * FROM products WHERE id=$1 AND user_id=$2",
      [id, req.user.id]
    );

    return res
      .status(req.params.id ? 200 : 201)
      .json(normalizeProduct(r.rows[0]));

  } catch (e) {
    console.error("[SAVE PRODUCT ERROR]", e);

    return res.status(500).json({
      error: "Erro ao salvar produto.",
      details: e.message,
    });
  }
}

app.get("/api/products", authMiddleware, getProducts);

app.get("/api/produtos", authMiddleware, getProducts);

app.post("/api/products", authMiddleware, saveProduct);

app.post("/api/produtos", authMiddleware, saveProduct);

app.put("/api/products/:id", authMiddleware, saveProduct);

app.put("/api/produtos/:id", authMiddleware, saveProduct);

app.delete("/api/products/:id", authMiddleware, async (req, res) => {
  await pool.query("DELETE FROM products WHERE id=$1 AND user_id=$2", [
    req.params.id,
    req.user.id,
  ]);

  res.json({ success: true });
});

app.delete("/api/produtos/:id", authMiddleware, async (req, res) => {
  await pool.query("DELETE FROM products WHERE id=$1 AND user_id=$2", [
    req.params.id,
    req.user.id,
  ]);

  res.json({ success: true });
});


app.get("/api/locais", authMiddleware, async (req, res) => {
  try {
    let result = await pool.query(
      `SELECT id, name
       FROM stock_locations
       WHERE user_id = $1
       ORDER BY name`,
      [req.user.id]
    );

    const hasPhysical = result.rows.some(
      (location) =>
        canonicalStockLocation(location.name) === "lojafisica"
    );

    const hasTasting = result.rows.some(
      (location) =>
        canonicalStockLocation(location.name) === "degustacao"
    );

    const defaultsToCreate = [];

    if (!hasPhysical) {
      defaultsToCreate.push({
        id: `loc_${req.user.id}_loja_fisica`,
        name: "Loja física",
      });
    }

    if (!hasTasting) {
      defaultsToCreate.push({
        id: `loc_${req.user.id}_degustacao`,
        name: "Degustação",
      });
    }

    for (const location of defaultsToCreate) {
      await pool.query(
        `INSERT INTO stock_locations(id, user_id, name)
         VALUES($1, $2, $3)
         ON CONFLICT DO NOTHING`,
        [location.id, req.user.id, location.name]
      );
    }

    result = await pool.query(
      `SELECT id, name
       FROM stock_locations
       WHERE user_id = $1
       ORDER BY name`,
      [req.user.id]
    );

    return res.json(result.rows);

  } catch (error) {
    console.error("[GET STOCK LOCATIONS]", error);

    return res.status(500).json({
      error: "Não foi possível carregar os locais de estoque.",
    });
  }
});


app.post("/api/locais", authMiddleware, async (req, res) => {
  try {
    const id = req.body?.id
      ? String(req.body.id)
      : null;

    const name = String(req.body?.name || "").trim();

    if (!name) {
      return res.status(400).json({
        error: "Nome obrigatório.",
      });
    }

    if (name.length > 255) {
      return res.status(400).json({
        error: "O nome do local deve ter até 255 caracteres.",
      });
    }

    if (id) {
      const updated = await pool.query(
        `UPDATE stock_locations
         SET name=$1
         WHERE id=$2 AND user_id=$3
         RETURNING id,name`,
        [name, id, req.user.id]
      );

      if (!updated.rowCount) {
        return res.status(404).json({
          error: "Local de estoque não encontrado nesta loja.",
        });
      }

    } else {
      await pool.query(
        `INSERT INTO stock_locations(id,user_id,name)
         VALUES($1,$2,$3)`,
        [
          `loc_${crypto.randomUUID()}`,
          req.user.id,
          name,
        ]
      );
    }

    const r = await pool.query(
      `SELECT id,name
       FROM stock_locations
       WHERE user_id=$1
       ORDER BY name`,
      [req.user.id]
    );

    return res.json(r.rows);

  } catch (error) {
    console.error("[STOCK LOCATIONS SAVE]", error);

    return res.status(500).json({
      error: "Não foi possível salvar o local de estoque.",
    });
  }
});

// ==========================================

function normalizeStockLocation(value) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]/g, "");
}

function canonicalStockLocation(value) {
  const normalized = normalizeStockLocation(value);

  if (normalized.includes("degustacao") || normalized === "degusta") {
    return "degustacao";
  }

  if (
    normalized === "loja" ||
    normalized.includes("lojafisica") ||
    normalized === "fisica"
  ) {
    return "lojafisica";
  }

  return normalized;
}

/**
 * Resolve a chave verdadeira usada em products.stocks.
 * Aceita IDs e nomes de locais enviados pelo PDV.
 * Não escolhe silenciosamente o primeiro local do estoque.
 */
function resolveStockLocation(item, stocks, variationStocks = {}) {
  const selectedValues = [
    item?.stockLocation,
    item?.stock_location,
    item?.local,
    item?.location,
  ].filter((value) => value != null && String(value).trim() !== "");

  const locationLists = [item?.stockLocations, item?.stock_locations].filter(
    Array.isArray,
  );

  const descriptors = locationLists.flat();

  // Se o PDV enviou um ID, também procura o nome correspondente.
  const expandedValues = [...selectedValues];

  for (const selected of selectedValues) {
    const selectedNormalized = normalizeStockLocation(selected);

    for (const descriptor of descriptors) {
      if (!descriptor || typeof descriptor !== "object") continue;

      const id = descriptor.id ?? descriptor.value;
      const name = descriptor.name ?? descriptor.label;

      if (id != null && normalizeStockLocation(id) === selectedNormalized) {
        if (name) expandedValues.push(name);
        if (id) expandedValues.push(id);
      }

      if (name != null && normalizeStockLocation(name) === selectedNormalized) {
        if (id) expandedValues.push(id);
        if (name) expandedValues.push(name);
      }
    }
  }

  const availableKeys = [
    ...new Set([
      ...Object.keys(stocks || {}),
      ...Object.keys(variationStocks || {}),
    ]),
  ];

  for (const candidate of expandedValues) {
    // Primeiro, procura correspondência exata com a chave do banco.
    const exactKey = availableKeys.find(
      (key) => String(key) === String(candidate),
    );

    if (exactKey) return exactKey;

    const candidateNormalized = normalizeStockLocation(candidate);
    const candidateCanonical = canonicalStockLocation(candidate);

    // Depois, compara nomes/IDs normalizados.
    const matchedKey = availableKeys.find((key) => {
      return (
        normalizeStockLocation(key) === candidateNormalized ||
        canonicalStockLocation(key) === candidateCanonical
      );
    });

    if (matchedKey) return matchedKey;
  }

  // Compatibilidade com IDs comuns, somente se essa chave existir.
  const aliases = {
    degustacao: ["degustacao", "degustação", "Degustação"],
    lojafisica: ["loja-física", "loja_física", "loja", "Loja Física"],
  };

  for (const candidate of expandedValues) {
    const canonical = canonicalStockLocation(candidate);
    const possibleAliases = aliases[canonical] || [];

    const match = availableKeys.find((key) =>
      possibleAliases.some(
        (alias) =>
          normalizeStockLocation(alias) === normalizeStockLocation(key),
      ),
    );

    if (match) return match;
  }

  return null;
}

// VENDAS
// ==========================================

app.get("/api/sales", authMiddleware, async (req, res) => {
  try {
    const employee = req.user.employee;
    const r = employee
      ? await pool.query(
          `SELECT * FROM sales
           WHERE user_id=$1 AND (employee_id=$2 OR (employee_id IS NULL AND seller=$3))
           ORDER BY date DESC`,
          [req.user.id, employee.id, employee.fullName],
        )
      : await pool.query(
          `SELECT * FROM sales WHERE user_id=$1 ORDER BY date DESC`,
          [req.user.id],
        );

    res.json(
      r.rows.map((s) => ({
        ...s,
        customerId: s.customer_id,
        customerName: s.customer_name,
        customerPhone: s.customer_phone,
        total: Number(s.total || 0),
        subtotal: Number(s.subtotal || 0),
        discount: Number(s.discount || 0),
        cashbackEarned: Number(
          s.cashback_earned || s.earned_cashback || 0
        ),
        items: employee
          ? json(s.items, []).map(({ cost, ...item }) => item)
          : json(s.items, []),
      }))
    );

  } catch (error) {
    console.error("[SALES GET]", error);

    res.status(500).json({
      error: "Não foi possível consultar as vendas."
    });
  }
});

app.post("/api/sales", authMiddleware, async (req, res) => {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const s = req.body || {};
    const id = s.id || `sale_${crypto.randomUUID()}`;

    // A validade oficial vem da configuração salva para este usuário/loja.
    // Não confiar no valor enviado pelo navegador: o servidor é a fonte da regra.
    const pdvConfigResult = await client.query(
      "SELECT pdv_config FROM user_pdv_configs WHERE user_id=$1",
      [req.user.id],
    );

    const pdvConfig = json(pdvConfigResult.rows[0]?.pdv_config, {});
    const configuredValidity = Number(
      pdvConfig.cashbackValidityDays ?? 30
    );

    const cashbackValidityDays =
      Number.isFinite(configuredValidity) && configuredValidity > 0
        ? Math.min(Math.floor(configuredValidity), 3650)
        : 30;

    // Evita duas requisições simultâneas da mesma venda
    // descontarem o estoque duas vezes.
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))",
      [String(req.user.id), String(id)],
    );

    const existingSale = await client.query(
      "SELECT id FROM sales WHERE id=$1 AND user_id=$2",
      [id, req.user.id],
    );

    if (existingSale.rows.length) {
      await client.query("ROLLBACK");

      return res.status(200).json({
        success: true,
        duplicate: true,
        saleId: id,
        message:
          "Esta venda já foi registrada; o estoque não foi descontado novamente.",
      });
    }

    const customerId = s.customerId || s.customer_id || null;

    let customerPhone = s.customerPhone || s.customer_phone || null;
    let customerName = s.customerName || s.customer_name || "Cliente Geral";

    if (customerId) {
      const cr = await client.query(
        "SELECT name, phone FROM customers WHERE id=$1 AND user_id=$2",
        [customerId, req.user.id],
      );

      if (cr.rows[0]) {
        customerName = cr.rows[0].name;
        customerPhone = cr.rows[0].phone;
      }
    }

    const items = Array.isArray(s.items) ? s.items : [];
    const subtotal = Number(s.subtotal ?? s.total ?? 0);
    const total = Number(s.total ?? 0);
    let cashback = Number(
      s.cashbackEarned ?? s.earned_cashback ?? 0
    );

    let sellerName = s.seller || null;
    let saleEmployee = req.user.employee || null;

    if (saleEmployee) {
      // Funcionário: vendedor, data e limite de valor são definidos pelo servidor,
      // para que a comissão não possa ser inflada pelo navegador.
      sellerName = saleEmployee.fullName;
      s.date = new Date().toISOString();

      const ids = items.map((item) => String(item.productId || item.product_id || item.id || ""));
      const found = await client.query(
        "SELECT id, price, vip_price, vip_price_3x FROM products WHERE user_id=$1 AND id = ANY($2)",
        [req.user.id, ids],
      );
      const byId = new Map(found.rows.map((p) => [String(p.id), p]));
      let maximum = 0;
      let valid = items.length > 0;

      items.forEach((item, index) => {
        const product = byId.get(ids[index]);
        const qty = Number(item.quantity ?? item.qty ?? 1);
        if (!product || !(qty > 0)) valid = false;
        else maximum += qty * Math.max(Number(product.price || 0), Number(product.vip_price || 0), Number(product.vip_price_3x || 0));
      });

      if (!valid || !Number.isFinite(total) || total < 0 || total > maximum + 0.01) {
        await client.query("ROLLBACK");
        return res.status(400).json({ error: "O valor da venda não confere com os preços cadastrados." });
      }

      const percent = Number(pdvConfig.cashbackPercentage ?? 3);
      cashback = Math.max(0, Math.min(cashback || 0, Math.round(total * percent) / 100 + 0.01));
    } else if (sellerName) {
      // Patrão registrando a venda em nome de um funcionário: também conta comissão.
      saleEmployee = await findEmployeeByName(client, req.user.id, sellerName);
    }

    // Consolida itens repetidos do mesmo produto e variação,
    // mas não mistura vendas feitas em locais diferentes.
    const consolidatedItems = {};

    for (const item of items) {
      const pid = item.productId || item.product_id || item.id;

      const variationName = String(
        item.variationName ?? item.variation ?? "",
      ).trim();

      const rawQty = item.quantity ?? item.qty ?? 1;
      const qty = Number(rawQty);

      const requestedLocation =
        item.stockLocation ??
        item.stock_location ??
        item.local ??
        item.location ??
        "";

      if (!pid || !Number.isFinite(qty) || qty <= 0) continue;

      const locationKey = canonicalStockLocation(requestedLocation);

      const key =
        `${pid}___${normalizeStockLocation(variationName)}___${locationKey}`;

      if (consolidatedItems[key]) {
        consolidatedItems[key].qty += qty;
      } else {
        consolidatedItems[key] = {
          pid,
          variationName,
          requestedLocation,
          qty,
          item,
        };
      }
    }

    // Verifica os produtos e atualiza apenas o saldo do local selecionado.
    for (const entry of Object.values(consolidatedItems)) {
      const {
        pid,
        variationName,
        requestedLocation,
        qty,
        item,
      } = entry;

      const pr = await client.query(
        `SELECT id, name, stocks, variations, control_stock
         FROM products
         WHERE id=$1 AND user_id=$2
         FOR UPDATE`,
        [pid, req.user.id],
      );

      // Nunca altera produto pertencente a outro usuário.
      if (!pr.rows[0]) {
        throw new Error(
          `Produto "${pid}" não encontrado nesta loja.`
        );
      }

      if (!pr.rows[0].control_stock) continue;

      const stocks = json(pr.rows[0].stocks, {});
      let variations = json(pr.rows[0].variations, []);

      if (
        !stocks ||
        typeof stocks !== "object" ||
        Array.isArray(stocks)
      ) {
        throw new Error(
          `O estoque do produto "${pr.rows[0].name}" está inválido.`,
        );
      }

      const cleanTargetVariation =
        normalizeStockLocation(variationName);

      let variationIndex = -1;

      if (
        cleanTargetVariation &&
        Array.isArray(variations)
      ) {
        variationIndex = variations.findIndex((v) => {
          const name =
            typeof v === "string" ? v : v?.name || "";

          return (
            normalizeStockLocation(name) === cleanTargetVariation
          );
        });
      }

      const variationObject =
        variationIndex >= 0 &&
        typeof variations[variationIndex] === "object"
          ? variations[variationIndex]
          : null;

      const variationStocks =
        variationObject &&
        variationObject.stocks &&
        typeof variationObject.stocks === "object"
          ? variationObject.stocks
          : {};

      // Se a variação possui estoque próprio, usa suas chaves.
      // Caso contrário, usa o estoque principal do produto.
      const hasVariationStockKeys =
        Object.keys(variationStocks).length > 0;

      const useVariationStock =
        variationIndex >= 0 && hasVariationStockKeys;

      const targetStocks = useVariationStock
        ? variationStocks
        : stocks;

      const loc = resolveStockLocation(
        item,
        stocks,
        useVariationStock ? variationStocks : {},
      );

      if (
        !loc ||
        !Object.prototype.hasOwnProperty.call(targetStocks, loc)
      ) {
        throw new Error(
          `Não foi possível identificar o estoque de "${pr.rows[0].name}" ` +
            `para o local "${requestedLocation || "não informado"}". ` +
            "Confira os locais e as quantidades cadastradas no produto.",
        );
      }

      const currentStock = Number(targetStocks[loc] ?? 0);

      if (
        !Number.isFinite(currentStock) ||
        currentStock < 0
      ) {
        throw new Error(
          `O saldo de estoque do produto "${pr.rows[0].name}" está inválido.`,
        );
      }

      // Desconta apenas do local escolhido, sem alterar o outro.
      targetStocks[loc] = Math.max(0, currentStock - qty);

      if (useVariationStock) {
        variations[variationIndex] = {
          ...variationObject,
          stocks: {
            ...variationStocks,
            [loc]: targetStocks[loc],
          },
        };

        await client.query(
          `UPDATE products
           SET variations=$1
           WHERE id=$2 AND user_id=$3`,
          [
            JSON.stringify(variations),
            pid,
            req.user.id,
          ],
        );
      } else {
        await client.query(
          `UPDATE products
           SET stocks=$1
           WHERE id=$2 AND user_id=$3`,
          [
            JSON.stringify(stocks),
            pid,
            req.user.id,
          ],
        );
      }
    }

    // Registra a venda na mesma transação da baixa de estoque.
    await client.query(
      `INSERT INTO sales(
        id, user_id, customer_id, customer_name,
        customer_phone, seller, payment_method,
        discount, subtotal, total, cashback_earned,
        earned_cashback, gender, sales_channel,
        delivery_type, items, date, employee_id, commission_pct
      )
      VALUES(
        $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,
        $11,$12,$13,$14,$15,$16,$17,$18
      )`,
      [
        id,
        req.user.id,
        customerId,
        customerName,
        customerPhone,
        sellerName,
        s.paymentMethod || s.payment_method || "Pix",
        Number(s.discount || 0),
        subtotal,
        total,
        cashback,
        s.gender || "Prefiro não informar",
        s.salesChannel || s.sales_channel || "Loja física",
        s.deliveryType || s.delivery_type || "Retirada",
        JSON.stringify(items),
        s.date || new Date().toISOString(),
        saleEmployee?.id || null,
        saleEmployee ? saleEmployee.commissionPct : null,
      ],
    );

    // Concede cashback com a validade configurada no módulo Cashback.
    let cashbackExpirationDate = null;

    if (customerId && cashback > 0) {
      const expDate = new Date();

      expDate.setUTCDate(
        expDate.getUTCDate() + cashbackValidityDays
      );

      cashbackExpirationDate = expDate
        .toISOString()
        .slice(0, 10);

      await client.query(
        `UPDATE customers
         SET cashback=COALESCE(cashback,0)+$1,
             cashback_expiration_date=$2,
             cashback_expiry=$2
         WHERE id=$3 AND user_id=$4`,
        [
          cashback,
          cashbackExpirationDate,
          customerId,
          req.user.id,
        ],
      );
    }

    await client.query("COMMIT");

    return res.status(201).json({
      success: true,
      saleId: id,
      customerPhone,
      earnedCashback: cashback,
      cashbackValidityDays,
      cashbackExpirationDate,
    });

  } catch (e) {
    await client.query("ROLLBACK");

    console.error("[SALE]", e);

    const message = String(e?.message || "");

    if (
      message.includes("Não foi possível identificar o estoque") ||
      message.includes("não encontrado nesta loja") ||
      message.includes("está inválido")
    ) {
      return res.status(400).json({
        error: message,
      });
    }

    return res.status(500).json({
      error: "Erro ao registrar venda.",
      details: message,
    });

  } finally {
    client.release();
  }
});

app.delete("/api/sales/:id", authMiddleware, async (req, res) => {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const saleResult = await client.query(
      `SELECT *
       FROM sales
       WHERE id=$1 AND user_id=$2
       FOR UPDATE`,
      [req.params.id, req.user.id]
    );

    const sale = saleResult.rows[0];

    if (!sale) {
      await client.query("ROLLBACK");

      return res.status(404).json({
        success: false,
        error: "Venda não encontrada nesta loja."
      });
    }

    const items = json(sale.items, []);

    for (const item of items) {
      const productId =
        item.productId ||
        item.product_id ||
        item.id;

      if (!productId) continue;

      const productResult = await client.query(
        `SELECT id, stocks, variations, control_stock
         FROM products
         WHERE id=$1 AND user_id=$2
         FOR UPDATE`,
        [productId, req.user.id]
      );

      if (
        !productResult.rows[0] ||
        !productResult.rows[0].control_stock
      ) {
        continue;
      }

      const product = productResult.rows[0];

      const qty = Number(item.quantity ?? item.qty ?? 1);

      if (!Number.isFinite(qty) || qty <= 0) continue;

      const stocks = json(product.stocks, {});
      let variations = json(product.variations, []);

      const variationName = String(
        item.variationName ?? item.variation ?? ""
      ).trim();

      const variationIndex = Array.isArray(variations)
        ? variations.findIndex(v =>
            normalizeStockLocation(
              typeof v === "string" ? v : v?.name || ""
            ) === normalizeStockLocation(variationName)
          )
        : -1;

      const variation =
        variationIndex >= 0 &&
        typeof variations[variationIndex] === "object"
          ? variations[variationIndex]
          : null;

      const variationStocks =
        variation?.stocks &&
        typeof variation.stocks === "object"
          ? variation.stocks
          : {};

      const useVariationStock =
        Object.keys(variationStocks).length > 0;

      const targetStocks = useVariationStock
        ? variationStocks
        : stocks;

      const location = resolveStockLocation(
        item,
        stocks,
        useVariationStock ? variationStocks : {}
      );

      if (
        !location ||
        !Object.prototype.hasOwnProperty.call(
          targetStocks,
          location
        )
      ) {
        throw new Error(
          `Não foi possível restaurar o estoque do produto ${productId}.`
        );
      }

      targetStocks[location] =
        Number(targetStocks[location] || 0) + qty;

      if (useVariationStock) {
        variations[variationIndex] = {
          ...variation,
          stocks: {
            ...variationStocks,
            [location]: targetStocks[location]
          }
        };

        await client.query(
          `UPDATE products
           SET variations=$1
           WHERE id=$2 AND user_id=$3`,
          [
            JSON.stringify(variations),
            productId,
            req.user.id
          ]
        );

      } else {
        await client.query(
          `UPDATE products
           SET stocks=$1
           WHERE id=$2 AND user_id=$3`,
          [
            JSON.stringify(stocks),
            productId,
            req.user.id
          ]
        );
      }
    }

    const cashbackToReverse = Number(
      sale.cashback_earned ||
      sale.earned_cashback ||
      0
    );

    if (sale.customer_id && cashbackToReverse > 0) {
      await client.query(
        `UPDATE customers
         SET cashback=GREATEST(
           0,
           COALESCE(cashback,0)-$1
         )
         WHERE id=$2 AND user_id=$3`,
        [
          cashbackToReverse,
          sale.customer_id,
          req.user.id
        ]
      );
    }

    await client.query(
      `DELETE FROM sales
       WHERE id=$1 AND user_id=$2`,
      [req.params.id, req.user.id]
    );

    await client.query("COMMIT");

    return res.json({
      success: true,
      id: req.params.id,
      stockRestored: true
    });

  } catch (error) {
    await client.query("ROLLBACK");

    console.error("[SALE DELETE]", error);

    return res.status(500).json({
      success: false,
      error: error.message || "Erro ao cancelar venda."
    });

  } finally {
    client.release();
  }
});

// ==========================================
// VENDEDORES
// ==========================================

// ==========================================
// VENDEDORES
// ==========================================

async function getSellers(req, res) {
  try {
    const r = await pool.query(
      `
      SELECT id, name, commission_pct
      FROM sellers
      WHERE user_id = $1
      ORDER BY name ASC
    `,
      [req.user.id],
    );

    const rows = req.user.employee
      ? r.rows.filter((s) => s.id === req.user.employee.sellerId)
      : r.rows;

    res.json(
      rows.map((s) => ({
        id: s.id,
        name: s.name,
        commissionPct: Number(s.commission_pct ?? 5),
        commission_pct: Number(s.commission_pct ?? 5),
      })),
    );
  } catch (e) {
    console.error("[SELLER GET ERROR]", e);

    res.status(500).json({
      error: "Erro ao carregar vendedores.",
      details: e.message,
    });
  }
}

async function saveOrUpdateSeller(req, res) {
  try {
    const s = req.body || {};
    const uid = req.user.id;

    const id = String(req.params.id || s.id || `sel_${crypto.randomUUID()}`);

    const name = String(s.name || "Vendedor").trim();

    if (!name) {
      return res.status(400).json({
        error: "Nome do vendedor é obrigatório.",
      });
    }

    const raw = s.commissionPct != null ? s.commissionPct : s.commission_pct;

    const n = parseFloat(raw);

    const commissionPct = Number.isFinite(n) ? n : 5;

    const r = await pool.query(
      `
      INSERT INTO sellers (
        id,
        user_id,
        name,
        commission_pct
      )
      VALUES ($1, $2, $3, $4)

      ON CONFLICT ON CONSTRAINT sellers_pkey

      DO UPDATE SET
        name = EXCLUDED.name,
        commission_pct = EXCLUDED.commission_pct

      RETURNING
        id,
        name,
        commission_pct
    `,
      [id, uid, name, commissionPct],
    );

    const v = r.rows[0];

    res.json({
      success: true,
      id: v.id,
      name: v.name,
      commissionPct: Number(v.commission_pct ?? 5),
      commission_pct: Number(v.commission_pct ?? 5),
    });
  } catch (e) {
    console.error("[SELLER SAVE ERROR]", e);

    res.status(500).json({
      error: "Erro ao salvar vendedor no banco de dados.",
      details: e.message,
    });
  }
}

async function deleteSeller(req, res) {
  try {
    const id = String(req.params.id);

    const linked = await pool.query("SELECT 1 FROM employees WHERE owner_id=$1 AND seller_id=$2", [req.user.id, id]);
    if (linked.rows.length) {
      return res.status(409).json({
        error: "Este vendedor é um funcionário. Para bloquear o acesso, desative-o na aba Funcionários.",
      });
    }

    const r = await pool.query(
      `
      DELETE FROM sellers
      WHERE id = $1
        AND user_id = $2
      RETURNING id
    `,
      [id, req.user.id],
    );

    if (!r.rowCount) {
      return res.status(404).json({
        error: "Vendedor não encontrado para este usuário.",
      });
    }

    console.log(
      `[SELLER DELETE] vendedor=${id} usuario=${req.user.id} excluido do banco`,
    );

    res.json({
      success: true,
      id: r.rows[0].id,
    });
  } catch (e) {
    console.error("[SELLER DELETE ERROR]", e);

    res.status(500).json({
      error: "Erro ao excluir vendedor do banco de dados.",
      details: e.message,
    });
  }
}

// GET
app.get("/api/sellers", authMiddleware, getSellers);

app.get("/api/vendedores", authMiddleware, getSellers);

// POST
app.post("/api/sellers", authMiddleware, saveOrUpdateSeller);

app.post("/api/vendedores", authMiddleware, saveOrUpdateSeller);

// PUT
app.put("/api/sellers/:id", authMiddleware, saveOrUpdateSeller);

app.put("/api/vendedores/:id", authMiddleware, saveOrUpdateSeller);

// DELETE
app.delete("/api/sellers/:id", authMiddleware, deleteSeller);

app.delete("/api/vendedores/:id", authMiddleware, deleteSeller);
// ==========================================
// FIADOS
// ==========================================

app.get("/api/fiados", authMiddleware, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT *
       FROM fiados
       WHERE user_id = $1
       ORDER BY created_at DESC`,
      [req.user.id],
    );

    return res.json(
      result.rows.map((fiado) => {
        const installments = json(fiado.installments, []);

        return {
          ...fiado,
          id: fiado.id,
          customerId: fiado.customer_id,
          customer_id: fiado.customer_id,
          customerName: fiado.customer_name,
          customer_name: fiado.customer_name,
          customerPhone: fiado.customer_phone,
          customer_phone: fiado.customer_phone,
          installments: Array.isArray(installments)
            ? installments
            : [],
          date: fiado.created_at,
          createdAt: fiado.created_at,
        };
      }),
    );
  } catch (error) {
    console.error("[FIADOS GET]", error);

    return res.status(500).json({
      success: false,
      error: "Não foi possível carregar os fiados.",
    });
  }
});

app.post("/api/fiados", authMiddleware, async (req, res) => {
  try {
    const fiado = req.body || {};
    const id = String(
      fiado.id || `fiado_${crypto.randomUUID()}`
    );

    if (req.user.role === "employee") {
      const existing = await pool.query("SELECT 1 FROM fiados WHERE id=$1 AND user_id=$2", [id, req.user.id]);
      if (existing.rows.length) return res.status(200).json({ success: true, id });
    }

    const requestedCustomerId = String(
      fiado.customerId || fiado.customer_id || ""
    ).trim();

    let customerId = null;
    let phone =
      fiado.customerPhone ||
      fiado.customer_phone ||
      null;

    // Só associa clientes realmente cadastrados
    // e pertencentes ao usuário autenticado.
    if (
      requestedCustomerId &&
      !requestedCustomerId.startsWith("manual-")
    ) {
      const customerResult = await pool.query(
        `SELECT id, phone
         FROM customers
         WHERE id = $1
           AND user_id = $2
         LIMIT 1`,
        [requestedCustomerId, req.user.id],
      );

      if (customerResult.rows[0]) {
        customerId = customerResult.rows[0].id;
        phone = customerResult.rows[0].phone || phone;
      }
    }

    const customerName = String(
      fiado.customerName ||
      fiado.customer_name ||
      "Cliente"
    ).trim();

    const products =
      typeof fiado.products === "string"
        ? fiado.products
        : JSON.stringify(
            fiado.products || fiado.items || []
          );

    const installments = Array.isArray(fiado.installments)
      ? fiado.installments
      : [];

    const saved = await pool.query(
      `INSERT INTO fiados (
        id,
        user_id,
        customer_id,
        customer_name,
        customer_phone,
        products,
        origin,
        installments
      )
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8)

      ON CONFLICT (id, user_id)
      DO UPDATE SET
        customer_id = EXCLUDED.customer_id,
        customer_name = EXCLUDED.customer_name,
        customer_phone = EXCLUDED.customer_phone,
        products = EXCLUDED.products,
        origin = EXCLUDED.origin,
        installments = EXCLUDED.installments

      RETURNING created_at`,
      [
        id,
        req.user.id,
        customerId,
        customerName,
        phone,
        products,
        fiado.origin || "manual",
        JSON.stringify(installments),
      ],
    );

    return res.status(201).json({
      success: true,
      id,
      createdAt: saved.rows[0]?.created_at || null,
    });

  } catch (error) {
    console.error("[FIADOS POST]", error);

    return res.status(500).json({
      success: false,
      error: "Não foi possível salvar o fiado.",
    });
  }
});

app.delete("/api/fiados/:id", authMiddleware, async (req, res) => {
  try {
    const id = String(req.params.id);

    const result = await pool.query(
      `DELETE FROM fiados
       WHERE id = $1
         AND user_id = $2
       RETURNING id`,
      [id, req.user.id],
    );

    if (result.rowCount === 0) {
      return res.status(404).json({
        success: false,
        error: "Fiado não encontrado para este usuário.",
      });
    }

    console.log(
      `[FIADO DELETE] id=${id} usuario=${req.user.id} excluído do banco`,
    );

    return res.status(200).json({
      success: true,
      id: result.rows[0].id,
    });
  } catch (error) {
    console.error("[FIADO DELETE ERROR]", error);

    return res.status(500).json({
      success: false,
      error: "Erro ao excluir fiado do banco de dados.",
    });
  }
});

// ==========================================
// PDV / CASHBACK
// ==========================================


// ==========================================
// PDV / CASHBACK
// ==========================================

const defaultPdv = {
  messageTemplate:
    "Olá {nome}, você realizou uma compra e ganhou R$ {cashback} de cashback!",

  reminderDays1: 1,
  reminderDays2: 7,
  reminderDays3: 15,

  cashbackPercentage: 3,
  cashbackValidityDays: 30,

  activeReminderButton: false,
};

// ==========================================
// BUSCAR CONFIGURAÇÕES
// ==========================================

const handleGetConfig = async (req, res) => {
  try {
    const r = await pool.query(
      `SELECT pdv_config
       FROM user_pdv_configs
       WHERE user_id=$1`,
      [req.user.id],
    );

    const c = {
      ...defaultPdv,
      ...json(r.rows[0]?.pdv_config, {}),
    };

    return res.json({
      ...c,

      cashbackPercentage: Number(
        c.cashbackPercentage ?? 3
      ),

      cashbackValidityDays: Number(
        c.cashbackValidityDays ?? 30
      ),

      cashbackMessage:
        c.cashbackMessage ||
        c.messageTemplate ||
        defaultPdv.messageTemplate,
    });

  } catch (error) {
    console.error("[PDV CONFIG GET ERROR]", error);

    return res.status(500).json({
      success: false,
      error: "Erro ao carregar as configurações do PDV/Cashback.",
    });
  }
};

// ==========================================
// SALVAR CONFIGURAÇÕES
// ==========================================


const handleSaveConfig = async (req, res) => {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const r = await client.query(
      `SELECT pdv_config
       FROM user_pdv_configs
       WHERE user_id = $1
       FOR UPDATE`,
      [req.user.id]
    );

    const currentConfig = json(
      r.rows[0]?.pdv_config,
      {}
    );

    const defaultDays = Number(
      currentConfig.cashbackValidityDays ??
      defaultPdv.cashbackValidityDays
    );

    const hasValidityChange =
      Object.prototype.hasOwnProperty.call(
        req.body || {},
        "cashbackValidityDays"
      );

    const rawDays = Number(
      req.body.cashbackValidityDays ??
      defaultDays
    );

    const configuredDays =
      Number.isFinite(rawDays) && rawDays > 0
        ? Math.min(Math.floor(rawDays), 3650)
        : defaultDays;

    // Identifica se o vendedor realmente mudou a validade.
    const validityChanged =
      hasValidityChange &&
      configuredDays !== defaultDays;

    const updatedConfig = {
      ...defaultPdv,
      ...currentConfig,
      ...req.body,

      cashbackPercentage: Number(
        req.body.cashbackPercentage ??
        currentConfig.cashbackPercentage ??
        defaultPdv.cashbackPercentage
      ),

      cashbackValidityDays: configuredDays,

      cashbackMessage:
        req.body.cashbackMessage ||
        req.body.messageTemplate ||
        currentConfig.cashbackMessage ||
        currentConfig.messageTemplate ||
        defaultPdv.messageTemplate,

      messageTemplate:
        req.body.messageTemplate ||
        req.body.cashbackMessage ||
        currentConfig.messageTemplate ||
        defaultPdv.messageTemplate
    };

    // 1. Salva as novas configurações da loja.
    await client.query(
      `INSERT INTO user_pdv_configs (
        user_id,
        pdv_config
      )
      VALUES ($1, $2)
      ON CONFLICT (user_id)
      DO UPDATE SET
        pdv_config = EXCLUDED.pdv_config`,
      [
        req.user.id,
        JSON.stringify(updatedConfig)
      ]
    );

    let updatedCustomers = 0;

    // 2. Se a validade mudou, atualiza os cashbacks ativos.
    if (validityChanged) {
      const updateResult = await client.query(
        `UPDATE customers
         SET
           cashback_expiration_date =
             CURRENT_DATE + ($2::integer),

           cashback_expiry =
             CURRENT_DATE + ($2::integer)

         WHERE user_id = $1

           AND COALESCE(cashback, 0) > 0

           AND COALESCE(
             cashback_expiration_date,
             cashback_expiry
           ) IS NOT NULL

           AND COALESCE(
             cashback_expiration_date,
             cashback_expiry
           ) >= CURRENT_DATE

         RETURNING id`,
        [
          req.user.id,
          configuredDays
        ]
      );

      updatedCustomers = updateResult.rowCount || 0;
    }

    await client.query("COMMIT");

    return res.json({
      success: true,

      cashbackValidityDays: configuredDays,

      validityChanged,

      updatedCustomers,

      message: validityChanged
        ? `${updatedCustomers} cliente(s) tiveram a validade do cashback atualizada para ${configuredDays} dias.`
        : "Configurações salvas com sucesso."
    });

  } catch (error) {
    await client.query("ROLLBACK");

    console.error(
      "[PDV CONFIG SAVE ERROR]",
      error
    );

    return res.status(500).json({
      success: false,
      error: "Erro ao salvar as configurações do PDV/Cashback."
    });

  } finally {
    client.release();
  }
};

// ==========================================
// ROTAS DO PDV
// ==========================================

app.get(
  "/api/pdv/config",
  authMiddleware,
  handleGetConfig
);

app.post(
  "/api/pdv/config",
  authMiddleware,
  handleSaveConfig
);

app.put(
  "/api/pdv/config",
  authMiddleware,
  handleSaveConfig
);

// ==========================================
// ROTAS DO CASHBACK
// ==========================================

app.get(
  "/api/cashback-config",
  authMiddleware,
  handleGetConfig
);

app.post(
  "/api/cashback-config",
  authMiddleware,
  handleSaveConfig
);

app.put(
  "/api/cashback-config",
  authMiddleware,
  handleSaveConfig
);


// ==========================================
// PRÉ-TREINO
// ==========================================

// ==========================================
// CONTROLE DO CICLO MENSAL DO PRÉ-TREINO
// ==========================================

// ==========================================
// CICLO MENSAL DO PRÉ-TREINO
// Fuso horário: America/Sao_Paulo
// ==========================================

const getPreTreinoMonthStart = () => {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
  }).formatToParts(new Date());

  const year = parts.find((p) => p.type === "year")?.value;
  const month = parts.find((p) => p.type === "month")?.value;

  return `${year}-${month}-01`;
};

async function ensurePreTreinoMonthlyCycle(userId) {
  const monthStart = getPreTreinoMonthStart();
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    // Impede que duas requisições simultâneas executem
    // a reinicialização duas vezes para a mesma loja.
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtext($1))",
      [`pre_treino_cycle:${userId}`]
    );

    const stateResult = await client.query(
      `SELECT state
       FROM user_app_states
       WHERE user_id=$1
         AND state_key='pre_treino_cycle'
       FOR UPDATE`,
      [userId]
    );

    const savedState = stateResult.rows[0]?.state;

    const state =
      savedState && typeof savedState === "object"
        ? savedState
        : json(savedState, {});

    const lastCycle = state?.monthStart || null;

    // Só executa quando detectar um novo mês.
    if (lastCycle !== monthStart) {

      // Reinicia o pagamento das mensalidades.
      // Não apaga clientes, produtos nem registros de consumo.
      await client.query(
        `UPDATE pre_treino_clientes
         SET status_mensalidade = 'Pendente (Não Pago)'
         WHERE user_id=$1
           AND tipo='mensal'`,
        [userId]
      );

      // Salva o mês processado para não repetir a operação.
      await client.query(
        `INSERT INTO user_app_states (
           user_id,
           state_key,
           state,
           updated_at
         )
         VALUES ($1, 'pre_treino_cycle', $2::jsonb, NOW())
         ON CONFLICT (user_id, state_key)
         DO UPDATE SET
           state = EXCLUDED.state,
           updated_at = NOW()`,
        [
          userId,
          JSON.stringify({ monthStart })
        ]
      );
    }

    await client.query("COMMIT");

    return monthStart;

  } catch (error) {
    await client.query("ROLLBACK");
    throw error;

  } finally {
    client.release();
  }
}


app.get("/api/pre-treino/products", authMiddleware, async (req, res) => {
  try {
    const r = await pool.query(
      `SELECT id, name, cost, price
       FROM pre_treino_produtos
       WHERE user_id=$1
       ORDER BY created_at DESC`,
      [req.user.id],
    );

    res.json(
      r.rows.map((p) => ({
        id: p.id,
        name: p.name,
        nome: p.name,
        cost: Number(p.cost || 0),
        custo: Number(p.cost || 0),
        price: Number(p.price || 0),
        preco: Number(p.price || 0),
      })),
    );
  } catch (e) {
    console.error("[PRE-TREINO PRODUCTS GET]", e);

    res.status(500).json({
      error: "Erro ao buscar produtos de pré-treino.",
    });
  }
});

app.post("/api/pre-treino/products", authMiddleware, async (req, res) => {
  try {
    const p = req.body || {};

    const id = p.id || `ptp_${crypto.randomUUID()}`;
    const name = String(p.name || p.nome || "").trim();

    const cost = Number(p.cost ?? p.custo ?? 0);
    const price = Number(p.price ?? p.preco ?? 0);

    if (!name) {
      return res.status(400).json({
        error: "Nome do produto é obrigatório.",
      });
    }

    if (!Number.isFinite(cost) || cost < 0 ||
        !Number.isFinite(price) || price < 0) {
      return res.status(400).json({
        error: "Os valores de custo e preço devem ser números válidos e não negativos.",
      });
    }

    // O campo stock recebe zero apenas para compatibilidade
    // com bancos antigos que ainda exigem essa coluna.
    // O sistema não consulta, atualiza ou controla esse estoque.
    await pool.query(
      `INSERT INTO pre_treino_produtos(
         id, user_id, name, cost, price, stock
       )
       VALUES($1, $2, $3, $4, $5, 0)
       ON CONFLICT(id, user_id)
       DO UPDATE SET
         name = EXCLUDED.name,
         cost = EXCLUDED.cost,
         price = EXCLUDED.price`,
      [
        id,
        req.user.id,
        name,
        cost,
        price,
      ],
    );

    const r = await pool.query(
      `SELECT id, name, cost, price
       FROM pre_treino_produtos
       WHERE id=$1 AND user_id=$2`,
      [id, req.user.id],
    );

    if (!r.rows.length) {
      return res.status(404).json({
        error: "Produto não encontrado após salvar.",
      });
    }

    const saved = r.rows[0];

    res.status(201).json({
      id: saved.id,
      name: saved.name,
      nome: saved.name,
      cost: Number(saved.cost || 0),
      custo: Number(saved.cost || 0),
      price: Number(saved.price || 0),
      preco: Number(saved.price || 0),
    });
  } catch (e) {
    console.error("[PRE-TREINO PRODUCTS POST]", e);

    res.status(500).json({
      error: "Erro ao salvar produto de pré-treino.",
    });
  }
});

app.delete("/api/pre-treino/products/:id", authMiddleware, async (req, res) => {
  try {
    await pool.query(
      `DELETE FROM pre_treino_produtos
       WHERE id=$1 AND user_id=$2`,
      [req.params.id, req.user.id],
    );

    res.json({
      success: true,
    });
  } catch (e) {
    console.error("[PRE-TREINO PRODUCTS DELETE]", e);

    res.status(500).json({
      error: "Erro ao remover produto de pré-treino.",
    });
  }
});

app.get("/api/pre-treino/customers", authMiddleware, async (req, res) => {
  try {
    const r = await pool.query(
      `SELECT *
         FROM pre_treino_clientes
         WHERE user_id=$1
         ORDER BY created_at DESC`,
      [req.user.id],
    );

    res.json(
      r.rows.map((c) => {
        const valorMensalidade = Number(c.valor_mensalidade || 0);

        const dataInicio = c.data_inicio || "";

        const dataFim = c.data_fim || "";

        const valorAvulso = Number(c.valor_avulso || 0);

        const statusMensalidade = c.status_mensalidade || "Pendente (Não Pago)";

        const tipo = c.tipo || "mensal";

        return {
          id: c.id,
          name: c.name,
          phone: c.phone,
          tipo,
          valorMensalidade,
          valor_mensalidade: valorMensalidade,
          dataInicio,
          data_inicio: dataInicio,
          dataFim,
          data_fim: dataFim,
          valorAvulso,
          valor_avulso: valorAvulso,
          statusMensalidade,
          status_mensalidade: statusMensalidade,
        };
      }),
    );
  } catch (e) {
    console.error("[PRE-TREINO CUSTOMERS GET]", e);

    res.status(500).json({
      error: "Erro ao buscar clientes de pré-treino.",
    });
  }
});

app.post("/api/pre-treino/customers", authMiddleware, async (req, res) => {
  try {
    const c = req.body || {};

    const id = c.id || `ptc_${crypto.randomUUID()}`;

    const name = String(c.name || c.nome || "").trim();

    const phone = String(c.phone || c.telefone || "").trim();

    if (!name || !phone)
      return res.status(400).json({
        error: "Nome e telefone são obrigatórios.",
      });

    const tipo = c.tipo || "mensal";

    const valorMensalidade = Number(
      c.valorMensalidade ?? c.valor_mensalidade ?? 0,
    );

    const dataInicio = c.dataInicio || c.data_inicio || null;

    const dataFim = c.dataFim || c.data_fim || null;

    const valorAvulso = Number(c.valorAvulso ?? c.valor_avulso ?? 0);

    const statusMensalidade =
      c.statusMensalidade || c.status_mensalidade || "Pendente (Não Pago)";

    await pool.query(
      `INSERT INTO pre_treino_clientes(
          id,user_id,name,phone,tipo,
          valor_mensalidade,data_inicio,
          data_fim,valor_avulso,
          status_mensalidade
        )
        VALUES(
          $1,$2,$3,$4,$5,$6,$7,$8,$9,$10
        )
        ON CONFLICT(id,user_id)
        DO UPDATE SET
          name=$3,
          phone=$4,
          tipo=$5,
          valor_mensalidade=$6,
          data_inicio=$7,
          data_fim=$8,
          valor_avulso=$9,
          status_mensalidade=$10`,
      [
        id,
        req.user.id,
        name,
        phone,
        tipo,
        valorMensalidade,
        dataInicio,
        dataFim,
        valorAvulso,
        statusMensalidade,
      ],
    );

    const r = await pool.query(
      "SELECT * FROM pre_treino_clientes WHERE id=$1 AND user_id=$2",
      [id, req.user.id],
    );

    const saved = r.rows[0];

    res.status(201).json({
      id: saved.id,
      name: saved.name,
      phone: saved.phone,
      tipo: saved.tipo,
      valorMensalidade: Number(saved.valor_mensalidade || 0),
      valor_mensalidade: Number(saved.valor_mensalidade || 0),
      dataInicio: saved.data_inicio || "",
      data_inicio: saved.data_inicio || "",
      dataFim: saved.data_fim || "",
      data_fim: saved.data_fim || "",
      valorAvulso: Number(saved.valor_avulso || 0),
      valor_avulso: Number(saved.valor_avulso || 0),
      statusMensalidade: saved.status_mensalidade || "Pendente (Não Pago)",
      status_mensalidade: saved.status_mensalidade || "Pendente (Não Pago)",
    });
  } catch (e) {
    console.error("[PRE-TREINO CUSTOMERS POST]", e);

    res.status(500).json({
      error: "Erro ao salvar cliente de pré-treino.",
    });
  }
});

app.delete(
  "/api/pre-treino/customers/:id",
  authMiddleware,
  async (req, res) => {
    try {
      await pool.query(
        `DELETE FROM pre_treino_clientes
         WHERE id=$1 AND user_id=$2`,
        [req.params.id, req.user.id],
      );

      res.json({
        success: true,
      });
    } catch (e) {
      console.error("[PRE-TREINO CUSTOMERS DELETE]", e);

      res.status(500).json({
        error: "Erro ao remover cliente de pré-treino.",
      });
    }
  },
);



// ==========================================
// PRÉ-TREINO - BUSCAR REGISTROS
// Mês atual ou histórico completo
// ==========================================
// ==========================================
// PRÉ-TREINO - BUSCAR REGISTROS
// Mês atual ou histórico completo
// ==========================================

app.get("/api/pre-treino/records", authMiddleware, async (req, res) => {
  try {
    const userId = req.user.id;
    const showAll = req.query.period === "all";

    // Verifica a virada mensal da loja.
    const monthStart = await ensurePreTreinoMonthlyCycle(userId);

    let query;
    let params;

    if (showAll) {
      // Histórico completo.
      query = `
        SELECT *
        FROM pre_treino_registros
        WHERE user_id = $1
        ORDER BY data DESC, created_at DESC
      `;

      params = [userId];

    } else {
      // Converte a coluna VARCHAR para DATE antes de comparar.
      query = `
        SELECT *
        FROM pre_treino_registros
        WHERE user_id = $1
          AND TO_DATE(data, 'YYYY-MM-DD') >= $2::date
          AND TO_DATE(data, 'YYYY-MM-DD') < ($2::date + INTERVAL '1 month')
        ORDER BY data DESC, created_at DESC
      `;

      params = [userId, monthStart];
    }

    const result = await pool.query(query, params);

    const records = result.rows.map((x) => ({
      id: x.id,

      customerId: x.customer_id,
      customer_id: x.customer_id,
      customerName: x.nome_cliente,
      customer_name: x.nome_cliente,
      nome_cliente: x.nome_cliente,

      customerPhone: x.telefone_cliente,
      customer_phone: x.telefone_cliente,
      telefone_cliente: x.telefone_cliente,

      productId: x.produto_id,
      produto_id: x.produto_id,
      productName: x.nome_produto,
      product_name: x.nome_produto,
      nome_produto: x.nome_produto,

      cost: Number(x.custo || 0),
      custo: Number(x.custo || 0),

      value: Number(x.valor || 0),
      valor: Number(x.valor || 0),

      type: x.tipo_consumo || "avulso",
      tipo_consumo: x.tipo_consumo || "avulso",

      date: x.data,
      data: x.data,

      time: x.horario,
      horario: x.horario,

      createdAt: x.created_at,
      created_at: x.created_at,
    }));

    return res.json(records);

  } catch (error) {
    console.error("[PRE-TREINO RECORDS GET]", {
      message: error.message,
      code: error.code,
      detail: error.detail,
      stack: error.stack,
    });

    return res.status(500).json({
      error: "Erro ao buscar registros de pré-treino.",
      details: error.message,
      code: error.code || null,
    });
  }
});


app.post("/api/pre-treino/records", authMiddleware, async (req, res) => {
  try {
    const r = req.body || {};

    const id = r.id || `ptr_${crypto.randomUUID()}`;

    let customerName =
      r.customerName ||
      r.nomeCliente ||
      r.nome_cliente ||
      "Cliente avulso";

    let phone =
      r.customerPhone ||
      r.telefoneCliente ||
      r.telefone_cliente ||
      null;

    const cid = r.customerId || r.customer_id || null;

    if (cid) {
      const c = await pool.query(
        `SELECT name, phone
         FROM pre_treino_clientes
         WHERE id=$1 AND user_id=$2`,
        [cid, req.user.id],
      );

      if (c.rows[0]) {
        customerName = c.rows[0].name;
        phone = c.rows[0].phone;
      }
    }

    const productId = r.productId || r.produto_id || null;

    const productName =
      r.productName ||
      r.nomeProduto ||
      r.nome_produto ||
      "";

    const cost = Number(r.cost ?? r.custo ?? 0);
    const value = Number(r.value ?? r.valor ?? 0);

    const type = r.type || r.tipo_consumo || "avulso";

    const date =
      r.date ||
      r.data ||
      new Date().toISOString().slice(0, 10);

    const time =
      r.time ||
      r.horario ||
      new Date().toLocaleTimeString("pt-BR", {
        hour: "2-digit",
        minute: "2-digit",
      });

    // Se um produto foi selecionado, valida se ele pertence
    // à loja do usuário autenticado.
    if (productId) {
      const product = await pool.query(
        `SELECT id
         FROM pre_treino_produtos
         WHERE id=$1 AND user_id=$2`,
        [productId, req.user.id],
      );

      if (!product.rows.length) {
        return res.status(404).json({
          error: "Produto não encontrado.",
        });
      }
    }

    await pool.query(
      `INSERT INTO pre_treino_registros(
         id, user_id, customer_id,
         nome_cliente, telefone_cliente,
         produto_id, nome_produto,
         custo, valor, tipo_consumo,
         data, horario
       )
       VALUES(
         $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12
       )
       ON CONFLICT(id, user_id)
       DO UPDATE SET
         customer_id=$3,
         nome_cliente=$4,
         telefone_cliente=$5,
         produto_id=$6,
         nome_produto=$7,
         custo=$8,
         valor=$9,
         tipo_consumo=$10,
         data=$11,
         horario=$12`,
      [
        id,
        req.user.id,
        cid,
        customerName,
        phone,
        productId,
        productName,
        cost,
        value,
        type,
        date,
        time,
      ],
    );

    // Não existe mais decremento de estoque.
    // O consumo é apenas registrado no histórico.

    res.status(201).json({
      success: true,
      id,
    });
  } catch (e) {
    console.error("[PRE-TREINO RECORDS POST]", e);

    res.status(500).json({
      error: "Erro ao registrar consumo de pré-treino.",
    });
  }
});

app.delete(
  "/api/pre-treino/records/:id",
  authMiddleware,
  async (req, res) => {
    try {
      await pool.query(
        `DELETE FROM pre_treino_registros
         WHERE id=$1 AND user_id=$2`,
        [req.params.id, req.user.id],
      );

      res.json({
        success: true,
      });
    } catch (e) {
      console.error("[PRE-TREINO RECORDS DELETE]", e);

      res.status(500).json({
        error: "Erro ao excluir registro de pré-treino.",
      });
    }
  },
);


app.delete("/api/pre-treino/records/:id", authMiddleware, async (req, res) => {
  await pool.query(
    `DELETE FROM pre_treino_registros
       WHERE id=$1 AND user_id=$2`,
    [req.params.id, req.user.id],
  );

  res.json({
    success: true,
  });
});

app.get("/api/pre-treino/reports", authMiddleware, async (req, res) => {
  const baseQuery = `
      SELECT
        (
          SELECT COALESCE(SUM(valor),0)
          FROM pre_treino_registros
          WHERE user_id=$1
        ) +
        (
          SELECT COALESCE(SUM(valor_mensalidade),0)
          FROM pre_treino_clientes
          WHERE user_id=$1
          AND status_mensalidade='Pago'
        ) AS faturamento,

        (
          SELECT COUNT(*)::int
          FROM pre_treino_registros
          WHERE user_id=$1
        ) AS total_consumos,

        (
          SELECT COALESCE(SUM(custo),0)
          FROM pre_treino_registros
          WHERE user_id=$1
        ) AS custo
    `;

  const base = await pool.query(baseQuery, [req.user.id]);

  const clients = await pool.query(
    `SELECT
          nome_cliente,
          telefone_cliente,
          COUNT(*)::int AS consumos,
          COALESCE(SUM(valor),0) AS valor
         FROM pre_treino_registros
         WHERE user_id=$1
         GROUP BY
           nome_cliente,
           telefone_cliente
         ORDER BY
           consumos DESC,
           valor DESC
         LIMIT 20`,
    [req.user.id],
  );

  const products = await pool.query(
    `SELECT
          produto_id,
          nome_produto,
          COUNT(*)::int AS consumos,
          COALESCE(SUM(valor),0) AS valor
         FROM pre_treino_registros
         WHERE user_id=$1
         GROUP BY
           produto_id,
           nome_produto
         ORDER BY
           consumos DESC,
           valor DESC
         LIMIT 20`,
    [req.user.id],
  );

  const faturamentoTotal = Number(base.rows[0].faturamento || 0);

  const custoTotal = Number(base.rows[0].custo || 0);

  res.json({
    summary: {
      totalConsumos: base.rows[0].total_consumos,
      faturamento: faturamentoTotal,
      custo: custoTotal,
      lucro: faturamentoTotal - custoTotal,
    },
    topClients: clients.rows,
    topProducts: products.rows,
  });
});

// ==========================================
// WHATSAPP
// ==========================================

async function createWhatsAppSession(userId) {
  if (sessions.has(userId)) return sessions.get(userId);

  const dir = path.join(
    authRoot,
    crypto.createHash("sha256").update(userId).digest("hex"),
  );

  fs.mkdirSync(dir, { recursive: true });

  const { state, saveCreds } = await useMultiFileAuthState(dir);

  const sock = makeWASocket({
    auth: state,
    printQRInTerminal: false,
    browser: ["BYSE PRO", "Chrome", "1.0"],
  });

  const session = {
    sock,
    status: "connecting",
    qr: null,
    phone: null,
  };

  sessions.set(userId, session);

  sock.ev.on("creds.update", saveCreds);

  sock.ev.on(
    "connection.update",
    async ({ connection, lastDisconnect, qr }) => {
      if (qr) {
        session.status = "qr_needed";

        session.qr = await QRCode.toDataURL(qr, {
          margin: 2,
          scale: 6,
        });
      }

      if (connection === "open") {
        session.status = "connected";

        session.qr = null;

        session.phone = sock.user?.id || null;
      }

      if (connection === "close") {
        const code = lastDisconnect?.error?.output?.statusCode;

        session.status = "disconnected";

        session.qr = null;

        if (code !== DisconnectReason.loggedOut) {
          sessions.delete(userId);

          setTimeout(
            () => createWhatsAppSession(userId).catch(console.error),
            3000,
          );
        }
      }
    },
  );

  return session;
}

app.get("/api/whatsapp/status", authMiddleware, async (req, res) => {
  const s = await createWhatsAppSession(req.user.id);

  res.json({
    status: s.status,
    qr: s.qr,
    phone: s.phone,
  });
});

app.get("/api/whatsapp/qr", authMiddleware, async (req, res) => {
  const s = await createWhatsAppSession(req.user.id);

  if (s.status === "connected") {
    return res.status(409).json({
      error: "WhatsApp já está conectado.",
    });
  }

  res.json({
    success: Boolean(s.qr),
    qr: s.qr,
    message: s.qr
      ? "QR pronto."
      : "QR ainda não foi gerado; aguarde alguns segundos.",
  });
});

app.post("/api/whatsapp/reset", authMiddleware, async (req, res) => {
  const uid = req.user.id;

  const s = sessions.get(uid);

  try {
    if (s?.sock) await s.sock.logout().catch(() => {});

    sessions.delete(uid);

    const dir = path.join(
      authRoot,
      crypto.createHash("sha256").update(uid).digest("hex"),
    );

    fs.rmSync(dir, {
      recursive: true,
      force: true,
    });

    await createWhatsAppSession(uid);

    res.json({
      success: true,
    });
  } catch (e) {
    console.error(e);

    res.status(500).json({
      error: "Não foi possível reiniciar a sessão.",
    });
  }
});

app.get("/api/whatsapp", authMiddleware, async (req, res) => {
  const r = await pool.query(
    "SELECT schedules FROM user_whatsapp_schedules WHERE user_id=$1",
    [req.user.id],
  );

  res.json(json(r.rows[0]?.schedules, []));
});

app.post("/api/whatsapp", authMiddleware, async (req, res) => {
  const schedules = Array.isArray(req.body) ? req.body : [];

  await pool.query(
    `INSERT INTO user_whatsapp_schedules(
        user_id,schedules,updated_at
      )
      VALUES($1,$2,NOW())
      ON CONFLICT(user_id)
      DO UPDATE SET
        schedules=$2,
        updated_at=NOW()`,
    [req.user.id, JSON.stringify(schedules)],
  );

  res.json({
    success: true,
  });
});


app.post("/api/whatsapp/send-single", authMiddleware, async (req, res) => {
  try {
    const session = await createWhatsAppSession(req.user.id);

    if (session.status !== "connected") {
      return res.status(409).json({
        success: false,
        error: "Conecte o WhatsApp deste usuário no módulo WhatsApp antes de enviar mensagens.",
      });
    }

    const rawPhone = String(req.body?.phone || "").trim();
    const digits = rawPhone.replace(/\D/g, "");
    const text = String(req.body?.text || "").trim();

    if (digits.length < 10 || digits.length > 13) {
      return res.status(400).json({
        success: false,
        error: "Número de telefone inválido.",
      });
    }

    if (!text) {
      return res.status(400).json({
        success: false,
        error: "A mensagem não pode estar vazia.",
      });
    }

    if (req.user.role === "employee") {
      const known = await pool.query(
        "SELECT 1 FROM customers WHERE user_id=$1 AND right(regexp_replace(phone,'\\D','','g'),8)=$2 LIMIT 1",
        [req.user.id, digits.slice(-8)],
      );
      if (!known.rows.length) {
        return res.status(403).json({ success: false, error: "Envio permitido apenas para clientes cadastrados." });
      }
    }

    let phone = digits;

    if (phone.startsWith("00")) phone = phone.slice(2);

    if (phone.length <= 11) {
      phone = `55${phone}`;
    } else if (!phone.startsWith("55")) {
      return res.status(400).json({
        success: false,
        error: "Use um número brasileiro com DDD e código do país válido.",
      });
    }

    await session.sock.sendMessage(`${phone}@s.whatsapp.net`, { text });

    return res.json({
      success: true,
      message: "Mensagem enviada pelo WhatsApp.",
    });
  } catch (error) {
    console.error("[WA SEND SINGLE]", error);

    return res.status(500).json({
      success: false,
      error: "Não foi possível enviar a mensagem. Verifique a conexão do WhatsApp e tente novamente.",
    });
  }
});

app.post("/api/whatsapp/send-batch", authMiddleware, async (req, res) => {
  const s = await createWhatsAppSession(req.user.id);

  if (s.status !== "connected") {
    return res.status(409).json({
      error: "Conecte o WhatsApp deste usuário antes de enviar mensagens.",
    });
  }

  let sql = `SELECT id,name,phone,cashback
       FROM customers
       WHERE user_id=$1
       AND phone<>''`;

  const params = [req.user.id];

  if (
    !req.body.sendToAll &&
    Array.isArray(req.body.customerIds) &&
    req.body.customerIds.length
  ) {
    sql += " AND id=ANY($2)";

    params.push(req.body.customerIds);
  }

  const customers = await pool.query(sql, params);

  let sent = 0;

  for (const c of customers.rows) {
    const phone = String(c.phone).replace(/\D/g, "");

    if (!phone) continue;

    const msg = String(req.body.text || "")
      .replaceAll("{nome}", c.name || "Cliente")
      .replaceAll("{saldo}", `R$ ${Number(c.cashback || 0).toFixed(2)}`);

    try {
      await s.sock.sendMessage(
        `${phone.startsWith("55") ? phone : "55" + phone}@s.whatsapp.net`,
        {
          text: msg,
        },
      );

      sent++;

      await new Promise((r) => setTimeout(r, 1500));
    } catch (e) {
      console.error("[WA SEND]", e.message);
    }
  }

  res.json({
    success: true,
    message: `${sent} mensagem(ns) enviada(s).`,
    sent,
  });
});

// ==========================================
// AGENDADOR WHATSAPP
// ==========================================

cron.schedule(
  "* * * * *",
  async () => {
    try {
      const rows = await pool.query(
        "SELECT user_id,schedules FROM user_whatsapp_schedules",
      );

      const now = new Date();

      const day = [
        "domingo",
        "segunda",
        "terça",
        "quarta",
        "quinta",
        "sexta",
        "sábado",
      ][now.getDay()];

      const time = now.toLocaleTimeString("pt-BR", {
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
        timeZone: "America/Sao_Paulo",
      });

      for (const row of rows.rows) {
        for (const sch of json(row.schedules, [])) {
          if (
            !sch.enabled ||
            sch.time !== time ||
            !Array.isArray(sch.days) ||
            !sch.days.includes(day)
          ) {
            continue;
          }

          const s = sessions.get(row.user_id);

          if (!s || s.status !== "connected") {
            continue;
          }

          let sql = `SELECT name,phone,cashback
             FROM customers
             WHERE user_id=$1
             AND phone<>''`;

          const params = [row.user_id];

          if (
            !sch.sendToAll &&
            Array.isArray(sch.customerIds) &&
            sch.customerIds.length
          ) {
            sql += " AND id=ANY($2)";

            params.push(sch.customerIds);
          }

          const cs = await pool.query(sql, params);

          for (const c of cs.rows) {
            const phone = String(c.phone).replace(/\D/g, "");

            if (!phone) continue;

            const msg = String(sch.text || "")
              .replaceAll("{nome}", c.name || "Cliente")
              .replaceAll(
                "{saldo}",
                `R$ ${Number(c.cashback || 0).toFixed(2)}`,
              );

            await s.sock
              .sendMessage(
                `${
                  phone.startsWith("55") ? phone : "55" + phone
                }@s.whatsapp.net`,
                {
                  text: msg,
                },
              )
              .catch((e) => console.error(e.message));

            await new Promise((r) => setTimeout(r, 1200));
          }
        }
      }
    } catch (e) {
      console.error("[WA CRON]", e);
    }
  },
  {
    timezone: "America/Sao_Paulo",
  },
);

// ==========================================
// SUZY IA (agente com acesso somente leitura aos dados da loja)
// ==========================================

registerSuzyRoutes(app, { pool, authMiddleware });
registerTeamRoutes(app, { pool, authMiddleware });
registerAnalyticsRoutes(app, { pool, authMiddleware });
registerBrandRoutes(app, { pool, authMiddleware });
registerOrderRoutes(app, { pool, authMiddleware, normalizeStockLocation, jwtSecret: JWT_SECRET });

async function applySuzyMigration() {
  const file = path.resolve(__dirname, "migrations/suzy.sql");
  if (!fs.existsSync(file)) {
    console.warn("[SUZY] migrations/suzy.sql não encontrado; tabelas não foram criadas.");
    return;
  }
  const sql = fs.readFileSync(file, "utf8");
  try {
    await pool.query(sql);
  } catch (err) {
    // Alguns provedores bloqueiam CREATE EXTENSION; no PostgreSQL 13+ não é necessário.
    const withoutExtension = sql.replace(/CREATE EXTENSION[^;]*;/gi, "");
    await pool.query(withoutExtension);
  }
  console.log("[SUZY] Tabelas verificadas.");
}

// ==========================================
// INICIALIZAÇÃO
// ==========================================

try {
  await initDb();
} catch (err) {
  console.error("[INIT DB ERROR] Falha ao inicializar o banco de dados:", err);
}

try {
  await applySuzyMigration();
} catch (err) {
  console.error("[SUZY MIGRATION ERROR]", err);
}

const httpServer = app.listen(PORT, "0.0.0.0", () => {
  console.log(
    `BYSE PRO API em http://0.0.0.0:${PORT} | frontend esperado:${FRONTEND_URL}`,
  );
});

const shutdown = async (signal) => {
  console.log(`Encerrando servidor (${signal})...`);

  for (const [uid, session] of sessions) {
    try {
      session.sock.end(undefined);
    } catch {}

    sessions.delete(uid);
  }

  httpServer.close(async () => {
    await pool.end();
    process.exit(0);
  });
};

process.on("SIGINT", () => shutdown("SIGINT"));

process.on("SIGTERM", () => shutdown("SIGTERM"));
