// ==========================================================================
// Customers Management Controller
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
  getEffectiveLoanStatus,
  isValidEmail,
  isValidPhone,
  setFieldError,
  statusBadgeHtml,
} from "./utils.js";

const PAGE_SIZE = 10;
let allCustomers = [];
let filteredCustomers = [];
let currentPage = 1;
let deleteTargetId = null;

async function initCustomersPage() {
  const auth = await requireAuth();
  if (!auth) return;

  initAppShell({
    activeNav: "customers",
    user: auth.user,
    profile: auth.profile,
    onLogout: signOut,
  });

  bindEvents();
  await fetchCustomers();
}

function bindEvents() {
  document.getElementById("add-customer-btn")?.addEventListener("click", () => {
    openCustomerForm();
  });

  document.getElementById("export-customers-btn")?.addEventListener("click", () => {
    if (filteredCustomers.length === 0) {
      showToast("No customer records to export.", "warning");
      return;
    }
    const headers = [
      "Full Name",
      "Email",
      "Phone",
      "ID Number",
      "Employment Status",
      "Employer",
      "Monthly Income",
      "Address",
      "Created At",
    ];
    const rows = filteredCustomers.map((c) => [
      c.full_name,
      c.email,
      c.phone,
      c.id_number,
      c.employment_status,
      c.employer_name || "",
      c.monthly_income,
      c.address,
      formatDate(c.created_at),
    ]);
    exportToCSV("customers-export.csv", headers, rows);
    showToast("Customers exported to CSV.", "success");
  });

  document.getElementById("customer-search")?.addEventListener("input", () => {
    currentPage = 1;
    applyFiltersAndRender();
  });

  document.getElementById("employment-filter")?.addEventListener("change", () => {
    currentPage = 1;
    applyFiltersAndRender();
  });

  document.getElementById("prev-page-btn")?.addEventListener("click", () => {
    if (currentPage > 1) {
      currentPage -= 1;
      renderTable();
    }
  });

  document.getElementById("next-page-btn")?.addEventListener("click", () => {
    const totalPages = Math.max(1, Math.ceil(filteredCustomers.length / PAGE_SIZE));
    if (currentPage < totalPages) {
      currentPage += 1;
      renderTable();
    }
  });

  document.getElementById("customer-form")?.addEventListener("submit", handleSaveCustomer);

  document
    .getElementById("confirm-delete-customer-btn")
    ?.addEventListener("click", handleConfirmDelete);

  document.getElementById("customers-tbody")?.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-action]");
    if (!btn) return;
    const action = btn.dataset.action;
    const id = btn.dataset.id;
    const customer = allCustomers.find((c) => c.id === id);
    if (!customer) return;

    if (action === "view") openCustomerDetail(customer);
    if (action === "edit") openCustomerForm(customer);
    if (action === "delete") openDeletePrompt(customer);
  });
}

async function fetchCustomers() {
  const tbody = document.getElementById("customers-tbody");
  renderTableSkeleton(tbody, 7, 6);

  try {
    const { data, error } = await supabase
      .from("customers")
      .select("*")
      .order("created_at", { ascending: false });

    if (error) throw error;
    allCustomers = data || [];
    applyFiltersAndRender();
  } catch (err) {
    showToast(formatError(err, "Failed to load customers."), "error");
    renderEmptyState(document.getElementById("customers-table-container"), {
      title: "Unable to load customers",
      message: formatError(err),
    });
  }
}

function applyFiltersAndRender() {
  const query = (document.getElementById("customer-search")?.value || "").trim().toLowerCase();
  const employment = document.getElementById("employment-filter")?.value || "";

  filteredCustomers = allCustomers.filter((c) => {
    const matchesQuery =
      !query ||
      c.full_name.toLowerCase().includes(query) ||
      c.email.toLowerCase().includes(query) ||
      c.phone.toLowerCase().includes(query) ||
      c.id_number.toLowerCase().includes(query);
    const matchesEmp = !employment || c.employment_status === employment;
    return matchesQuery && matchesEmp;
  });

  const countLabel = document.getElementById("customer-count-label");
  if (countLabel) {
    countLabel.textContent = `${filteredCustomers.length} customer${
      filteredCustomers.length === 1 ? "" : "s"
    }`;
  }

  renderTable();
}

