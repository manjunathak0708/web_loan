// ==========================================================================
// Loan Applications Controller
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
  addMonths,
  calculateEMI,
  clearFormErrors,
  escapeHtml,
  formatCurrency,
  formatDate,
  formatError,
  setFieldError,
  statusBadgeHtml,
  todayISO,
} from "./utils.js";

let currentUser = null;
let allApps = [];
let customersList = [];
let pendingDecision = null; // { app, action: 'Approved' | 'Rejected' }

async function initApplicationsPage() {
  const auth = await requireAuth();
  if (!auth) return;
  currentUser = auth.user;

  initAppShell({
    activeNav: "applications",
    user: auth.user,
    profile: auth.profile,
    onLogout: signOut,
  });

  bindEvents();
  await Promise.all([loadCustomersSelect(), fetchApplications()]);
}

function bindEvents() {
  document.getElementById("new-app-btn")?.addEventListener("click", openNewAppModal);

  ["app-amount", "app-rate", "app-tenure"].forEach((id) => {
    document.getElementById(id)?.addEventListener("input", updateLiveCalculator);
  });

  document.getElementById("app-form")?.addEventListener("submit", handleCreateApplication);
  document.getElementById("decision-form")?.addEventListener("submit", handleDecisionSubmit);

  document.getElementById("app-search")?.addEventListener("input", renderTable);
  document.getElementById("app-status-filter")?.addEventListener("change", renderTable);

  document.getElementById("apps-table-container")?.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-action]");
    if (!btn) return;
    const action = btn.dataset.action;
    const app = allApps.find((a) => a.id === btn.dataset.id);
    if (!app) return;

    if (action === "view") openApplicationDetail(app);
    if (action === "approve") openDecisionModal(app, "Approved");
    if (action === "reject") openDecisionModal(app, "Rejected");
  });
}

async function loadCustomersSelect() {
  const select = document.getElementById("app-customer");
  if (!select) return;
  try {
    const { data, error } = await supabase
      .from("customers")
      .select("id, full_name, email")
      .order("full_name", { ascending: true });
    if (error) throw error;
    customersList = data || [];
    select.innerHTML =
      `<option value="">Select a customer...</option>` +
      customersList
        .map(
          (c) =>
            `<option value="${escapeHtml(c.id)}">${escapeHtml(c.full_name)} (${escapeHtml(c.email)})</option>`
        )
        .join("");
  } catch (err) {
    showToast(formatError(err, "Could not load customers list."), "error");
  }
}

async function fetchApplications() {
  const tbody = document.getElementById("apps-tbody");
  renderTableSkeleton(tbody, 9, 5);

  try {
    const { data, error } = await supabase
      .from("loan_applications")
      .select("*, customers(id, full_name, email)")
      .order("created_at", { ascending: false });

    if (error) throw error;
    allApps = data || [];
    renderTable();
  } catch (err) {
    showToast(formatError(err, "Failed to load loan applications."), "error");
  }
}

