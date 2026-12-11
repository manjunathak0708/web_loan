// ==========================================================================
// UI Helpers: Theme, Toasts, Modals, Navigation Shell, Skeletons
// ==========================================================================

import { escapeHtml } from "./utils.js";

const THEME_KEY = "fincore_theme";

export function initTheme() {
  const saved = localStorage.getItem(THEME_KEY);
  const theme = saved === "dark" ? "dark" : "light";
  applyTheme(theme);

  document.querySelectorAll("[data-theme-toggle]").forEach((btn) => {
    btn.addEventListener("click", toggleTheme);
  });
}

export function applyTheme(theme) {
  document.documentElement.setAttribute("data-theme", theme);
  localStorage.setItem(THEME_KEY, theme);
  updateThemeButtons(theme);
}

export function toggleTheme() {
  const current = document.documentElement.getAttribute("data-theme") || "light";
  const next = current === "dark" ? "light" : "dark";
  applyTheme(next);
}

function updateThemeButtons(theme) {
  const isDark = theme === "dark";
  document.querySelectorAll("[data-theme-toggle]").forEach((btn) => {
    btn.setAttribute(
      "aria-label",
      isDark ? "Switch to light mode" : "Switch to dark mode"
    );
    btn.title = isDark ? "Switch to light mode" : "Switch to dark mode";
    const iconEl = btn.querySelector("[data-theme-icon]");
    const labelEl = btn.querySelector("[data-theme-label]");
    if (iconEl) {
      iconEl.innerHTML = isDark
        ? `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.93 4.93l1.41 1.41m11.32 11.32 1.41 1.41M2 12h2m16 0h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>`
        : `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>`;
    }
    if (labelEl) {
      labelEl.textContent = isDark ? "Light Mode" : "Dark Mode";
    }
  });
}

// ==========================================================================
// Toast Notifications
// ==========================================================================
function ensureToastContainer() {
  let container = document.getElementById("toast-container");
  if (!container) {
    container = document.createElement("div");
    container.id = "toast-container";
    container.className = "toast-container";
    container.setAttribute("aria-live", "polite");
    document.body.appendChild(container);
  }
  return container;
}

export function showToast(message, type = "info", duration = 4000) {
  const container = ensureToastContainer();
  const toast = document.createElement("div");
  toast.className = `toast toast-${type}`;
  toast.innerHTML = `
    <div>${escapeHtml(message)}</div>
    <button type="button" class="toast-close" aria-label="Dismiss">&times;</button>
  `;

  const removeToast = () => {
    toast.classList.add("toast-leaving");
    setTimeout(() => toast.remove(), 220);
  };

  toast.querySelector(".toast-close").addEventListener("click", removeToast);
  container.appendChild(toast);

  if (duration > 0) {
    setTimeout(removeToast, duration);
  }
}

// ==========================================================================
// Modal Management
// ==========================================================================
export function openModal(modalId) {
  const el = document.getElementById(modalId);
  if (!el) return;
  el.classList.add("open");
  el.setAttribute("aria-hidden", "false");
  document.body.style.overflow = "hidden";
}

export function closeModal(modalId) {
  const el = document.getElementById(modalId);
  if (!el) return;
  el.classList.remove("open");
  el.setAttribute("aria-hidden", "true");
  if (!document.querySelector(".modal-backdrop.open")) {
    document.body.style.overflow = "";
  }
}

export function initModalDismiss() {
  document.querySelectorAll(".modal-backdrop").forEach((backdrop) => {
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) {
        closeModal(backdrop.id);
      }
    });
  });

  document.querySelectorAll("[data-close-modal]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.getAttribute("data-close-modal");
      if (id) closeModal(id);
    });
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      const openBackdrop = document.querySelector(".modal-backdrop.open");
      if (openBackdrop) closeModal(openBackdrop.id);
    }
  });
}

// ==========================================================================
// Button Loading State
// ==========================================================================
export function setButtonLoading(btn, isLoading, loadingText = "Saving...") {
  if (!btn) return;
  if (isLoading) {
    if (!btn.dataset.originalHtml) {
      btn.dataset.originalHtml = btn.innerHTML;
    }
    btn.disabled = true;
    btn.innerHTML = `<span class="spinner" aria-hidden="true"></span><span>${escapeHtml(loadingText)}</span>`;
  } else {
    btn.disabled = false;
    if (btn.dataset.originalHtml) {
      btn.innerHTML = btn.dataset.originalHtml;
      delete btn.dataset.originalHtml;
    }
  }
}

// ==========================================================================
// Shared Authenticated App Shell
// ==========================================================================
export function initAppShell({ activeNav, user, profile, onLogout }) {
  initTheme();
  initModalDismiss();

  // Active nav highlighting
  document.querySelectorAll(".sidebar-nav .nav-link").forEach((link) => {
    const key = link.getAttribute("data-nav");
    link.classList.toggle("active", key === activeNav);
  });

  // Mobile sidebar drawer toggle
  const sidebar = document.getElementById("app-sidebar");
  const backdrop = document.getElementById("sidebar-backdrop");
  const toggleBtn = document.getElementById("menu-toggle-btn");

  const closeSidebar = () => {
    sidebar?.classList.remove("open");
    backdrop?.classList.remove("open");
  };

  toggleBtn?.addEventListener("click", () => {
    sidebar?.classList.toggle("open");
    backdrop?.classList.toggle("open");
  });

  backdrop?.addEventListener("click", closeSidebar);

  // User display in topbar
  const displayName =
    profile?.full_name?.trim() ||
    user?.user_metadata?.full_name ||
    user?.email?.split("@")[0] ||
    "User";
  const initials = displayName
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() || "")
    .join("");

  const userNameEl = document.getElementById("topbar-user-name");
  const userAvatarEl = document.getElementById("topbar-user-avatar");
  if (userNameEl) userNameEl.textContent = displayName;
  if (userAvatarEl) userAvatarEl.textContent = initials || "U";

  // Logout bindings
  document.querySelectorAll("[data-logout-btn]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (typeof onLogout === "function") {
        await onLogout(btn);
      }
    });
  });
}

// ==========================================================================
// Table Skeleton & Empty State Renderers
// ==========================================================================
export function renderTableSkeleton(tbody, cols = 6, rows = 5) {
  if (!tbody) return;
  const cells = Array.from({ length: cols })
    .map(() => `<td><span class="skeleton skeleton-text"></span></td>`)
    .join("");
  tbody.innerHTML = Array.from({ length: rows })
    .map(() => `<tr>${cells}</tr>`)
    .join("");
}

export function renderEmptyState(container, { title, message, actionHtml = "" }) {
  if (!container) return;
  container.innerHTML = `
    <div class="empty-state">
      <div class="empty-state-icon">
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
          <polyline points="14 2 14 8 20 8"/>
          <line x1="9" y1="15" x2="15" y2="15"/>
        </svg>
      </div>
      <h3>${escapeHtml(title)}</h3>
      <p>${escapeHtml(message)}</p>
      ${actionHtml}
    </div>
  `;
}
