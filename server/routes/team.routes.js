// Funcionários (cadastro pelo patrão), senhas e comissões.
import bcrypt from "bcrypt";
import crypto from "crypto";

const EMAIL_DOMAIN = (process.env.EMPLOYEE_EMAIL_DOMAIN || "byse.local").replace(/^@/, "");

// Dia local da loja. sales.date é TIMESTAMP sem fuso, gravado em UTC.
const LOCAL_DAY = "((date AT TIME ZONE 'UTC') AT TIME ZONE 'America/Sao_Paulo')::date";
const TODAY = "(NOW() AT TIME ZONE 'America/Sao_Paulo')::date";

const onlyDigits = (value) => String(value || "").replace(/\D/g, "");
const cleanText = (value) => String(value || "").trim().replace(/\s+/g, " ");
const slug = (value) =>
  String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");

export function isValidCpf(value) {
  const cpf = onlyDigits(value);
  if (cpf.length !== 11 || /^(\d)\1{10}$/.test(cpf)) return false;
  const digit = (size) => {
    let sum = 0;
    for (let i = 0; i < size; i++) sum += Number(cpf[i]) * (size + 1 - i);
    const rest = (sum * 10) % 11;
    return rest === 10 ? 0 : rest;
  };
  return digit(9) === Number(cpf[9]) && digit(10) === Number(cpf[10]);
}

// Senha provisória aleatória, sem caracteres que se confundem (0/O, 1/l).
function temporaryPassword() {
  const alphabet = "abcdefghjkmnpqrstuvwxyz23456789";
  return Array.from({ length: 8 }, () => alphabet[crypto.randomInt(alphabet.length)]).join("");
}

async function generateEmail(db, firstName, lastName) {
  const first = slug(firstName.split(" ")[0]) || "usuario";
  const last = slug(lastName.split(" ").pop()) || "equipe";
  for (let n = 1; ; n++) {
    const email = `${first}.${last}${n > 1 ? n : ""}@${EMAIL_DOMAIN}`;
    const used = await db.query(
      "SELECT 1 FROM users WHERE email=$1 UNION SELECT 1 FROM employees WHERE email=$1",
      [email],
    );
    if (!used.rows.length) return email;
  }
}

function readEmployeeForm(body) {
  const data = {
    firstName: cleanText(body.firstName),
    lastName: cleanText(body.lastName),
    phone: onlyDigits(body.phone),
    cpf: onlyDigits(body.cpf),
    address: cleanText(body.address),
    commissionPct: Number(String(body.commissionPct ?? "0").replace(",", ".")),
  };
  if (!data.firstName || !data.lastName) return { error: "Informe nome e sobrenome." };
  if (data.phone.length < 10 || data.phone.length > 13) return { error: "Informe o telefone com DDD." };
  if (!isValidCpf(data.cpf)) return { error: "CPF inválido." };
  if (!data.address) return { error: "Informe o endereço." };
  if (!Number.isFinite(data.commissionPct) || data.commissionPct < 0 || data.commissionPct > 100) {
    return { error: "A comissão deve ficar entre 0 e 100%." };
  }
  return { data };
}

// Vendas de um funcionário: as marcadas com o id dele e, para registros
// antigos sem id, as que têm o nome dele como vendedor.
const OWN_SALES = "user_id=$1 AND (employee_id=$2 OR (employee_id IS NULL AND seller=$3))";

async function commissionSummary(pool, ownerId, employee, historyDays = 31) {
  const params = [ownerId, employee.id, employee.fullName, employee.commissionPct];
  // A porcentagem fica gravada na venda: mudar a comissão não altera o passado.
  const columns = `COUNT(*)::int AS count,
    COALESCE(SUM(total),0)::float AS total,
    COALESCE(SUM(ROUND(total * COALESCE(commission_pct,$4::numeric) / 100, 2)),0)::float AS commission`;

  const [today, month, days] = await Promise.all([
    pool.query(`SELECT ${columns} FROM sales WHERE ${OWN_SALES} AND ${LOCAL_DAY} = ${TODAY}`, params),
    pool.query(
      `SELECT ${columns} FROM sales WHERE ${OWN_SALES}
       AND date_trunc('month', ${LOCAL_DAY}) = date_trunc('month', ${TODAY})`,
      params,
    ),
    pool.query(
      `SELECT to_char(${LOCAL_DAY},'YYYY-MM-DD') AS day, ${columns} FROM sales
       WHERE ${OWN_SALES} AND ${LOCAL_DAY} > ${TODAY} - ${Math.floor(historyDays)}
       GROUP BY 1 ORDER BY 1 DESC`,
      params,
    ),
  ]);

  return { commissionPct: employee.commissionPct, today: today.rows[0], month: month.rows[0], days: days.rows };
}