function renderTable() {
  const container = document.getElementById("apps-table-container");
  const query = (document.getElementById("app-search")?.value || "").trim().toLowerCase();
  const statusFilter = document.getElementById("app-status-filter")?.value || "";

  const filtered = allApps.filter((a) => {
    const custName = (a.customers?.full_name || "").toLowerCase();
    const matchesQuery =
      !query ||
      a.application_number.toLowerCase().includes(query) ||
      custName.includes(query) ||
      a.loan_type.toLowerCase().includes(query);
    const matchesStatus = !statusFilter || a.status === statusFilter;
    return matchesQuery && matchesStatus;
  });

  const countLabel = document.getElementById("app-count-label");
  if (countLabel) {
    countLabel.textContent = `${filtered.length} application${filtered.length === 1 ? "" : "s"}`;
  }

  if (filtered.length === 0) {
    container.innerHTML = `<div id="apps-empty-slot"></div>`;
    renderEmptyState(document.getElementById("apps-empty-slot"), {
      title: allApps.length === 0 ? "No loan applications yet" : "No matching applications",
      message:
        allApps.length === 0
          ? "Create a new loan application to calculate EMI and start underwriting."
          : "Adjust your search or status filter to see applications.",
      actionHtml:
        allApps.length === 0
          ? `<button type="button" class="btn btn-primary btn-sm" id="empty-new-app-btn">New Application</button>`
          : "",
    });
    document.getElementById("empty-new-app-btn")?.addEventListener("click", openNewAppModal);
    return;
  }

  container.innerHTML = `
    <table class="data-table">
      <thead>
        <tr>
          <th>Application #</th>
          <th>Customer</th>
          <th>Loan Type</th>
          <th>Amount</th>
          <th>Terms</th>
          <th>Monthly EMI</th>
          <th>Total Payable</th>
          <th>Status</th>
          <th>Actions</th>
        </tr>
      </thead>
      <tbody id="apps-tbody">
        ${filtered
          .map(
            (a) => `
          <tr>
            <td>
              <div class="cell-primary">${escapeHtml(a.application_number)}</div>
              <div class="cell-secondary">${formatDate(a.created_at)}</div>
            </td>
            <td>
              <div class="cell-primary">${escapeHtml(a.customers?.full_name || "Unknown")}</div>
              <div class="cell-secondary">${escapeHtml(a.customers?.email || "")}</div>
            </td>
            <td>${escapeHtml(a.loan_type)}</td>
            <td class="cell-primary">${formatCurrency(a.amount)}</td>
            <td>${Number(a.interest_rate)}% · ${a.tenure_months} mo</td>
            <td>${formatCurrency(a.emi_amount)}</td>
            <td class="cell-primary">${formatCurrency(a.total_payable)}</td>
            <td>${statusBadgeHtml(a.status)}</td>
            <td>
              <div class="table-actions">
                <button type="button" class="btn btn-secondary btn-sm" data-action="view" data-id="${escapeHtml(a.id)}">View</button>
                ${
                  a.status === "Pending"
                    ? `
                      <button type="button" class="btn btn-success btn-sm" data-action="approve" data-id="${escapeHtml(a.id)}">Approve</button>
                      <button type="button" class="btn btn-danger btn-sm" data-action="reject" data-id="${escapeHtml(a.id)}">Reject</button>
                    `
                    : ""
                }
              </div>
            </td>
          </tr>
        `
          )
          .join("")}
      </tbody>
    </table>
  `;
}

function openNewAppModal() {
  if (customersList.length === 0) {
    showToast("Please add at least one customer before creating an application.", "warning");
    return;
  }
  const form = document.getElementById("app-form");
  clearFormErrors(form);
  form.reset();
  document.getElementById("app-rate").value = "10.5";
  document.getElementById("app-tenure").value = "12";
  updateLiveCalculator();
  openModal("app-modal");
}

function updateLiveCalculator() {
  const amount = document.getElementById("app-amount")?.value;
  const rate = document.getElementById("app-rate")?.value;
  const tenure = document.getElementById("app-tenure")?.value;
  const { emi, totalPayable, totalInterest } = calculateEMI(amount, rate, tenure);

  document.getElementById("calc-emi").textContent = formatCurrency(emi);
  document.getElementById("calc-interest").textContent = formatCurrency(totalInterest);
  document.getElementById("calc-total").textContent = formatCurrency(totalPayable);
}

