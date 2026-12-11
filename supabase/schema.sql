-- =============================================================================
-- FinCore Loan Management System - Supabase PostgreSQL Schema
-- Run this script in the Supabase Dashboard -> SQL Editor.
-- Safe to re-run (idempotent where possible).
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- -----------------------------------------------------------------------------
-- 1. Helper Trigger Function: updated_at timestamp
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

-- -----------------------------------------------------------------------------
-- 2. Profiles Table (linked to auth.users)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  full_name TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  phone TEXT DEFAULT '',
  role TEXT NOT NULL DEFAULT 'Loan Officer',
  organization TEXT NOT NULL DEFAULT 'FinCore Capital',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS trg_profiles_updated_at ON public.profiles;
CREATE TRIGGER trg_profiles_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- Automatically provision a profile when a new user signs up
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.profiles (id, full_name, email)
  VALUES (
    NEW.id,
    COALESCE(NEW.raw_user_meta_data ->> 'full_name', split_part(COALESCE(NEW.email, ''), '@', 1)),
    COALESCE(NEW.email, '')
  )
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_new_user();

-- -----------------------------------------------------------------------------
-- 3. Customers Table
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.customers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT NOT NULL,
  address TEXT NOT NULL,
  id_number TEXT NOT NULL,
  employment_status TEXT NOT NULL DEFAULT 'Employed',
  employer_name TEXT DEFAULT '',
  monthly_income NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (monthly_income >= 0),
  notes TEXT DEFAULT '',
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL DEFAULT auth.uid(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT customers_email_unique UNIQUE (email),
  CONSTRAINT customers_id_number_unique UNIQUE (id_number)
);

CREATE INDEX IF NOT EXISTS idx_customers_full_name ON public.customers (full_name);
CREATE INDEX IF NOT EXISTS idx_customers_employment ON public.customers (employment_status);