const SELECT_EMPLOYEE = `
  SELECT e.*, COALESCE(s.commission_pct, 0)::float AS commission_pct
  FROM employees e
  LEFT JOIN sellers s ON s.id = e.seller_id AND s.user_id = e.owner_id`;

export function toEmployee(row) {
  return {
    id: row.id,
    firstName: row.first_name,
    lastName: row.last_name,
    fullName: `${row.first_name} ${row.last_name}`,
    phone: row.phone,
    cpf: row.cpf,
    address: row.address,
    email: row.email,
    active: row.active,
    mustChangePassword: row.must_change_password,
    sellerId: row.seller_id,
    commissionPct: Number(row.commission_pct),
  };
}

export async function findEmployee(db, ownerId, employeeId) {
  const r = await db.query(`${SELECT_EMPLOYEE} WHERE e.owner_id=$1 AND e.id=$2`, [ownerId, employeeId]);
  return r.rows[0] ? toEmployee(r.rows[0]) : null;
}

export async function findEmployeeByName(db, ownerId, name) {
  const r = await db.query(
    `${SELECT_EMPLOYEE} WHERE e.owner_id=$1 AND lower(e.first_name || ' ' || e.last_name)=lower($2)`,
    [ownerId, cleanText(name)],
  );
  return r.rows[0] ? toEmployee(r.rows[0]) : null;
}

