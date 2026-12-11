// ==========================================================================
// Payments & Overdue Installments Controller
// ==========================================================================

import { supabase } from "./supabaseClient.js";
import { requireAuth, signOut } from "./auth.js";
import {
  closeModal,
  initAppShell,
  openModal,
  renderEmptyState,
  renderTableSkeleton,
  setButtonLoading,
  showToast,
} from "./ui.js";
import {
  clearFormErrors,
  escapeHtml,
  exportToCSV,
  formatCurrency,
  formatDate,
  formatError,
  generateAmortizationSchedule,
  getEffectiveLoanStatus,
  round2,
  setFieldError,
  todayISO,
} from "./utils.js";

let allLoans = [];
let allPayments = [];
let filteredPayments = [];

async function initPaymentsPage() {
  const auth = await requireAuth();
  if (!auth) return;

  initAppShell({
    activeNav: "payments",
    user: auth.user,
    profile: auth.profile,
    onLogout: signOut,
  });

  bindEvents();
  await loadData();

  const params = new URLSearchParams(window.location.search);
  const preselectedLoan = params.get("loan");
  if (preselectedLoan) {
    openPaymentModal(preselectedLoan);
  }
}

function bindEvents() {
  document.getElementById("record-payment-btn")?.addEventListener("click", () => {
    openPaymentModal();
  });

  document.getElementById("pay-loan")?.addEventListener("change", (e) => {
    updateLoanSelectionHint(e.target.value);
  });

  document.getElementById("payment-form")?.addEventListener("submit", handleRecordPayment);

  ["payment-search", "method-filter", "date-from-filter", "date-to-filter"].forEach((id) => {
    const evt = id === "payment-search" ? "input" : "change";
    document.getElementById(id)?.addEventListener(evt, renderPaymentsTable);
  });

  document.getElementById("export-payments-btn")?.addEventListener("click", () => {
    if (filteredPayments.length === 0) {
      showToast("No payments to export.", "warning");
      return;
    }
    const headers = [
      "Payment Number",
      "Loan Number",
      "Customer",
      "Payment Date",
      "Method",
      "Reference Number",
      "Amount",
      "Notes",
    ];
    const rows = filteredPayments.map((p) => [
      p.payment_number,
      p.loans?.loan_number || "",
      p.customers?.full_name || "",
      p.payment_date,
      p.payment_method,
      p.reference_number,
      p.amount,
      p.notes || "",
    ]);
    exportToCSV("payments-export.csv", headers, rows);
    showToast("Payments exported to CSV.", "success");
  });

  document.getElementById("overdue-table-container")?.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-pay-loan]");
    if (!btn) return;
    openPaymentModal(btn.dataset.payLoan, Number(btn.dataset.payAmount));
  });
}

async function loadData() {
  const tbody = document.getElementById("payments-tbody");
  renderTableSkeleton(tbody, 7, 5);

  try {
    const [loansRes, paymentsRes] = await Promise.all([
      supabase
        .from("loans")
        .select("*, customers(id, full_name, email)")
        .order("created_at", { ascending: false }),
      supabase
        .from("payments")
        .select("*, loans(id, loan_number), customers(id, full_name)")
        .order("payment_date", { ascending: false })
        .order("created_at", { ascending: false }),
    ]);

    if (loansRes.error) throw loansRes.error;
    if (paymentsRes.error) throw paymentsRes.error;

    allLoans = loansRes.data || [];
    allPayments = paymentsRes.data || [];

    populateLoanDropdown();
    renderOverdueInstallments();
    renderPaymentsTable();
  } catch (err) {
    showToast(formatError(err, "Failed to load payment records."), "error");
  }
}

function populateLoanDropdown() {
  const select = document.getElementById("pay-loan");
  if (!select) return;

  const openLoans = allLoans.filter((l) => getEffectiveLoanStatus(l) !== "Closed");
  select.innerHTML =
    `<option value="">Select an active or overdue loan...</option>` +
    openLoans
      .map(
        (l) =>
          `<option value="${escapeHtml(l.id)}">${escapeHtml(l.loan_number)} — ${escapeHtml(
            l.customers?.full_name || "Customer"
          )} (Bal: ${formatCurrency(l.outstanding_balance)})</option>`
      )
      .join("");
}

