// ==========================================================================
// Dashboard Controller
// ==========================================================================

import { supabase } from "./supabaseClient.js";
import { requireAuth, signOut } from "./auth.js";
import { initAppShell, renderEmptyState, showToast } from "./ui.js";
import {
  animateCounter,
  escapeHtml,
  formatCurrency,
  formatDate,
  formatError,
  getEffectiveLoanStatus,
  statusBadgeHtml,
} from "./utils.js";

let cashflowChart = null;

async function initDashboard() {
  const auth = await requireAuth();
  if (!auth) return;

  initAppShell({
    activeNav: "dashboard",
    user: auth.user,
    profile: auth.profile,
    onLogout: signOut,
  });

  await loadDashboardData();

  // Re-render chart colors when theme changes
  document.querySelectorAll("[data-theme-toggle]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (cashflowChart) {
        updateChartTheme(cashflowChart);
      }
    });
  });
}

async function loadDashboardData() {
  try {
    const [customersRes, appsRes, loansRes, paymentsRes] = await Promise.all([
      supabase.from("customers").select("id", { count: "exact", head: true }),
      supabase
        .from("loan_applications")
        .select("id, application_number, loan_type, amount, status, created_at, customers(full_name)")
        .order("created_at", { ascending: false }),
      supabase
        .from("loans")
        .select("id, loan_number, loan_type, principal_amount, total_paid, outstanding_balance, disbursed_date, next_due_date, status, created_at, customers(full_name)")
        .order("created_at", { ascending: false }),
      supabase
        .from("payments")
        .select("id, payment_number, amount, payment_date, payment_method, created_at, customers(full_name)")
        .order("created_at", { ascending: false }),
    ]);

    if (customersRes.error) throw customersRes.error;
    if (appsRes.error) throw appsRes.error;
    if (loansRes.error) throw loansRes.error;
    if (paymentsRes.error) throw paymentsRes.error;

    const totalCustomers = customersRes.count || 0;
    const apps = appsRes.data || [];
    const loans = loansRes.data || [];
    const payments = paymentsRes.data || [];

    const pendingApps = apps.filter((a) => a.status === "Pending").length;
    let activeLoans = 0;
    let overdueLoans = 0;
    let totalDisbursed = 0;

    loans.forEach((loan) => {
      totalDisbursed += Number(loan.principal_amount) || 0;
      const eff = getEffectiveLoanStatus(loan);
      if (eff === "Active") activeLoans += 1;
      if (eff === "Overdue") {
        activeLoans += 1;
        overdueLoans += 1;
      }
    });

    const totalRepaid = payments.reduce((sum, p) => sum + (Number(p.amount) || 0), 0);

    animateCounter(document.getElementById("stat-customers"), totalCustomers);
    animateCounter(document.getElementById("stat-active-loans"), activeLoans);
    animateCounter(document.getElementById("stat-pending-apps"), pendingApps);
    animateCounter(document.getElementById("stat-disbursed"), totalDisbursed, { isCurrency: true });
    animateCounter(document.getElementById("stat-repaid"), totalRepaid, { isCurrency: true });
    animateCounter(document.getElementById("stat-overdue"), overdueLoans);

    const activeMeta = document.getElementById("stat-active-meta");
    if (activeMeta) {
      const closedCount = loans.filter((l) => getEffectiveLoanStatus(l) === "Closed").length;
      activeMeta.textContent = `${closedCount} closed loan${closedCount === 1 ? "" : "s"}`;
    }

    const overdueMeta = document.getElementById("stat-overdue-meta");
    if (overdueMeta) {
      overdueMeta.textContent =
        overdueLoans > 0
          ? `${overdueLoans} loan${overdueLoans === 1 ? "" : "s"} require attention`
          : "All active schedules on track";
    }

    renderCashflowChart(loans, payments);
    renderRecentActivity(apps, loans, payments);
  } catch (err) {
    showToast(formatError(err, "Failed to load dashboard analytics."), "error");
  }
}

function getLastMonths(count = 6) {
  const months = [];
  const now = new Date();
  for (let i = count - 1; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    const label = d.toLocaleDateString("en-US", { month: "short", year: "2-digit" });
    months.push({ key, label });
  }
  return months;
}

