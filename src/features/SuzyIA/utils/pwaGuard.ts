// Remove o botão flutuante "Instalar aplicativo" para que apenas o botão da Suzy IA apareça.
//
// Faz duas coisas:
//  1) Intercepta o evento `beforeinstallprompt` antes de qualquer outro listener,
//     impedindo que o navegador mostre o aviso nativo e que um botão customizado
//     receba o evento de instalação.
//  2) Esconde qualquer botão/elemento FLUTUANTE (position: fixed/sticky) com texto
//     de "instalar app / adicionar à tela inicial". Links de instalação dentro de
//     páginas normais (ex.: página de ajuda) não são afetados.
//
// Basta importar uma vez (já é importado por SuzyFloatingButton).

const INSTALL_TEXT =
  /(instal(ar|e|a)|baix(ar|e)|adicionar|add)\s+(o\s+|a\s+|ao\s+|na\s+|à\s+)?(app|aplicativo|aplicação|tela\s+(de\s+)?in[ií]cio|tela\s+inicial|home\s*screen)|install\s+(the\s+)?(app|application)|instalar\s+(byse|pwa)/i;

const CANDIDATES =
  "button, a, [role='button'], [class*='install' i], [id*='install' i], [class*='pwa' i], [id*='pwa' i], [data-install], [data-pwa]";

const MAX_FLOATING_W = 420;
const MAX_FLOATING_H = 260;

let started = false;

const isSuzy = (el: Element) => Boolean(el.closest("[class*='suzy-']"));

function fixedAncestor(el: HTMLElement): HTMLElement | null {
  let node: HTMLElement | null = el;
  while (node && node !== document.body) {
    const pos = getComputedStyle(node).position;
    if (pos === "fixed" || pos === "sticky") return node;
    node = node.parentElement;
  }
  return null;
}

function looksLikeInstall(el: HTMLElement): boolean {
  const text = (el.textContent || "").trim();
  const label = `${el.getAttribute("aria-label") || ""} ${el.getAttribute("title") || ""}`;
  const attrs = `${el.id} ${typeof el.className === "string" ? el.className : ""}`;
  if (text.length <= 90 && INSTALL_TEXT.test(text)) return true;
  if (INSTALL_TEXT.test(label)) return true;
  return /install|pwa/i.test(attrs) && text.length <= 90 && /instal|app|baix/i.test(text + label);
}

function sweep() {
  document.querySelectorAll<HTMLElement>(CANDIDATES).forEach((el) => {
    if (el.dataset.suzyHidden === "1" || isSuzy(el) || !looksLikeInstall(el)) return;

    const floating = fixedAncestor(el);
    if (!floating) return; // não é flutuante: deixa como está

    const rect = floating.getBoundingClientRect();
    const target =
      rect.width <= MAX_FLOATING_W && rect.height <= MAX_FLOATING_H ? floating : el;

    target.dataset.suzyHidden = "1";
    target.style.setProperty("display", "none", "important");
    el.dataset.suzyHidden = "1";
  });
}

export function disableInstallPrompt() {
  if (started || typeof window === "undefined" || typeof document === "undefined") return;
  started = true;

  // Em fase de captura e com stopImmediatePropagation: roda antes dos listeners do app.
  window.addEventListener(
    "beforeinstallprompt",
    (event) => {
      event.preventDefault();
      event.stopImmediatePropagation();
    },
    true,
  );

  let scheduled = false;
  const schedule = () => {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      try {
        sweep();
      } catch {
        /* nunca quebra a aplicação */
      }
    });
  };

  const start = () => {
    schedule();
    new MutationObserver(schedule).observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["class", "style"],
    });
    window.addEventListener("resize", schedule);
  };

  if (document.body) start();
  else document.addEventListener("DOMContentLoaded", start, { once: true });
}

disableInstallPrompt();