async function handleCreateApplication(e) {
  e.preventDefault();
  const form = e.target;
  clearFormErrors(form);

  const custEl = document.getElementById("app-customer");
  const typeEl = document.getElementById("app-type");
  const amountEl = document.getElementById("app-amount");
  const rateEl = document.getElementById("app-rate");
  const tenureEl = document.getElementById("app-tenure");
  const purposeEl = document.getElementById("app-purpose");

  const customerId = custEl.value;
  const loanType = typeEl.value;
  const amount = Number(amountEl.value);
  const interestRate = Number(rateEl.value);
  const tenureMonths = parseInt(tenureEl.value, 10);
  const purpose = purposeEl.value.trim();

  let valid = true;
  if (!customerId) {
    setFieldError(custEl, "Please select a customer.");
    valid = false;
  }
  if (!Number.isFinite(amount) || amount < 100) {
    setFieldError(amountEl, "Loan amount must be at least $100.");
    valid = false;
  }
  if (!Number.isFinite(interestRate) || interestRate < 0 || interestRate > 100) {
    setFieldError(rateEl, "Interest rate must be between 0% and 100%.");
    valid = false;
  }
  if (!Number.isInteger(tenureMonths) || tenureMonths < 1 || tenureMonths > 480) {
    setFieldError(tenureEl, "Tenure must be between 1 and 480 months.");
    valid = false;
  }
  if (purpose.length < 5) {
    setFieldError(purposeEl, "Please describe the loan purpose (at least 5 characters).");
    valid = false;
  }
  if (!valid) return;

  const { emi, totalPayable } = calculateEMI(amount, interestRate, tenureMonths);
  const saveBtn = document.getElementById("app-save-btn");

  try {
    setButtonLoading(saveBtn, true, "Submitting...");
    const { error } = await supabase.from("loan_applications").insert({
      customer_id: customerId,
      loan_type: loanType,
      amount,
      interest_rate: interestRate,
      tenure_months: tenureMonths,
      emi_amount: emi,
      total_payable: totalPayable,
      purpose,
      status: "Pending",
    });

    if (error) throw error;
    closeModal("app-modal");
    showToast("Loan application submitted.", "success");
    await fetchApplications();
  } catch (err) {
    showToast(formatError(err, "Failed to submit application."), "error");
  } finally {
    setButtonLoading(saveBtn, false);
  }
}

function openDecisionModal(app, action) {
  pendingDecision = { app, action };
  const form = document.getElementById("decision-form");
  clearFormErrors(form);
  form.reset();

  const isApprove = action === "Approved";
  document.getElementById("decision-modal-title").textContent = isApprove
    ? "Approve Loan Application"
    : "Reject Loan Application";

  document.getElementById("decision-summary").innerHTML = isApprove
    ? `Approve <strong>${escapeHtml(app.application_number)}</strong> for <strong>${escapeHtml(
        app.customers?.full_name || "Customer"
      )}</strong> (${formatCurrency(app.amount)}, ${app.tenure_months} months @ ${app.interest_rate}%)? An active loan account will be created immediately.`
    : `Reject application <strong>${escapeHtml(app.application_number)}</strong> from <strong>${escapeHtml(
        app.customers?.full_name || "Customer"
      )}</strong>? This action is recorded for audit history.`;

  const dateGroup = document.getElementById("disbursed-date-group");
  const dateInput = document.getElementById("decision-disbursed-date");
  dateGroup.style.display = isApprove ? "flex" : "none";
  dateInput.required = isApprove;
  dateInput.value = todayISO();

  const confirmBtn = document.getElementById("decision-confirm-btn");
  confirmBtn.className = `btn ${isApprove ? "btn-success" : "btn-danger"}`;
  confirmBtn.textContent = isApprove ? "Approve & Disburse Loan" : "Reject Application";

  openModal("decision-modal");
}

