# FinCore Loan Management System

A clean, production-ready multi-page **Loan Management System** built with **pure HTML, CSS, and vanilla JavaScript (ES modules)** backed by **Supabase** (Authentication, PostgreSQL, and Row Level Security).

## Features

- **Landing & Authentication (`index.html`, `login.html`, `signup.html`)**: Email/password sign-up and sign-in, forgot password email flow, route protection on all inner pages, and session-aware redirects.
- **Portfolio Dashboard (`dashboard.html`)**: Animated KPI counters (total customers, active loans, pending applications, total disbursed, total repaid, overdue payments), Chart.js monthly disbursements vs. repayments chart, and live recent activity feed.
- **Customer Directory (`customers.html`)**: Full CRUD with search, employment filter, pagination, customer detail modal showing linked loans & payment history, and CSV export.
- **Loan Applications (`applications.html`)**: Create applications with live reducing-balance EMI, interest, and total payable preview; approve or reject pending requests via confirmation modal with remarks and automatic loan disbursement.
- **Loans & EMI Schedules (`loans.html`, `loan-detail.html`)**: Track Active, Overdue, and Closed loans with repayment progress bars, CSV export, and a dedicated loan detail page displaying the full month-by-month EMI amortization schedule.
- **Payments & Overdue Tracking (`payments.html`)**: Record payments with automatic database-triggered outstanding balance updates, overdue installment highlighting with one-click payment prefill, search/method/date filters, and CSV export.
- **User Profile & Theming (`profile.html`)**: Manage officer profile details, update password, and toggle persistent Light/Dark mode across all pages.

## Tech Stack

- **Frontend**: HTML5, CSS3 (CSS Variables, Flexbox/Grid, custom animations), Vanilla JavaScript (ES Modules)
- **Backend / Database**: Supabase Auth + PostgreSQL + Row Level Security (loaded via CDN `https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2`)
- **Charts & Typography**: Chart.js (CDN) and Inter (Google Fonts)

## Folder Structure

```text
loan-management-system/
├── assets/
│   └── logo.svg
├── css/
│   ├── animations.css
│   └── style.css
├── js/
│   ├── applications.js
│   ├── auth.js
│   ├── config.js
│   ├── customers.js
│   ├── dashboard.js
│   ├── loans.js
│   ├── payments.js
│   ├── supabaseClient.js
│   ├── ui.js
│   └── utils.js
├── supabase/
│   └── schema.sql
├── applications.html
├── customers.html
├── dashboard.html
├── index.html
├── loan-detail.html
├── loans.html
├── login.html
├── payments.html
├── profile.html
├── signup.html
├── .gitignore
└── README.md
```

## Setup Steps

### 1. Run `supabase/schema.sql` in the Supabase SQL Editor

1. Open your Supabase project dashboard.
2. Navigate to **SQL Editor** in the left sidebar and click **New query**.
3. Copy the entire contents of `supabase/schema.sql` and paste it into the editor.
4. Click **Run** to create:
   - Tables: `profiles`, `customers`, `loan_applications`, `loans`, `payments`
   - Automatic profile provisioning trigger (`on_auth_user_created`)
   - Automatic loan balance/status recalculation trigger (`sync_loan_after_payment`)
   - Row Level Security (RLS) policies on every table restricting access to authenticated users.

### 2. Optional Auth Configuration for Testing

- In your Supabase dashboard, go to **Authentication → Providers → Email**.
- For faster local testing without email verification delays, you can turn off **Confirm email**.

### 3. Open the Site Locally

Because the app uses native ES modules (`<script type="module">`), serve the folder over a local static HTTP server rather than opening `.html` via `file://`:

```bash
# Option A: Python 3
python -m http.server 8080

# Option B: Node.js
npx serve .
```

Then open `http://localhost:8080` in your browser.
