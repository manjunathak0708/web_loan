// ==========================================================================
// Shared Utilities, Financial Math, Validation, and CSV Export
// ==========================================================================

const currencyFormatter = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function formatCurrency(amount) {
  const num = Number(amount);
  return currencyFormatter.format(Number.isFinite(num) ? num : 0);
}

export function formatNumber(value) {
  const num = Number(value);
  return new Intl.NumberFormat("en-US").format(Number.isFinite(num) ? num : 0);
}

export function todayISO() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function formatDate(dateStr) {
  if (!dateStr) return "—";
  const parsed = new Date(
    dateStr.length === 10 ? `${dateStr}T00:00:00` : dateStr
  );
  if (Number.isNaN(parsed.getTime())) return "—";
  return parsed.toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

/**
 * Adds months to a YYYY-MM-DD date string with end-of-month clamping.
 */
export function addMonths(dateStr, months) {
  const base = dateStr
    ? new Date(`${dateStr.slice(0, 10)}T00:00:00`)
    : new Date();
  const targetDay = base.getDate();
  const result = new Date(base.getFullYear(), base.getMonth() + months, 1);
  const maxDay = new Date(
    result.getFullYear(),
    result.getMonth() + 1,
    0
  ).getDate();
  result.setDate(Math.min(targetDay, maxDay));
  const y = result.getFullYear();
  const m = String(result.getMonth() + 1).padStart(2, "0");
  const d = String(result.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function escapeHtml(str) {
  if (str === null || str === undefined) return "";
  return String(str)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/**
 * Reducing-balance EMI calculation.
 */
export function calculateEMI(principal, annualRate, tenureMonths) {
  const P = Number(principal);
  const annual = Number(annualRate);
  const n = parseInt(tenureMonths, 10);

  if (!Number.isFinite(P) || P <= 0 || !Number.isFinite(n) || n <= 0) {
    return { emi: 0, totalPayable: 0, totalInterest: 0 };
  }

  if (!Number.isFinite(annual) || annual <= 0) {
    const emi = round2(P / n);
    const totalPayable = round2(Math.max(P, emi * n));
    return { emi, totalPayable, totalInterest: round2(totalPayable - P) };
  }

  const r = annual / 12 / 100;
  const factor = Math.pow(1 + r, n);
  const rawEmi = (P * r * factor) / (factor - 1);
  const emi = round2(rawEmi);
  const totalPayable = round2(Math.max(P, emi * n));
  const totalInterest = round2(Math.max(0, totalPayable - P));
  return { emi, totalPayable, totalInterest };
}

export function round2(value) {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

/**
 * Computes effective loan status taking overdue next_due_date into account.
 */
export function getEffectiveLoanStatus(loan) {
  if (!loan) return "Active";
  if (loan.status === "Closed" || Number(loan.outstanding_balance) <= 0.01) {
    return "Closed";
  }
  if (loan.next_due_date && loan.next_due_date < todayISO()) {
    return "Overdue";
  }
  return loan.status || "Active";
}

/**
 * Generates full EMI amortization schedule for a loan and maps payment progress.
 */
export function generateAmortizationSchedule(loan) {
  const P = Number(loan.principal_amount) || 0;
  const n = parseInt(loan.tenure_months, 10) || 1;
  const annualRate = Number(loan.interest_rate) || 0;
  const monthlyRate = annualRate / 12 / 100;
  const emi = Number(loan.emi_amount) || calculateEMI(P, annualRate, n).emi;
  const totalPaid = Number(loan.total_paid) || 0;
  const today = todayISO();

  let balance = P;
  let cumulativeScheduled = 0;
  const schedule = [];

  for (let i = 1; i <= n; i++) {
    const dueDate = addMonths(loan.disbursed_date, i);
    const interest = round2(balance * monthlyRate);
    let principalComponent =
      i === n ? round2(balance) : round2(Math.min(balance, emi - interest));
    const installmentAmount =
      i === n ? round2(principalComponent + interest) : emi;
    const openingBalance = round2(balance);
    balance = round2(Math.max(0, balance - principalComponent));

    const prevCumulative = cumulativeScheduled;
    cumulativeScheduled = round2(cumulativeScheduled + installmentAmount);

    const paidTowardThis = round2(
      Math.max(0, Math.min(installmentAmount, totalPaid - prevCumulative))
    );
    const remaining = round2(Math.max(0, installmentAmount - paidTowardThis));

    let status = "Upcoming";
    if (remaining <= 0.01) {
      status = "Paid";
    } else if (dueDate < today) {
      status = "Overdue";
    } else if (paidTowardThis > 0.01) {
      status = "Partial";
    }

    schedule.push({
      installmentNumber: i,
      dueDate,
      openingBalance,
      emi: installmentAmount,
      principal: principalComponent,
      interest,
      closingBalance: balance,
      paidAmount: paidTowardThis,
      remainingAmount: remaining,
      status,
    });
  }

  return schedule;
}

/**
 * Smoothly animates a numeric stat counter from 0 to targetValue.
 */
export function animateCounter(element, targetValue, { isCurrency = false, duration = 650 } = {}) {
  if (!element) return;
  const target = Number(targetValue) || 0;
  const start = performance.now();

  function frame(now) {
    const elapsed = now - start;
    const progress = Math.min(1, elapsed / duration);
    const eased = 1 - Math.pow(1 - progress, 3);
    const current = target * eased;
    element.textContent = isCurrency
      ? formatCurrency(current)
      : formatNumber(Math.round(current));
    if (progress < 1) {
      requestAnimationFrame(frame);
    } else {
      element.textContent = isCurrency
        ? formatCurrency(target)
        : formatNumber(target);
    }
  }

  requestAnimationFrame(frame);
}

/**
 * Exports rows to a downloadable CSV file.
 */
export function exportToCSV(filename, headers, rows) {
  const escapeCell = (val) => {
    const str = val === null || val === undefined ? "" : String(val);
    if (/[",\n\r]/.test(str)) {
      return `"${str.replaceAll('"', '""')}"`;
    }
    return str;
  };

  const lines = [
    headers.map(escapeCell).join(","),
    ...rows.map((row) => row.map(escapeCell).join(",")),
  ];

  const blob = new Blob(["\uFEFF" + lines.join("\r\n")], {
    type: "text/csv;charset=utf-8;",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

/**
 * Converts Supabase / Postgres / Auth errors into friendly user messages.
 */
export function formatError(err, fallback = "An unexpected error occurred. Please try again.") {
  if (!err) return fallback;
  const code = err.code || "";
  const msg = String(err.message || err.error_description || "");

  if (code === "23505" || msg.toLowerCase().includes("duplicate key")) {
    if (msg.includes("email")) return "A record with this email address already exists.";
    if (msg.includes("id_number")) return "A customer with this ID number already exists.";
    return "This record already exists. Please check for duplicate values.";
  }
  if (code === "23503") {
    return "This record is linked to other data and cannot be modified or removed.";
  }
  if (code === "42501" || msg.toLowerCase().includes("row-level security")) {
    return "Permission denied. Please sign in again to continue.";
  }
  if (msg.toLowerCase().includes("invalid login credentials")) {
    return "Invalid email or password. Please check your credentials and try again.";
  }
  if (msg.toLowerCase().includes("email not confirmed")) {
    return "Please confirm your email address before signing in (or disable Confirm Email in Supabase Auth settings).";
  }
  if (msg.toLowerCase().includes("failed to fetch")) {
    return "Network error while contacting Supabase. Please check your connection.";
  }
  return msg || fallback;
}

export function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || "").trim());
}

export function isValidPhone(phone) {
  const digits = String(phone || "").replace(/[^\d]/g, "");
  return digits.length >= 7 && digits.length <= 15;
}

export function clearFormErrors(form) {
  if (!form) return;
  form.querySelectorAll(".is-invalid").forEach((el) => el.classList.remove("is-invalid"));
  form.querySelectorAll(".form-error").forEach((el) => {
    el.textContent = "";
    el.classList.remove("visible");
  });
}

export function setFieldError(inputEl, message) {
  if (!inputEl) return;
  inputEl.classList.add("is-invalid");
  const group = inputEl.closest(".form-group");
  const errEl = group ? group.querySelector(".form-error") : null;
  if (errEl) {
    errEl.textContent = message;
    errEl.classList.add("visible");
  }
}

export function statusBadgeHtml(status) {
  const normalized = String(status || "").toLowerCase();
  const safe = escapeHtml(status);
  return `<span class="badge badge-${normalized}">${safe}</span>`;
}