function renderTable() {
  const container = document.getElementById("customers-table-container");
  const paginationEl = document.getElementById("customers-pagination");

  if (filteredCustomers.length === 0) {
    if (paginationEl) paginationEl.style.display = "none";
    container.innerHTML = `<div id="customers-empty-slot"></div>`;
    renderEmptyState(document.getElementById("customers-empty-slot"), {
      title: allCustomers.length === 0 ? "No customers yet" : "No matching customers",
      message:
        allCustomers.length === 0
          ? "Add your first borrower record to begin creating loan applications."
          : "Try clearing or adjusting your search and employment filter.",
      actionHtml:
        allCustomers.length === 0
          ? `<button type="button" class="btn btn-primary btn-sm" id="empty-add-cust-btn">Add Customer</button>`
          : "",
    });
    document.getElementById("empty-add-cust-btn")?.addEventListener("click", () => {
      openCustomerForm();
    });
    return;
  }

  if (!document.getElementById("customers-tbody")) {
    container.innerHTML = `
      <table class="data-table">
        <thead>
          <tr>
            <th>Customer</th>
            <th>Phone</th>
            <th>ID Number</th>
            <th>Employment</th>
            <th>Monthly Income</th>
            <th>Added</th>
            <th>Actions</th>
          </tr>
        </thead>
        <tbody id="customers-tbody"></tbody>
      </table>
    `;
    document.getElementById("customers-tbody")?.addEventListener("click", (e) => {
      const btn = e.target.closest("button[data-action]");
      if (!btn) return;
      const customer = allCustomers.find((c) => c.id === btn.dataset.id);
      if (!customer) return;
      if (btn.dataset.action === "view") openCustomerDetail(customer);
      if (btn.dataset.action === "edit") openCustomerForm(customer);
      if (btn.dataset.action === "delete") openDeletePrompt(customer);
    });
  }

  const totalPages = Math.max(1, Math.ceil(filteredCustomers.length / PAGE_SIZE));
  if (currentPage > totalPages) currentPage = totalPages;

  const startIdx = (currentPage - 1) * PAGE_SIZE;
  const pageItems = filteredCustomers.slice(startIdx, startIdx + PAGE_SIZE);

  const tbody = document.getElementById("customers-tbody");
  tbody.innerHTML = pageItems
    .map(
      (c) => `
      <tr>
        <td>
          <div class="cell-primary">${escapeHtml(c.full_name)}</div>
          <div class="cell-secondary">${escapeHtml(c.email)}</div>
        </td>
        <td>${escapeHtml(c.phone)}</td>
        <td><span class="cell-primary">${escapeHtml(c.id_number)}</span></td>
        <td>
          <div>${escapeHtml(c.employment_status)}</div>
          ${c.employer_name ? `<div class="cell-secondary">${escapeHtml(c.employer_name)}</div>` : ""}
        </td>
        <td class="cell-primary">${formatCurrency(c.monthly_income)}</td>
        <td>${formatDate(c.created_at)}</td>
        <td>
          <div class="table-actions">
            <button type="button" class="btn btn-secondary btn-sm" data-action="view" data-id="${escapeHtml(c.id)}">View</button>
            <button type="button" class="btn btn-secondary btn-sm" data-action="edit" data-id="${escapeHtml(c.id)}">Edit</button>
            <button type="button" class="btn btn-ghost btn-sm" style="color:var(--danger);" data-action="delete" data-id="${escapeHtml(c.id)}">Delete</button>
          </div>
        </td>
      </tr>
    `
    )
    .join("");

  if (paginationEl) {
    paginationEl.style.display = "flex";
    const info = document.getElementById("pagination-info");
    if (info) {
      info.textContent = `Showing ${startIdx + 1}–${Math.min(
        startIdx + PAGE_SIZE,
        filteredCustomers.length
      )} of ${filteredCustomers.length} (Page ${currentPage} of ${totalPages})`;
    }
    document.getElementById("prev-page-btn").disabled = currentPage <= 1;
    document.getElementById("next-page-btn").disabled = currentPage >= totalPages;
  }
}