async function handleDecisionSubmit(e) {
  e.preventDefault();
  if (!pendingDecision) return;

  const { app, action } = pendingDecision;
  const form = e.target;
  clearFormErrors(form);

  const remarks = document.getElementById("decision-remarks").value.trim();
  const disbursedDateEl = document.getElementById("decision-disbursed-date");
  const disbursedDate = disbursedDateEl.value || todayISO();

  if (action === "Approved" && !disbursedDate) {
    setFieldError(disbursedDateEl, "Disbursement date is required.");
    return;
  }

  const confirmBtn = document.getElementById("decision-confirm-btn");
  try {
    setButtonLoading(confirmBtn, true, action === "Approved" ? "Approving..." : "Rejecting...");

    const { data: updatedApp, error: updateErr } = await supabase
      .from("loan_applications")
      .update({
        status: action,
        remarks,
        reviewed_by: currentUser?.id || null,
        reviewed_at: new Date().toISOString(),
      })
      .eq("id", app.id)
      .eq("status", "Pending")
      .select("id")
      .maybeSingle();

    if (updateErr) throw updateErr;
    if (!updatedApp) {
      throw new Error("This application has already been reviewed.");
    }

    if (action === "Approved") {
      const nextDueDate = addMonths(disbursedDate, 1);
      const initialStatus = nextDueDate < todayISO() ? "Overdue" : "Active";

      const { error: loanErr } = await supabase.from("loans").insert({
        application_id: app.id,
        customer_id: app.customer_id,
        loan_type: app.loan_type,
        principal_amount: app.amount,
        interest_rate: app.interest_rate,
        tenure_months: app.tenure_months,
        emi_amount: app.emi_amount,
        total_payable: app.total_payable,
        total_paid: 0,
        outstanding_balance: app.total_payable,
        disbursed_date: disbursedDate,
        next_due_date: nextDueDate,
        status: initialStatus,
      });

      if (loanErr) {
        // Revert application status if loan creation failed
        await supabase
          .from("loan_applications")
          .update({ status: "Pending", reviewed_by: null, reviewed_at: null })
          .eq("id", app.id);
        throw loanErr;
      }
    }

    closeModal("decision-modal");
    showToast(
      action === "Approved"
        ? "Application approved and active loan created."
        : "Application rejected.",
      action === "Approved" ? "success" : "info"
    );
    pendingDecision = null;
    await fetchApplications();
  } catch (err) {
    showToast(formatError(err, "Unable to process application decision."), "error");
  } finally {
    setButtonLoading(confirmBtn, false);
  }
}

function openApplicationDetail(app) {
  const body = document.getElementById("app-detail-body");
  document.getElementById("app-detail-title").textContent = app.application_number;
  const totalInterest = Math.max(0, Number(app.total_payable) - Number(app.amount));

  body.innerHTML = `
    <div style="margin-bottom:16px;">${statusBadgeHtml(app.status)}</div>
    <div class="detail-grid" style="margin-bottom:18px;">
      <div><div class="detail-item-label">Customer</div><div class="detail-item-value">${escapeHtml(app.customers?.full_name || "Unknown")}</div></div>
      <div><div class="detail-item-label">Loan Type</div><div class="detail-item-value">${escapeHtml(app.loan_type)}</div></div>
      <div><div class="detail-item-label">Principal Amount</div><div class="detail-item-value">${formatCurrency(app.amount)}</div></div>
      <div><div class="detail-item-label">Interest Rate</div><div class="detail-item-value">${Number(app.interest_rate)}% p.a.</div></div>
      <div><div class="detail-item-label">Tenure</div><div class="detail-item-value">${app.tenure_months} months</div></div>
      <div><div class="detail-item-label">Monthly EMI</div><div class="detail-item-value">${formatCurrency(app.emi_amount)}</div></div>
      <div><div class="detail-item-label">Total Interest</div><div class="detail-item-value">${formatCurrency(totalInterest)}</div></div>
      <div><div class="detail-item-label">Total Payable</div><div class="detail-item-value">${formatCurrency(app.total_payable)}</div></div>
      <div><div class="detail-item-label">Submitted On</div><div class="detail-item-value">${formatDate(app.created_at)}</div></div>
      ${app.reviewed_at ? `<div><div class="detail-item-label">Reviewed On</div><div class="detail-item-value">${formatDate(app.reviewed_at)}</div></div>` : ""}
    </div>
    <div style="margin-bottom:14px;">
      <div class="detail-item-label">Purpose</div>
      <p style="font-size:0.9rem;color:var(--text-secondary);">${escapeHtml(app.purpose)}</p>
    </div>
    ${
      app.remarks
        ? `<div><div class="detail-item-label">Underwriting Remarks</div><p style="font-size:0.9rem;color:var(--text-secondary);">${escapeHtml(app.remarks)}</p></div>`
        : ""
    }
  `;
  openModal("app-detail-modal");
}

initApplicationsPage();