function updateLoanSelectionHint(loanId, customAmount = null) {
  const hint = document.getElementById("pay-loan-hint");
  const amountInput = document.getElementById("pay-amount");
  const loan = allLoans.find((l) => l.id === loanId);

  if (!loan) {
    if (hint) hint.textContent = "";
    return;
  }

  const outstanding = Number(loan.outstanding_balance) || 0;
  const suggested =
    customAmount && customAmount > 0
      ? Math.min(outstanding, round2(customAmount))
      : Math.min(outstanding, Number(loan.emi_amount) || outstanding);

  if (amountInput) {
    amountInput.value = suggested.toFixed(2);
    amountInput.max = outstanding.toFixed(2);
  }
  if (hint) {
    hint.textContent = `EMI: ${formatCurrency(loan.emi_amount)} · Outstanding Balance: ${formatCurrency(
      outstanding
    )}`;
  }
}

function openPaymentModal(preselectLoanId = "", suggestedAmount = null) {
  const openLoans = allLoans.filter((l) => getEffectiveLoanStatus(l) !== "Closed");
  if (openLoans.length === 0) {
    showToast("There are no active or overdue loans accepting payments.", "warning");
    return;
  }

  const form = document.getElementById("payment-form");
  clearFormErrors(form);
  form.reset();
  document.getElementById("pay-date").value = todayISO();
  document.getElementById("pay-reference").value = `REF-${Date.now().toString().slice(-6)}`;
  document.getElementById("pay-loan-hint").textContent = "";

  const select = document.getElementById("pay-loan");
  if (preselectLoanId && openLoans.some((l) => l.id === preselectLoanId)) {
    select.value = preselectLoanId;
    updateLoanSelectionHint(preselectLoanId, suggestedAmount);
  }

  openModal("payment-modal");
}

async function handleRecordPayment(e) {
  e.preventDefault();
  const form = e.target;
  clearFormErrors(form);

  const loanEl = document.getElementById("pay-loan");
  const amountEl = document.getElementById("pay-amount");
  const dateEl = document.getElementById("pay-date");
  const methodEl = document.getElementById("pay-method");
  const refEl = document.getElementById("pay-reference");
  const notesEl = document.getElementById("pay-notes");

  const loanId = loanEl.value;
  const loan = allLoans.find((l) => l.id === loanId);
  const amount = round2(Number(amountEl.value));
  const paymentDate = dateEl.value;
  const paymentMethod = methodEl.value;
  const referenceNumber = refEl.value.trim();
  const notes = notesEl.value.trim();

  let valid = true;
  if (!loan) {
    setFieldError(loanEl, "Please select a loan.");
    valid = false;
  }
  if (!Number.isFinite(amount) || amount <= 0) {
    setFieldError(amountEl, "Payment amount must be greater than $0.");
    valid = false;
  } else if (loan && amount > round2(Number(loan.outstanding_balance)) + 0.01) {
    setFieldError(
      amountEl,
      `Amount cannot exceed outstanding balance (${formatCurrency(loan.outstanding_balance)}).`
    );
    valid = false;
  }
  if (!paymentDate) {
    setFieldError(dateEl, "Payment date is required.");
    valid = false;
  }
  if (referenceNumber.length < 2) {
    setFieldError(refEl, "Reference or transaction ID is required.");
    valid = false;
  }
  if (!valid) return;

  const saveBtn = document.getElementById("payment-save-btn");
  try {
    setButtonLoading(saveBtn, true, "Recording...");
    const { error } = await supabase.from("payments").insert({
      loan_id: loan.id,
      customer_id: loan.customer_id,
      amount,
      payment_date: paymentDate,
      payment_method: paymentMethod,
      reference_number: referenceNumber,
      notes,
    });

    if (error) throw error;

    closeModal("payment-modal");
    showToast("Payment recorded and loan balance updated.", "success");
    await loadData();
  } catch (err) {
    showToast(formatError(err, "Unable to record payment."), "error");
  } finally {
    setButtonLoading(saveBtn, false);
  }
}