function openCustomerForm(customer = null) {
  const form = document.getElementById("customer-form");
  clearFormErrors(form);
  form.reset();

  document.getElementById("customer-modal-title").textContent = customer
    ? "Edit Customer"
    : "Add Customer";
  document.getElementById("customer-id").value = customer?.id || "";
  document.getElementById("cust-name").value = customer?.full_name || "";
  document.getElementById("cust-email").value = customer?.email || "";
  document.getElementById("cust-phone").value = customer?.phone || "";
  document.getElementById("cust-id-number").value = customer?.id_number || "";
  document.getElementById("cust-employment").value =
    customer?.employment_status || "Employed";
  document.getElementById("cust-employer").value = customer?.employer_name || "";
  document.getElementById("cust-income").value =
    customer?.monthly_income !== undefined ? customer.monthly_income : "";
  document.getElementById("cust-address").value = customer?.address || "";
  document.getElementById("cust-notes").value = customer?.notes || "";

  openModal("customer-modal");
}

async function handleSaveCustomer(e) {
  e.preventDefault();
  const form = e.target;
  clearFormErrors(form);

  const id = document.getElementById("customer-id").value.trim();
  const nameEl = document.getElementById("cust-name");
  const emailEl = document.getElementById("cust-email");
  const phoneEl = document.getElementById("cust-phone");
  const idNumEl = document.getElementById("cust-id-number");
  const empEl = document.getElementById("cust-employment");
  const employerEl = document.getElementById("cust-employer");
  const incomeEl = document.getElementById("cust-income");
  const addressEl = document.getElementById("cust-address");
  const notesEl = document.getElementById("cust-notes");

  const payload = {
    full_name: nameEl.value.trim(),
    email: emailEl.value.trim(),
    phone: phoneEl.value.trim(),
    id_number: idNumEl.value.trim(),
    employment_status: empEl.value,
    employer_name: employerEl.value.trim(),
    monthly_income: Number(incomeEl.value),
    address: addressEl.value.trim(),
    notes: notesEl.value.trim(),
  };

  let valid = true;
  if (payload.full_name.length < 2) {
    setFieldError(nameEl, "Full name must be at least 2 characters.");
    valid = false;
  }
  if (!isValidEmail(payload.email)) {
    setFieldError(emailEl, "Please enter a valid email address.");
    valid = false;
  }
  if (!isValidPhone(payload.phone)) {
    setFieldError(phoneEl, "Enter a valid phone number (7-15 digits).");
    valid = false;
  }
  if (payload.id_number.length < 3) {
    setFieldError(idNumEl, "Government ID number is required.");
    valid = false;
  }
  if (
    incomeEl.value.trim() === "" ||
    !Number.isFinite(payload.monthly_income) ||
    payload.monthly_income < 0
  ) {
    setFieldError(incomeEl, "Monthly income must be 0 or greater.");
    valid = false;
  }
  if (payload.address.length < 5) {
    setFieldError(addressEl, "Please enter a complete residential address.");
    valid = false;
  }
  if (!valid) return;

  const saveBtn = document.getElementById("customer-save-btn");
  try {
    setButtonLoading(saveBtn, true, "Saving...");
    if (id) {
      const { error } = await supabase.from("customers").update(payload).eq("id", id);
      if (error) throw error;
      showToast("Customer record updated.", "success");
    } else {
      const { error } = await supabase.from("customers").insert(payload);
      if (error) throw error;
      showToast("Customer added successfully.", "success");
    }
    closeModal("customer-modal");
    await fetchCustomers();
  } catch (err) {
    showToast(formatError(err, "Unable to save customer."), "error");
  } finally {
    setButtonLoading(saveBtn, false);
  }
}

function openDeletePrompt(customer) {
  deleteTargetId = customer.id;
  document.getElementById("delete-customer-message").textContent =
    `Are you sure you want to delete "${customer.full_name}"? Any associated loan applications, loans, and payment history for this customer will also be permanently removed.`;
  openModal("delete-customer-modal");
}

async function handleConfirmDelete() {
  if (!deleteTargetId) return;
  const btn = document.getElementById("confirm-delete-customer-btn");
  try {
    setButtonLoading(btn, true, "Deleting...");
    const { error } = await supabase.from("customers").delete().eq("id", deleteTargetId);
    if (error) throw error;
    closeModal("delete-customer-modal");
    showToast("Customer deleted.", "success");
    deleteTargetId = null;
    await fetchCustomers();
  } catch (err) {
    showToast(formatError(err, "Unable to delete customer."), "error");
  } finally {
    setButtonLoading(btn, false);
  }
}

