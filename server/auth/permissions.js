// Regras de acesso do funcionário.
// Tudo é BLOQUEADO por padrão: só passa o que estiver nesta lista.
// O dono da loja (patrão) não sofre nenhuma restrição.
const EMPLOYEE_ALLOWED = [
  ["GET", /^\/api\/me$/],
  ["GET", /^\/api\/brand$/],
  ["PUT", /^\/api\/me\/password$/],
  ["GET", /^\/api\/(products|produtos)$/],
  ["GET", /^\/api\/locais$/],
  ["GET", /^\/api\/(customers|clientes)$/],
  ["POST", /^\/api\/(customers|clientes)$/],
  ["GET", /^\/api\/sales$/],
  ["POST", /^\/api\/sales$/],
  ["GET", /^\/api\/(sellers|vendedores)$/],
  ["GET", /^\/api\/(pdv\/config|cashback-config)$/],
  ["POST", /^\/api\/fiados$/],
  ["POST", /^\/api\/whatsapp\/send-single$/],
  ["GET", /^\/api\/commissions\/me$/],
];

export function employeeCanAccess(method, path) {
  const cleanPath = String(path || "").replace(/\/+$/, "").toLowerCase();
  return EMPLOYEE_ALLOWED.some(
    ([allowedMethod, pattern]) => allowedMethod === method && pattern.test(cleanPath),
  );
}