export default function registerTeamRoutes(app, { pool, authMiddleware }) {
  // Rotas de gestão: a lista de permissões já impede o funcionário de chegar aqui.
  const handle = (label, fn) => async (req, res) => {
    try {
      await fn(req, res);
    } catch (error) {
      console.error(`[${label}]`, error);
      res.status(500).json({ error: "Erro interno. Tente novamente." });
    }
  };

  app.get("/api/employees", authMiddleware, handle("EMPLOYEES", async (req, res) => {
    const r = await pool.query(`${SELECT_EMPLOYEE} WHERE e.owner_id=$1 ORDER BY e.first_name, e.last_name`, [req.user.id]);
    const list = await Promise.all(
      r.rows.map(async (row) => {
        const employee = toEmployee(row);
        const { today, month } = await commissionSummary(pool, req.user.id, employee, 1);
        return { ...employee, today, month };
      }),
    );
    res.json(list);
  }));

  app.post("/api/employees", authMiddleware, handle("EMPLOYEE CREATE", async (req, res) => {
    const { data, error } = readEmployeeForm(req.body || {});
    if (error) return res.status(400).json({ error });
    const fullName = `${data.firstName} ${data.lastName}`;
    const password = temporaryPassword();
    const hash = await bcrypt.hash(password, 12);
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(hashtext('employee_create'))");

      const duplicate = await client.query(
        "SELECT 1 FROM employees WHERE owner_id=$1 AND (cpf=$2 OR lower(first_name || ' ' || last_name)=lower($3))",
        [req.user.id, data.cpf, fullName],
      );
      if (duplicate.rows.length) {
        await client.query("ROLLBACK");
        return res.status(409).json({ error: "Já existe um funcionário com este CPF ou nome completo." });
      }

      // Reaproveita um vendedor com o mesmo nome para manter o histórico.
      const seller = await client.query(
        "SELECT id FROM sellers WHERE user_id=$1 AND lower(name)=lower($2) LIMIT 1",
        [req.user.id, fullName],
      );
      const sellerId = seller.rows[0]?.id || `sel_${crypto.randomUUID()}`;
      await client.query(
        `INSERT INTO sellers(id,user_id,name,commission_pct) VALUES($1,$2,$3,$4)
         ON CONFLICT (id,user_id) DO UPDATE SET name=$3, commission_pct=$4`,
        [sellerId, req.user.id, fullName, data.commissionPct],
      );

      const id = `emp_${crypto.randomUUID()}`;
      const email = await generateEmail(client, data.firstName, data.lastName);
      await client.query(
        `INSERT INTO employees(id,owner_id,first_name,last_name,phone,cpf,address,email,password,seller_id)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [id, req.user.id, data.firstName, data.lastName, data.phone, data.cpf, data.address, email, hash, sellerId],
      );
      await client.query("COMMIT");
      res.status(201).json({ employee: await findEmployee(pool, req.user.id, id), password });
    } catch (e) {
      await client.query("ROLLBACK");
      throw e;
    } finally {
      client.release();
    }
  }));

  app.put("/api/employees/:id", authMiddleware, handle("EMPLOYEE UPDATE", async (req, res) => {
    const current = await findEmployee(pool, req.user.id, req.params.id);
    if (!current) return res.status(404).json({ error: "Funcionário não encontrado." });
    const { data, error } = readEmployeeForm({ ...current, ...req.body });
    if (error) return res.status(400).json({ error });
    const active = req.body.active === undefined ? current.active : Boolean(req.body.active);
    const fullName = `${data.firstName} ${data.lastName}`;

    const duplicate = await pool.query(
      "SELECT 1 FROM employees WHERE owner_id=$1 AND id<>$4 AND (cpf=$2 OR lower(first_name || ' ' || last_name)=lower($3))",
      [req.user.id, data.cpf, fullName, current.id],
    );
    if (duplicate.rows.length) {
      return res.status(409).json({ error: "Já existe um funcionário com este CPF ou nome completo." });
    }

    // Vendas antigas identificadas só pelo nome passam a ter o id antes de um possível renome.
    await pool.query(
      "UPDATE sales SET employee_id=$2 WHERE user_id=$1 AND employee_id IS NULL AND seller=$3",
      [req.user.id, current.id, current.fullName],
    );
    await pool.query(
      `UPDATE employees SET first_name=$3,last_name=$4,phone=$5,cpf=$6,address=$7,active=$8
       WHERE owner_id=$1 AND id=$2`,
      [req.user.id, current.id, data.firstName, data.lastName, data.phone, data.cpf, data.address, active],
    );
    await pool.query("UPDATE sellers SET name=$3, commission_pct=$4 WHERE user_id=$1 AND id=$2", [
      req.user.id, current.sellerId, fullName, data.commissionPct,
    ]);
    res.json({ employee: await findEmployee(pool, req.user.id, current.id) });
  }));

  app.post("/api/employees/:id/reset-password", authMiddleware, handle("EMPLOYEE RESET", async (req, res) => {
    const password = temporaryPassword();
    const r = await pool.query(
      "UPDATE employees SET password=$3, must_change_password=TRUE WHERE owner_id=$1 AND id=$2 RETURNING email",
      [req.user.id, req.params.id, await bcrypt.hash(password, 12)],
    );
    if (!r.rows.length) return res.status(404).json({ error: "Funcionário não encontrado." });
    res.json({ email: r.rows[0].email, password });
  }));

  app.put("/api/me/password", authMiddleware, handle("PASSWORD", async (req, res) => {
    const password = String(req.body?.password || "");
    if (password.length < 6) return res.status(400).json({ error: "A senha precisa ter pelo menos 6 caracteres." });
    if (req.user.role !== "employee") return res.status(400).json({ error: "Disponível apenas para funcionários." });
    await pool.query(
      "UPDATE employees SET password=$3, must_change_password=FALSE WHERE owner_id=$1 AND id=$2",
      [req.user.id, req.user.employee.id, await bcrypt.hash(password, 12)],
    );
    res.json({ success: true });
  }));

  app.get("/api/commissions/me", authMiddleware, handle("COMMISSIONS", async (req, res) => {
    if (req.user.role !== "employee") return res.status(400).json({ error: "Disponível apenas para funcionários." });
    res.json(await commissionSummary(pool, req.user.id, req.user.employee));
  }));
}