async function openCustomerDetail(customer) {
  const body = document.getElementById("customer-detail-body");
  document.getElementById("detail-modal-title").textContent = customer.full_name;
  body.innerHTML = `<div class="skeleton skeleton-text" style="margin-bottom:12px;"></div><div class="skeleton skeleton-text"></div>`;
  openModal("customer-detail-modal");

  try {
    const [loansRes, paymentsRes] = await Promise.all([
      supabase
        .from("loans")
        .select("*")
        .eq("customer_id", customer.id)
        .order("created_at", { ascending: false }),
      supabase
        .from("payments")
        .select("*, loans(loan_number)")
        .eq("customer_id", customer.id)
        .order("payment_date", { ascending: false }),
    ]);

    if (loansRes.error) throw loansRes.error;
    if (paymentsRes.error) throw paymentsRes.error;

    const loans = loansRes.data || [];
    const payments = paymentsRes.data || [];

    const loansHtml =
      loans.length === 0
        ? `<p class="cell-secondary">No loans issued to this customer yet.</p>`
        : `
          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Loan #</th>
                  <th>Type</th>
                  <th>Principal</th>
                  <th>Outstanding</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                ${loans
                  .map((l) => {
                    const st = getEffectiveLoanStatus(l);
                    return `
                      <tr>
                        <td><a href="loan-detail.html?id=${encodeURIComponent(l.id)}" class="auth-link">${escapeHtml(l.loan_number)}</a></td>
                        <td>${escapeHtml(l.loan_type)}</td>
                        <td>${formatCurrency(l.principal_amount)}</td>
                        <td>${formatCurrency(l.outstanding_balance)}</td>
                        <td>${statusBadgeHtml(st)}</td>
                      </tr>
                    `;
                  })
                  .join("")}
              </tbody>
            </table>
          </div>
        `;

    const paymentsHtml =
      payments.length === 0
        ? `<p class="cell-secondary">No payment transactions recorded yet.</p>`
        : `
          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Loan #</th>
                  <th>Method</th>
                  <th>Reference</th>
                  <th>Amount</th>
                </tr>
              </thead>
              <tbody>
                ${payments
                  .map(
                    (p) => `
                    <tr>
                      <td>${formatDate(p.payment_date)}</td>
                      <td>${escapeHtml(p.loans?.loan_number || "—")}</td>
                      <td>${escapeHtml(p.payment_method)}</td>
                      <td>${escapeHtml(p.reference_number)}</td>
                      <td class="cell-primary">${formatCurrency(p.amount)}</td>
                    </tr>
                  `
                  )
                  .join("")}
              </tbody>
            </table>
          </div>
        `;

    body.innerHTML = `
      <div class="detail-grid" style="margin-bottom:22px;">
        <div><div class="detail-item-label">Email</div><div class="detail-item-value">${escapeHtml(customer.email)}</div></div>
        <div><div class="detail-item-label">Phone</div><div class="detail-item-value">${escapeHtml(customer.phone)}</div></div>
        <div><div class="detail-item-label">ID Number</div><div class="detail-item-value">${escapeHtml(customer.id_number)}</div></div>
        <div><div class="detail-item-label">Employment</div><div class="detail-item-value">${escapeHtml(customer.employment_status)}${customer.employer_name ? ` (${escapeHtml(customer.employer_name)})` : ""}</div></div>
        <div><div class="detail-item-label">Monthly Income</div><div class="detail-item-value">${formatCurrency(customer.monthly_income)}</div></div>
        <div><div class="detail-item-label">Address</div><div class="detail-item-value">${escapeHtml(customer.address)}</div></div>
      </div>

      ${customer.notes ? `<div style="margin-bottom:22px;"><div class="detail-item-label">Notes</div><p style="font-size:0.9rem;color:var(--text-secondary);">${escapeHtml(customer.notes)}</p></div>` : ""}

      <h3 style="font-size:0.95rem;font-weight:600;margin-bottom:10px;">Loans (${loans.length})</h3>
      <div style="margin-bottom:22px;">${loansHtml}</div>

      <h3 style="font-size:0.95rem;font-weight:600;margin-bottom:10px;">Payment History (${payments.length})</h3>
      <div>${paymentsHtml}</div>
    `;
  } catch (err) {
    body.innerHTML = `<p style="color:var(--danger);">${escapeHtml(formatError(err))}</p>`;
  }
}

initCustomersPage();