function renderCashflowChart(loans, payments) {
  const canvas = document.getElementById("cashflow-chart");
  if (!canvas || typeof window.Chart === "undefined") return;

  const months = getLastMonths(6);
  const disbursedMap = Object.fromEntries(months.map((m) => [m.key, 0]));
  const repaidMap = Object.fromEntries(months.map((m) => [m.key, 0]));

  loans.forEach((l) => {
    const key = (l.disbursed_date || "").slice(0, 7);
    if (key in disbursedMap) {
      disbursedMap[key] += Number(l.principal_amount) || 0;
    }
  });

  payments.forEach((p) => {
    const key = (p.payment_date || "").slice(0, 7);
    if (key in repaidMap) {
      repaidMap[key] += Number(p.amount) || 0;
    }
  });

  const isDark = document.documentElement.getAttribute("data-theme") === "dark";
  const textColor = isDark ? "#94a3b8" : "#64748b";
  const gridColor = isDark ? "rgba(148, 163, 184, 0.12)" : "rgba(15, 23, 42, 0.06)";

  if (cashflowChart) cashflowChart.destroy();

  cashflowChart = new window.Chart(canvas, {
    type: "bar",
    data: {
      labels: months.map((m) => m.label),
      datasets: [
        {
          label: "Disbursed",
          data: months.map((m) => disbursedMap[m.key]),
          backgroundColor: "#2563eb",
          borderRadius: 6,
          barPercentage: 0.65,
        },
        {
          label: "Repaid",
          data: months.map((m) => repaidMap[m.key]),
          backgroundColor: "#10b981",
          borderRadius: 6,
          barPercentage: 0.65,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: {
          position: "top",
          align: "end",
          labels: { color: textColor, usePointStyle: true, boxWidth: 8 },
        },
        tooltip: {
          callbacks: {
            label: (ctx) => `${ctx.dataset.label}: ${formatCurrency(ctx.parsed.y)}`,
          },
        },
      },
      scales: {
        x: {
          grid: { display: false },
          ticks: { color: textColor },
        },
        y: {
          beginAtZero: true,
          grid: { color: gridColor },
          ticks: {
            color: textColor,
            callback: (val) => "$" + Number(val).toLocaleString(),
          },
        },
      },
    },
  });
}

function updateChartTheme(chart) {
  const isDark = document.documentElement.getAttribute("data-theme") === "dark";
  const textColor = isDark ? "#94a3b8" : "#64748b";
  const gridColor = isDark ? "rgba(148, 163, 184, 0.12)" : "rgba(15, 23, 42, 0.06)";
  chart.options.plugins.legend.labels.color = textColor;
  chart.options.scales.x.ticks.color = textColor;
  chart.options.scales.y.ticks.color = textColor;
  chart.options.scales.y.grid.color = gridColor;
  chart.update();
}

function renderRecentActivity(apps, loans, payments) {
  const container = document.getElementById("recent-activity-list");
  if (!container) return;

  const events = [
    ...payments.slice(0, 5).map((p) => ({
      ts: p.created_at,
      dot: "success",
      title: `Payment from ${p.customers?.full_name || "Customer"}`,
      meta: `${p.payment_number} · ${p.payment_method} · ${formatDate(p.payment_date)}`,
      amount: `+${formatCurrency(p.amount)}`,
      badge: statusBadgeHtml("Paid"),
    })),
    ...loans.slice(0, 5).map((l) => ({
      ts: l.created_at,
      dot: getEffectiveLoanStatus(l) === "Overdue" ? "danger" : "info",
      title: `Loan disbursed to ${l.customers?.full_name || "Customer"}`,
      meta: `${l.loan_number} · ${l.loan_type} · ${formatDate(l.disbursed_date)}`,
      amount: formatCurrency(l.principal_amount),
      badge: statusBadgeHtml(getEffectiveLoanStatus(l)),
    })),
    ...apps.slice(0, 5).map((a) => ({
      ts: a.created_at,
      dot: a.status === "Pending" ? "warning" : a.status === "Approved" ? "success" : "danger",
      title: `Application by ${a.customers?.full_name || "Customer"}`,
      meta: `${a.application_number} · ${a.loan_type} · ${formatDate(a.created_at)}`,
      amount: formatCurrency(a.amount),
      badge: statusBadgeHtml(a.status),
    })),
  ]
    .sort((a, b) => new Date(b.ts) - new Date(a.ts))
    .slice(0, 7);

  if (events.length === 0) {
    renderEmptyState(container, {
      title: "No activity yet",
      message: "Start by adding customers and submitting loan applications.",
      actionHtml: `<a href="customers.html" class="btn btn-primary btn-sm">Add Customer</a>`,
    });
    return;
  }

  container.innerHTML = events
    .map(
      (ev) => `
      <div class="activity-item">
        <div class="activity-main">
          <span class="activity-dot ${escapeHtml(ev.dot)}"></span>
          <div>
            <div class="activity-title">${escapeHtml(ev.title)}</div>
            <div class="activity-meta">${escapeHtml(ev.meta)}</div>
          </div>
        </div>
        <div style="text-align:right;">
          <div class="activity-amount">${escapeHtml(ev.amount)}</div>
          <div style="margin-top:4px;">${ev.badge}</div>
        </div>
      </div>
    `
    )
    .join("");
}

initDashboard();