function renderOverdueInstallments() {
  const section = document.getElementById("overdue-section");
  const container = document.getElementById("overdue-table-container");
  const badge = document.getElementById("overdue-badge-count");

  const overdueItems = [];
  allLoans.forEach((loan) => {
    if (getEffectiveLoanStatus(loan) === "Closed") return;
    const schedule = generateAmortizationSchedule(loan);
    schedule.forEach((inst) => {
      if (inst.status === "Overdue") {
        overdueItems.push({ loan, inst });
      }
    });
  });

  if (overdueItems.length === 0) {
    section.style.display = "none";
    return;
  }

  section.style.display = "block";
  badge.textContent = `${overdueItems.length} Overdue`;

  container.innerHTML = `
    <table class="data-table">
      <thead>
        <tr>
          <th>Loan #</th>
          <th>Customer</th>
          <th>Installment</th>
          <th>Due Date</th>
          <th>Remaining Due</th>
          <th>Action</th>
        </tr>
      </thead>
      <tbody>
        ${overdueItems
          .map(
            ({ loan, inst }) => `
          <tr class="row-overdue">
            <td><a href="loan-detail.html?id=${encodeURIComponent(loan.id)}" class="auth-link cell-primary">${escapeHtml(loan.loan_number)}</a></td>
            <td>${escapeHtml(loan.customers?.full_name || "Customer")}</td>
            <td>#${inst.installmentNumber} of ${loan.tenure_months}</td>
            <td style="color:var(--danger);font-weight:600;">${formatDate(inst.dueDate)}</td>
            <td class="cell-primary">${formatCurrency(inst.remainingAmount)}</td>
            <td>
              <button
                type="button"
                class="btn btn-danger btn-sm"
                data-pay-loan="${escapeHtml(loan.id)}"
                data-pay-amount="${inst.remainingAmount}"
              >Pay Installment</button>
            </td>
          </tr>
        `
          )
          .join("")}
      </tbody>
    </table>
  `;
}

function renderPaymentsTable() {
  const container = document.getElementById("payments-table-container");
  const query = (document.getElementById("payment-search")?.value || "").trim().toLowerCase();
  const method = document.getElementById("method-filter")?.value || "";
  const dateFrom = document.getElementById("date-from-filter")?.value || "";
  const dateTo = document.getElementById("date-to-filter")?.value || "";

  filteredPayments = allPayments.filter((p) => {
    const custName = (p.customers?.full_name || "").toLowerCase();
    const loanNum = (p.loans?.loan_number || "").toLowerCase();
    const matchesQuery =
      !query ||
      p.payment_number.toLowerCase().includes(query) ||
      loanNum.includes(query) ||
      custName.includes(query) ||
      p.reference_number.toLowerCase().includes(query);
    const matchesMethod = !method || p.payment_method === method;
    const matchesFrom = !dateFrom || p.payment_date >= dateFrom;
    const matchesTo = !dateTo || p.payment_date <= dateTo;
    return matchesQuery && matchesMethod && matchesFrom && matchesTo;
  });

  const countLabel = document.getElementById("payment-count-label");
  if (countLabel) {
    const totalSum = filteredPayments.reduce((acc, p) => acc + (Number(p.amount) || 0), 0);
    countLabel.textContent = `${filteredPayments.length} payment${
      filteredPayments.length === 1 ? "" : "s"
    } · ${formatCurrency(totalSum)}`;
  }

  if (filteredPayments.length === 0) {
    container.innerHTML = `<div id="payments-empty-slot"></div>`;
    renderEmptyState(document.getElementById("payments-empty-slot"), {
      title: allPayments.length === 0 ? "No payments recorded yet" : "No matching payments",
      message:
        allPayments.length === 0
          ? "Record a payment against an active loan to automatically update its balance."
          : "Try clearing or changing your search, method, or date range filters.",
      actionHtml:
        allPayments.length === 0
          ? `<button type="button" class="btn btn-primary btn-sm" id="empty-record-pay-btn">Record Payment</button>`
          : "",
    });
    document.getElementById("empty-record-pay-btn")?.addEventListener("click", () => {
      openPaymentModal();
    });
    return;
  }

  container.innerHTML = `
    <table class="data-table">
      <thead>
        <tr>
          <th>Payment #</th>
          <th>Loan #</th>
          <th>Customer</th>
          <th>Payment Date</th>
          <th>Method</th>
          <th>Reference</th>
          <th>Amount</th>
        </tr>
      </thead>
      <tbody id="payments-tbody">
        ${filteredPayments
          .map(
            (p) => `
          <tr>
            <td>
              <div class="cell-primary">${escapeHtml(p.payment_number)}</div>
              ${p.notes ? `<div class="cell-secondary">${escapeHtml(p.notes)}</div>` : ""}
            </td>
            <td>
              ${
                p.loans?.id
                  ? `<a href="loan-detail.html?id=${encodeURIComponent(p.loans.id)}" class="auth-link cell-primary">${escapeHtml(p.loans.loan_number)}</a>`
                  : "—"
              }
            </td>
            <td>${escapeHtml(p.customers?.full_name || "Unknown")}</td>
            <td>${formatDate(p.payment_date)}</td>
            <td><span class="badge badge-info">${escapeHtml(p.payment_method)}</span></td>
            <td>${escapeHtml(p.reference_number)}</td>
            <td class="cell-primary" style="color:var(--success);">${formatCurrency(p.amount)}</td>
          </tr>
        `
          )
          .join("")}
      </tbody>
    </table>
  `;
}

initPaymentsPage();
