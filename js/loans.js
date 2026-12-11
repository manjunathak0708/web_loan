// ==========================================================================
// Loans List & Loan Detail (Full EMI Schedule) Controller
// ==========================================================================

import { supabase } from "./supabaseClient.js";
import { requireAuth, signOut } from "./auth.js";
import {
  initAppShell,
  renderEmptyState,
  renderTableSkeleton,
  showToast,
} from "./ui.js";
import {
  escapeHtml,
  exportToCSV,
  formatCurrency,
  formatDate,
  formatError,
  generateAmortizationSchedule,
  getEffectiveLoanStatus,
  statusBadgeHtml,
} from "./utils.js";

let allLoans = [];
let filteredLoans = [];

async function initLoansModule() {
  const auth = await requireAuth();
  if (!auth) return;

  initAppShell({
    activeNav: "loans",
    user: auth.user,
    profile: auth.profile,
    onLogout: signOut,
  });

  if (document.getElementById("loan-detail-root")) {
    await initLoanDetailView();
  } else {
    bindListEvents();
    await fetchLoans();
  }
}

function bindListEvents() {
  document.getElementById("loan-search")?.addEventListener("input", renderLoansTable);
  document.getElementById("loan-status-filter")?.addEventListener("change", renderLoansTable);

  document.getElementById("export-loans-btn")?.addEventListener("click", () => {
    if (filteredLoans.length === 0) {
      showToast("No loans to export.", "warning");
      return;
    }
    const headers = [
      "Loan Number",
      "Customer",
      "Loan Type",
      "Principal",
      "Interest Rate (%)",
      "Tenure (Months)",
      "Monthly EMI",
      "Total Payable",
      "Total Paid",
      "Outstanding Balance",
      "Disbursed Date",
      "Next Due Date",
      "Status",
    ];
    const rows = filteredLoans.map((l) => [
      l.loan_number,
      l.customers?.full_name || "",
      l.loan_type,
      l.principal_amount,
      l.interest_rate,
      l.tenure_months,
      l.emi_amount,
      l.total_payable,
      l.total_paid,
      l.outstanding_balance,
      l.disbursed_date,
      l.next_due_date || "",
      getEffectiveLoanStatus(l),
    ]);
    exportToCSV("loans-export.csv", headers, rows);
    showToast("Loans exported to CSV.", "success");
  });
}

async function fetchLoans() {
  const tbody = document.getElementById("loans-tbody");
  renderTableSkeleton(tbody, 9, 5);

  try {
    const { data, error } = await supabase
      .from("loans")
      .select("*, customers(id, full_name, email, phone)")
      .order("created_at", { ascending: false });

    if (error) throw error;
    allLoans = data || [];
    renderLoansTable();
  } catch (err) {
    showToast(formatError(err, "Failed to load loans."), "error");
  }
}

function renderLoansTable() {
  const container = document.getElementById("loans-table-container");
  const query = (document.getElementById("loan-search")?.value || "").trim().toLowerCase();
  const statusFilter = document.getElementById("loan-status-filter")?.value || "";

  filteredLoans = allLoans.filter((l) => {
    const effStatus = getEffectiveLoanStatus(l);
    const custName = (l.customers?.full_name || "").toLowerCase();
    const matchesQuery =
      !query ||
      l.loan_number.toLowerCase().includes(query) ||
      custName.includes(query) ||
      l.loan_type.toLowerCase().includes(query);
    const matchesStatus = !statusFilter || effStatus === statusFilter;
    return matchesQuery && matchesStatus;
  });

  const countLabel = document.getElementById("loan-count-label");
  if (countLabel) {
    countLabel.textContent = `${filteredLoans.length} loan${filteredLoans.length === 1 ? "" : "s"}`;
  }

  if (filteredLoans.length === 0) {
    container.innerHTML = `<div id="loans-empty-slot"></div>`;
    renderEmptyState(document.getElementById("loans-empty-slot"), {
      title: allLoans.length === 0 ? "No issued loans yet" : "No matching loans",
      message:
        allLoans.length === 0
          ? "Approve a pending loan application to disburse a new loan."
          : "Try adjusting your search or status filter.",
      actionHtml:
        allLoans.length === 0
          ? `<a href="applications.html" class="btn btn-primary btn-sm">Go to Applications</a>`
          : "",
    });
    return;
  }

  container.innerHTML = `
    <table class="data-table">
      <thead>
        <tr>
          <th>Loan #</th>
          <th>Customer</th>
          <th>Type</th>
          <th>Principal</th>
          <th>Outstanding</th>
          <th>Next Due Date</th>
          <th>Repayment Progress</th>
          <th>Status</th>
          <th>Actions</th>
        </tr>
      </thead>
      <tbody id="loans-tbody">
        ${filteredLoans
          .map((l) => {
            const effStatus = getEffectiveLoanStatus(l);
            const totalPayable = Number(l.total_payable) || 1;
            const totalPaid = Number(l.total_paid) || 0;
            const pct = Math.min(100, Math.round((totalPaid / totalPayable) * 100));
            const fillClass =
              effStatus === "Closed"
                ? "success"
                : effStatus === "Overdue"
                ? "danger"
                : "";

            return `
              <tr class="${effStatus === "Overdue" ? "row-overdue" : ""}">
                <td>
                  <div class="cell-primary">${escapeHtml(l.loan_number)}</div>
                  <div class="cell-secondary">EMI: ${formatCurrency(l.emi_amount)}/mo</div>
                </td>
                <td>
                  <div class="cell-primary">${escapeHtml(l.customers?.full_name || "Unknown")}</div>
                  <div class="cell-secondary">${escapeHtml(l.customers?.email || "")}</div>
                </td>
                <td>${escapeHtml(l.loan_type)}</td>
                <td class="cell-primary">${formatCurrency(l.principal_amount)}</td>
                <td class="cell-primary">${formatCurrency(l.outstanding_balance)}</td>
                <td>${effStatus === "Closed" ? "Completed" : formatDate(l.next_due_date)}</td>
                <td>
                  <div class="progress-wrap">
                    <div class="progress-track">
                      <div class="progress-fill ${fillClass}" style="width:${pct}%"></div>
                    </div>
                    <div class="progress-label">
                      <span>${formatCurrency(totalPaid)}</span>
                      <span>${pct}%</span>
                    </div>
                  </div>
                </td>
                <td>${statusBadgeHtml(effStatus)}</td>
                <td>
                  <div class="table-actions">
                    <a href="loan-detail.html?id=${encodeURIComponent(l.id)}" class="btn btn-secondary btn-sm">View Schedule</a>
                    ${
                      effStatus !== "Closed"
                        ? `<a href="payments.html?loan=${encodeURIComponent(l.id)}" class="btn btn-primary btn-sm">Pay</a>`
                        : ""
                    }
                  </div>
                </td>
              </tr>
            `;
          })
          .join("")}
      </tbody>
    </table>
  `;
}