DROP TRIGGER IF EXISTS trg_customers_updated_at ON public.customers;
CREATE TRIGGER trg_customers_updated_at
  BEFORE UPDATE ON public.customers
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 4. Loan Applications Table
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.loan_applications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  application_number TEXT NOT NULL UNIQUE DEFAULT (
    'APP-' || TO_CHAR(NOW(), 'YYYYMMDD') || '-' || UPPER(SUBSTRING(gen_random_uuid()::TEXT, 1, 6))
  ),
  customer_id UUID NOT NULL REFERENCES public.customers(id) ON DELETE CASCADE,
  loan_type TEXT NOT NULL,
  amount NUMERIC(14, 2) NOT NULL CHECK (amount > 0),
  interest_rate NUMERIC(6, 2) NOT NULL CHECK (interest_rate >= 0 AND interest_rate <= 100),
  tenure_months INTEGER NOT NULL CHECK (tenure_months > 0 AND tenure_months <= 480),
  emi_amount NUMERIC(14, 2) NOT NULL CHECK (emi_amount > 0),
  total_payable NUMERIC(14, 2) NOT NULL CHECK (total_payable >= amount),
  purpose TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending', 'Approved', 'Rejected')),
  remarks TEXT DEFAULT '',
  reviewed_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL DEFAULT auth.uid(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_loan_applications_customer_id ON public.loan_applications (customer_id);
CREATE INDEX IF NOT EXISTS idx_loan_applications_status ON public.loan_applications (status);

DROP TRIGGER IF EXISTS trg_loan_applications_updated_at ON public.loan_applications;
CREATE TRIGGER trg_loan_applications_updated_at
  BEFORE UPDATE ON public.loan_applications
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 5. Loans Table (Created from approved applications)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.loans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  loan_number TEXT NOT NULL UNIQUE DEFAULT (
    'LN-' || TO_CHAR(NOW(), 'YYYYMMDD') || '-' || UPPER(SUBSTRING(gen_random_uuid()::TEXT, 1, 6))
  ),
  application_id UUID UNIQUE REFERENCES public.loan_applications(id) ON DELETE SET NULL,
  customer_id UUID NOT NULL REFERENCES public.customers(id) ON DELETE CASCADE,
  loan_type TEXT NOT NULL,
  principal_amount NUMERIC(14, 2) NOT NULL CHECK (principal_amount > 0),
  interest_rate NUMERIC(6, 2) NOT NULL CHECK (interest_rate >= 0 AND interest_rate <= 100),
  tenure_months INTEGER NOT NULL CHECK (tenure_months > 0 AND tenure_months <= 480),
  emi_amount NUMERIC(14, 2) NOT NULL CHECK (emi_amount > 0),
  total_payable NUMERIC(14, 2) NOT NULL CHECK (total_payable >= principal_amount),
  total_paid NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (total_paid >= 0),
  outstanding_balance NUMERIC(14, 2) NOT NULL CHECK (outstanding_balance >= 0),
  disbursed_date DATE NOT NULL DEFAULT CURRENT_DATE,
  next_due_date DATE,
  status TEXT NOT NULL DEFAULT 'Active' CHECK (status IN ('Active', 'Closed', 'Overdue')),
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL DEFAULT auth.uid(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_loans_customer_id ON public.loans (customer_id);
CREATE INDEX IF NOT EXISTS idx_loans_status ON public.loans (status);
CREATE INDEX IF NOT EXISTS idx_loans_next_due_date ON public.loans (next_due_date);

DROP TRIGGER IF EXISTS trg_loans_updated_at ON public.loans;
CREATE TRIGGER trg_loans_updated_at
  BEFORE UPDATE ON public.loans
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 5a. Atomic Loan Approval Function
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.approve_loan_application(
  p_application_id UUID,
  p_disbursed_date DATE,
  p_remarks TEXT DEFAULT ''
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_app public.loan_applications%ROWTYPE;
  v_next_due DATE;
  v_initial_status TEXT;
  v_loan_id UUID;
BEGIN
  IF p_disbursed_date IS NULL THEN
    RAISE EXCEPTION 'Disbursement date is required.'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT *
  INTO v_app
  FROM public.loan_applications
  WHERE id = p_application_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Application not found.'
      USING ERRCODE = 'P0002';
  END IF;

  IF v_app.status <> 'Pending' THEN
    RAISE EXCEPTION 'This application has already been reviewed.'
      USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.loan_applications
  SET
    status = 'Approved',
    remarks = COALESCE(p_remarks, ''),
    reviewed_by = auth.uid(),
    reviewed_at = NOW()
  WHERE id = p_application_id
    AND status = 'Pending';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'This application has already been reviewed.'
      USING ERRCODE = 'P0001';
  END IF;

  v_next_due := (p_disbursed_date + INTERVAL '1 month')::DATE;
  v_initial_status := CASE
    WHEN v_next_due < CURRENT_DATE THEN 'Overdue'
    ELSE 'Active'
  END;

  INSERT INTO public.loans (
    application_id,
    customer_id,
    loan_type,
    principal_amount,
    interest_rate,
    tenure_months,
    emi_amount,
    total_payable,
    total_paid,
    outstanding_balance,
    disbursed_date,
    next_due_date,
    status,
    created_by
  )
  VALUES (
    v_app.id,
    v_app.customer_id,
    v_app.loan_type,
    v_app.amount,
    v_app.interest_rate,
    v_app.tenure_months,
    v_app.emi_amount,
    v_app.total_payable,
    0,
    v_app.total_payable,
    p_disbursed_date,
    v_next_due,
    v_initial_status,
    auth.uid()
  )
  RETURNING id INTO v_loan_id;

  RETURN v_loan_id;
END;
$$;

REVOKE ALL ON FUNCTION public.approve_loan_application(UUID, DATE, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.approve_loan_application(UUID, DATE, TEXT) TO authenticated;

-- -----------------------------------------------------------------------------
-- 6. Payments Table
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_number TEXT NOT NULL UNIQUE DEFAULT (
    'PAY-' || TO_CHAR(NOW(), 'YYYYMMDD') || '-' || UPPER(SUBSTRING(gen_random_uuid()::TEXT, 1, 6))
  ),
  loan_id UUID NOT NULL REFERENCES public.loans(id) ON DELETE CASCADE,
  customer_id UUID NOT NULL REFERENCES public.customers(id) ON DELETE CASCADE,
  amount NUMERIC(14, 2) NOT NULL CHECK (amount > 0),
  payment_date DATE NOT NULL DEFAULT CURRENT_DATE,
  payment_method TEXT NOT NULL,
  reference_number TEXT NOT NULL,
  notes TEXT DEFAULT '',
  recorded_by UUID REFERENCES auth.users(id) ON DELETE SET NULL DEFAULT auth.uid(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_payments_loan_id ON public.payments (loan_id);
CREATE INDEX IF NOT EXISTS idx_payments_customer_id ON public.payments (customer_id);
CREATE INDEX IF NOT EXISTS idx_payments_payment_date ON public.payments (payment_date DESC);

-- -----------------------------------------------------------------------------
-- 6a. Atomic Payment Recording Function
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.record_payment(
  p_loan_id UUID,
  p_amount NUMERIC,
  p_payment_date DATE,
  p_payment_method TEXT,
  p_reference_number TEXT,
  p_notes TEXT DEFAULT ''
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_loan public.loans%ROWTYPE;
  v_payment_id UUID;
BEGIN
  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'Payment amount must be greater than zero.'
      USING ERRCODE = 'P0001';
  END IF;

  IF p_payment_date IS NULL THEN
    RAISE EXCEPTION 'Payment date is required.'
      USING ERRCODE = 'P0001';
  END IF;

  IF p_reference_number IS NULL OR CHAR_LENGTH(BTRIM(p_reference_number)) < 2 THEN
    RAISE EXCEPTION 'Reference or transaction ID is required.'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT *
  INTO v_loan
  FROM public.loans
  WHERE id = p_loan_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Loan not found.'
      USING ERRCODE = 'P0002';
  END IF;

  IF v_loan.outstanding_balance <= 0.01 THEN
    RAISE EXCEPTION 'This loan has already been paid in full.'
      USING ERRCODE = 'P0001';
  END IF;

  IF p_amount > v_loan.outstanding_balance + 0.01 THEN
    RAISE EXCEPTION 'Payment amount cannot exceed the outstanding balance.'
      USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO public.payments (
    loan_id,
    customer_id,
    amount,
    payment_date,
    payment_method,
    reference_number,
    notes,
    recorded_by
  )
  VALUES (
    v_loan.id,
    v_loan.customer_id,
    ROUND(p_amount, 2),
    p_payment_date,
    p_payment_method,
    BTRIM(p_reference_number),
    COALESCE(p_notes, ''),
    auth.uid()
  )
  RETURNING id INTO v_payment_id;

  RETURN v_payment_id;
END;
$$;

REVOKE ALL ON FUNCTION public.record_payment(UUID, NUMERIC, DATE, TEXT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.record_payment(UUID, NUMERIC, DATE, TEXT, TEXT, TEXT) TO authenticated;

-- -----------------------------------------------------------------------------
-- 7. Trigger: Automatically recalculate loan balance & status on payment changes
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.recalculate_loan_balance(p_loan_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_loan RECORD;
  v_total_paid NUMERIC(14, 2);
  v_outstanding NUMERIC(14, 2);
  v_installments_covered INTEGER;
  v_next_due DATE;
  v_new_status TEXT;
BEGIN
  SELECT * INTO v_loan FROM public.loans WHERE id = p_loan_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  SELECT COALESCE(SUM(amount), 0)
  INTO v_total_paid
  FROM public.payments
  WHERE loan_id = p_loan_id;

  v_outstanding := GREATEST(0, ROUND(v_loan.total_payable - v_total_paid, 2));

  IF v_outstanding <= 0.01 THEN
    v_outstanding := 0;
    v_next_due := NULL;
    v_new_status := 'Closed';
  ELSE
    v_installments_covered := LEAST(
      v_loan.tenure_months - 1,
      FLOOR((v_total_paid + 0.01) / v_loan.emi_amount)::INTEGER
    );
    v_next_due := (v_loan.disbursed_date + ((v_installments_covered + 1) * INTERVAL '1 month'))::DATE;
    IF v_next_due < CURRENT_DATE THEN
      v_new_status := 'Overdue';
    ELSE
      v_new_status := 'Active';
    END IF;
  END IF;

  UPDATE public.loans
  SET
    total_paid = v_total_paid,
    outstanding_balance = v_outstanding,
    next_due_date = v_next_due,
    status = v_new_status
  WHERE id = p_loan_id;
END;
$$;

REVOKE ALL ON FUNCTION public.recalculate_loan_balance(UUID) FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.sync_loan_after_payment()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.loan_id IS DISTINCT FROM NEW.loan_id THEN
      PERFORM public.recalculate_loan_balance(OLD.loan_id);
    END IF;
    PERFORM public.recalculate_loan_balance(NEW.loan_id);
  ELSIF TG_OP = 'DELETE' THEN
    PERFORM public.recalculate_loan_balance(OLD.loan_id);
  ELSE
    PERFORM public.recalculate_loan_balance(NEW.loan_id);
  END IF;

  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_loan_on_payment_insert ON public.payments;
CREATE TRIGGER trg_sync_loan_on_payment_insert
  AFTER INSERT ON public.payments
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_loan_after_payment();

DROP TRIGGER IF EXISTS trg_sync_loan_on_payment_update ON public.payments;
CREATE TRIGGER trg_sync_loan_on_payment_update
  AFTER UPDATE ON public.payments
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_loan_after_payment();

DROP TRIGGER IF EXISTS trg_sync_loan_on_payment_delete ON public.payments;
CREATE TRIGGER trg_sync_loan_on_payment_delete
  AFTER DELETE ON public.payments
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_loan_after_payment();

-- -----------------------------------------------------------------------------
-- 8. Row Level Security (RLS)
-- Only authenticated users can read and write records.
-- -----------------------------------------------------------------------------
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.loan_applications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.loans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;

-- PostgREST requires explicit schema/table privileges in addition to RLS policies.
-- These grants are required for authenticated browser sessions to access the tables.
GRANT USAGE ON SCHEMA public TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  public.profiles,
  public.customers,
  public.loan_applications,
  public.loans,
  public.payments
TO authenticated;

-- Profiles policies
DROP POLICY IF EXISTS "Authenticated users can view profiles" ON public.profiles;
CREATE POLICY "Authenticated users can view profiles"
  ON public.profiles FOR SELECT
  TO authenticated
  USING (true);

DROP POLICY IF EXISTS "Users can insert own profile" ON public.profiles;
CREATE POLICY "Users can insert own profile"
  ON public.profiles FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = id);

DROP POLICY IF EXISTS "Users can update own profile" ON public.profiles;
CREATE POLICY "Users can update own profile"
  ON public.profiles FOR UPDATE
  TO authenticated
  USING (auth.uid() = id)
  WITH CHECK (auth.uid() = id);

-- Customers policies
DROP POLICY IF EXISTS "Authenticated users can select customers" ON public.customers;
CREATE POLICY "Authenticated users can select customers"
  ON public.customers FOR SELECT
  TO authenticated
  USING (true);

DROP POLICY IF EXISTS "Authenticated users can insert customers" ON public.customers;
CREATE POLICY "Authenticated users can insert customers"
  ON public.customers FOR INSERT
  TO authenticated
  WITH CHECK (auth.role() = 'authenticated');

DROP POLICY IF EXISTS "Authenticated users can update customers" ON public.customers;
CREATE POLICY "Authenticated users can update customers"
  ON public.customers FOR UPDATE
  TO authenticated
  USING (true)
  WITH CHECK (auth.role() = 'authenticated');

DROP POLICY IF EXISTS "Authenticated users can delete customers" ON public.customers;
CREATE POLICY "Authenticated users can delete customers"
  ON public.customers FOR DELETE
  TO authenticated
  USING (true);

-- Loan applications policies
DROP POLICY IF EXISTS "Authenticated users can select loan_applications" ON public.loan_applications;
CREATE POLICY "Authenticated users can select loan_applications"
  ON public.loan_applications FOR SELECT
  TO authenticated
  USING (true);

DROP POLICY IF EXISTS "Authenticated users can insert loan_applications" ON public.loan_applications;
CREATE POLICY "Authenticated users can insert loan_applications"
  ON public.loan_applications FOR INSERT
  TO authenticated
  WITH CHECK (auth.role() = 'authenticated');

DROP POLICY IF EXISTS "Authenticated users can update loan_applications" ON public.loan_applications;
CREATE POLICY "Authenticated users can update loan_applications"
  ON public.loan_applications FOR UPDATE
  TO authenticated
  USING (true)
  WITH CHECK (auth.role() = 'authenticated');

DROP POLICY IF EXISTS "Authenticated users can delete loan_applications" ON public.loan_applications;
CREATE POLICY "Authenticated users can delete loan_applications"
  ON public.loan_applications FOR DELETE
  TO authenticated
  USING (true);

-- Loans policies
DROP POLICY IF EXISTS "Authenticated users can select loans" ON public.loans;
CREATE POLICY "Authenticated users can select loans"
  ON public.loans FOR SELECT
  TO authenticated
  USING (true);

DROP POLICY IF EXISTS "Authenticated users can insert loans" ON public.loans;
CREATE POLICY "Authenticated users can insert loans"
  ON public.loans FOR INSERT
  TO authenticated
  WITH CHECK (auth.role() = 'authenticated');

DROP POLICY IF EXISTS "Authenticated users can update loans" ON public.loans;
CREATE POLICY "Authenticated users can update loans"
  ON public.loans FOR UPDATE
  TO authenticated
  USING (true)
  WITH CHECK (auth.role() = 'authenticated');

DROP POLICY IF EXISTS "Authenticated users can delete loans" ON public.loans;
CREATE POLICY "Authenticated users can delete loans"
  ON public.loans FOR DELETE
  TO authenticated
  USING (true);

-- Payments policies
DROP POLICY IF EXISTS "Authenticated users can select payments" ON public.payments;
CREATE POLICY "Authenticated users can select payments"
  ON public.payments FOR SELECT
  TO authenticated
  USING (true);

DROP POLICY IF EXISTS "Authenticated users can insert payments" ON public.payments;
CREATE POLICY "Authenticated users can insert payments"
  ON public.payments FOR INSERT
  TO authenticated
  WITH CHECK (auth.role() = 'authenticated');

DROP POLICY IF EXISTS "Authenticated users can update payments" ON public.payments;
CREATE POLICY "Authenticated users can update payments"
  ON public.payments FOR UPDATE
  TO authenticated
  USING (true)
  WITH CHECK (auth.role() = 'authenticated');

DROP POLICY IF EXISTS "Authenticated users can delete payments" ON public.payments;
CREATE POLICY "Authenticated users can delete payments"
  ON public.payments FOR DELETE
  TO authenticated
  USING (true);

-- Refresh PostgREST schema cache immediately
NOTIFY pgrst, 'reload schema';