// ==========================================================================
// Loan Detail Page (Full EMI Schedule & Payment Ledger)
// ==========================================================================
async function initLoanDetailView() {
  const root = document.getElementById("loan-detail-root");
  const params = new URLSearchParams(window.location.search);
  const loanId = params.get("id");

  if (!loanId) {
    renderEmptyState(root, {
      title: "No loan selected",
      message: "Select a loan from the loans directory to view its EMI schedule.",
      actionHtml: `<a href="loans.html" class="btn btn-primary btn-sm">Back to Loans</a>`,
    });
    return;
  }

  try {
    const [loanRes, paymentsRes] = await Promise.all([
      supabase
        .from("loans")
        .select("*, customers(id, full_name, email, phone, id_number)")
        .eq("id", loanId)
        .maybeSingle(),
      supabase
        .from("payments")
        .select("*")
        .eq("loan_id", loanId)
        .order("payment_date", { ascending: false }),
    ]);

    if (loanRes.error) throw loanRes.error;
    if (paymentsRes.error) throw paymentsRes.error;

    const loan = loanRes.data;
    if (!loan) {
      renderEmptyState(root, {
        title: "Loan not found",
        message: "The requested loan record does not exist or could not be accessed.",
        actionHtml: `<a href="loans.html" class="btn btn-primary btn-sm">Back to Loans</a>`,
      });
      return;
    }

    const payments = paymentsRes.data || [];
    const schedule = generateAmortizationSchedule(loan);
    const effStatus = getEffectiveLoanStatus(loan);
    const totalPayable = Number(loan.total_payable) || 1;
    const totalPaid = Number(loan.total_paid) || 0;
    const pct = Math.min(100, Math.round((totalPaid / totalPayable) * 100));
    const overdueCount = schedule.filter((row) => row.status === "Overdue").length;

    root.innerHTML = `
      <div class="page-header">
        <div>
          <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;">
            <h1>${escapeHtml(loan.loan_number)}</h1>
            ${statusBadgeHtml(effStatus)}
          </div>
          <p class="page-subtitle">
            Borrower: <strong>${escapeHtml(loan.customers?.full_name || "Unknown")}</strong> · ${escapeHtml(loan.loan_type)}
          </p>
        </div>
        <div class="page-header-actions">
          <a href="loans.html" class="btn btn-secondary">Back to Loans</a>
          ${
            effStatus !== "Closed"
              ? `<a href="payments.html?loan=${encodeURIComponent(loan.id)}" class="btn btn-primary">Record Payment</a>`
              : ""
          }
        </div>
      </div>

      <div class="card card-padded" style="margin-bottom:20px;">
        <div class="detail-grid" style="margin-bottom:20px;">
          <div><div class="detail-item-label">Borrower Email</div><div class="detail-item-value">${escapeHtml(loan.customers?.email || "—")}</div></div>
          <div><div class="detail-item-label">Borrower Phone</div><div class="detail-item-value">${escapeHtml(loan.customers?.phone || "—")}</div></div>
          <div><div class="detail-item-label">Principal Amount</div><div class="detail-item-value">${formatCurrency(loan.principal_amount)}</div></div>
          <div><div class="detail-item-label">Interest Rate</div><div class="detail-item-value">${Number(loan.interest_rate)}% p.a.</div></div>
          <div><div class="detail-item-label">Tenure</div><div class="detail-item-value">${loan.tenure_months} months</div></div>
          <div><div class="detail-item-label">Monthly EMI</div><div class="detail-item-value">${formatCurrency(loan.emi_amount)}</div></div>
          <div><div class="detail-item-label">Total Payable</div><div class="detail-item-value">${formatCurrency(loan.total_payable)}</div></div>
          <div><div class="detail-item-label">Total Repaid</div><div class="detail-item-value" style="color:var(--success);">${formatCurrency(loan.total_paid)}</div></div>
          <div><div class="detail-item-label">Outstanding Balance</div><div class="detail-item-value" style="color:${effStatus === "Overdue" ? "var(--danger)" : "var(--text-primary)"};">${formatCurrency(loan.outstanding_balance)}</div></div>
          <div><div class="detail-item-label">Disbursed Date</div><div class="detail-item-value">${formatDate(loan.disbursed_date)}</div></div>
          <div><div class="detail-item-label">Next Due Date</div><div class="detail-item-value">${effStatus === "Closed" ? "Paid in full" : formatDate(loan.next_due_date)}</div></div>
          <div><div class="detail-item-label">Overdue Installments</div><div class="detail-item-value" style="color:${overdueCount > 0 ? "var(--danger)" : "var(--text-primary)"};">${overdueCount}</div></div>
        </div>

        <div class="progress-wrap">
          <div class="progress-label">
            <span>Repayment Progress (${formatCurrency(totalPaid)} of ${formatCurrency(totalPayable)})</span>
            <strong>${pct}%</strong>
          </div>
          <div class="progress-track">
            <div class="progress-fill ${effStatus === "Closed" ? "success" : effStatus === "Overdue" ? "danger" : ""}" style="width:${pct}%"></div>
          </div>
        </div>
      </div>

      <div class="card" style="margin-bottom:20px;">
        <div class="card-header">
          <div>
            <h2 class="card-title">Full EMI Amortization Schedule</h2>
            <div class="cell-secondary">${schedule.length} monthly installments · overdue installments are highlighted</div>
          </div>
        </div>
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>#</th>
                <th>Due Date</th>
                <th>Opening Balance</th>
                <th>EMI</th>
                <th>Principal</th>
                <th>Interest</th>
                <th>Closing Balance</th>
                <th>Paid</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              ${schedule
                .map(
                  (row) => `
                <tr class="${row.status === "Overdue" ? "row-overdue" : ""}">
                  <td class="cell-primary">${row.installmentNumber}</td>
                  <td>${formatDate(row.dueDate)}</td>
                  <td>${formatCurrency(row.openingBalance)}</td>
                  <td class="cell-primary">${formatCurrency(row.emi)}</td>
                  <td>${formatCurrency(row.principal)}</td>
                  <td>${formatCurrency(row.interest)}</td>
                  <td>${formatCurrency(row.closingBalance)}</td>
                  <td>${formatCurrency(row.paidAmount)}</td>
                  <td>${statusBadgeHtml(row.status)}</td>
                </tr>
              `
                )
                .join("")}
            </tbody>
          </table>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Recorded Payments (${payments.length})</h2>
            <div class="cell-secondary">Transactions applied toward this loan</div>
          </div>
        </div>
        <div class="table-wrap">
          ${
            payments.length === 0
              ? `<div style="padding:24px;color:var(--text-muted);font-size:0.9rem;">No payments have been recorded for this loan yet.</div>`
              : `
                <table class="data-table">
                  <thead>
                    <tr>
                      <th>Payment #</th>
                      <th>Date</th>
                      <th>Method</th>
                      <th>Reference</th>
                      <th>Amount</th>
                      <th>Notes</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${payments
                      .map(
                        (p) => `
                      <tr>
                        <td class="cell-primary">${escapeHtml(p.payment_number)}</td>
                        <td>${formatDate(p.payment_date)}</td>
                        <td>${escapeHtml(p.payment_method)}</td>
                        <td>${escapeHtml(p.reference_number)}</td>
                        <td class="cell-primary" style="color:var(--success);">${formatCurrency(p.amount)}</td>
                        <td>${escapeHtml(p.notes || "—")}</td>
                      </tr>
                    `
                      )
                      .join("")}
                  </tbody>
                </table>
              `
          }
        </div>
      </div>
    `;
  } catch (err) {
    showToast(formatError(err, "Failed to load loan schedule."), "error");
    renderEmptyState(root, {
      title: "Unable to load loan details",
      message: formatError(err),
      actionHtml: `<a href="loans.html" class="btn btn-primary btn-sm">Back to Loans</a>`,
    });
  }
}

initLoansModule();
