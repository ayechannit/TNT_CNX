-- 006: soft delete + restore for everything the app deletes.
-- Ported from MDY migration 0016 (design: TNT_MDY docs/superpowers/specs/
-- 2026-12-16-soft-delete-design.md). In CNX the delete/restore logic lives
-- in the backend controllers (they share lib/stockBalance.js with every
-- other stock movement), so this file holds only the table changes - none
-- of MDY's delete_*/restore_* SQL functions.
--
-- VOUCHER TABLES are renamed "<name>_all" and a view with the old name shows
-- only rows that are not deleted. Every existing report and API query keeps
-- using the old name, so deleted vouchers drop out of all of them without
-- any query being edited. Inserts/updates/deletes through the views work
-- like the tables (simple views are auto-updatable: serial ids, RETURNING,
-- FOR UPDATE all work). Indexes, unique voucher codes (002) and serial
-- sequences move with the renamed tables, so a deleted voucher still holds
-- its code.
--
--   !! When you later add a column to one of these tables, run
--   !!   ALTER TABLE "<name>_all" ADD COLUMN ...;
--   !!   CREATE OR REPLACE VIEW "<name>" AS SELECT * FROM "<name>_all" WHERE NOT "IsDeleted";
--   !! A view's SELECT * is frozen at creation and won't show new columns.
--
-- MASTER TABLES (stock, supplier, customer, ...) only get the flag columns:
-- old vouchers must keep showing names of deleted items, so these are hidden
-- in lists/search/dropdowns by the API instead.
--
-- Every row a voucher delete hides is stamped DeletedRef = '<type>:<id>'
-- (header, lines, optic row, payments), so restore brings back exactly those.
--
-- Existing data: the 4 legacy expenses with status = 'delete' (and any stock
-- with status = 'delete') are marked deleted. Nothing else changes.
-- Safe to re-run (each step checks whether it was already done).
--
-- Run by hand in the Supabase SQL editor AFTER 005 and BEFORE deploying the
-- matching backend/frontend (the new code reads "IsDeleted").

BEGIN;

-- ---------------------------------------------------------------- flags ----
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['SaleHdr','SaleDtl','OpticSale','PurchaseHdr','PurchaseDtl','ReturnHdr','ReturnDtl',
                           'SaleReturnHDR','SaleReturnDtl','TransferHdr','TransferDtl','Payment','Expense'] LOOP
    -- Only once: skip when "<t>" is already the view.
    IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
               WHERE n.nspname = 'public' AND c.relname = t AND c.relkind = 'r') THEN
      EXECUTE format('ALTER TABLE public.%I RENAME TO %I', t, t || '_all');
    END IF;
    EXECUTE format('ALTER TABLE public.%I
                      ADD COLUMN IF NOT EXISTS "IsDeleted" boolean NOT NULL DEFAULT false,
                      ADD COLUMN IF NOT EXISTS "DeletedBy" character varying(50),
                      ADD COLUMN IF NOT EXISTS "DeletedDate" timestamp without time zone,
                      ADD COLUMN IF NOT EXISTS "DeletedRef" character varying(60)', t || '_all');
  END LOOP;

  FOREACH t IN ARRAY ARRAY['StockMaster','SupplierMaster','PatientMaster','CategoryMaster','Branch','ExpenseType','UserMaster'] LOOP
    EXECUTE format('ALTER TABLE public.%I
                      ADD COLUMN IF NOT EXISTS "IsDeleted" boolean NOT NULL DEFAULT false,
                      ADD COLUMN IF NOT EXISTS "DeletedBy" character varying(50),
                      ADD COLUMN IF NOT EXISTS "DeletedDate" timestamp without time zone', t);
  END LOOP;
END $$;

-- The legacy app soft-deleted expenses and stock with status = 'delete'.
UPDATE "Expense_all" SET "IsDeleted" = true, "DeletedRef" = 'expense:' || expenseid
 WHERE status = 'delete' AND NOT "IsDeleted";
UPDATE "StockMaster" SET "IsDeleted" = true WHERE status = 'delete' AND NOT "IsDeleted";

-- ---------------------------------------------------------------- views ----
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['SaleHdr','SaleDtl','OpticSale','PurchaseHdr','PurchaseDtl','ReturnHdr','ReturnDtl',
                           'SaleReturnHDR','SaleReturnDtl','TransferHdr','TransferDtl','Payment','Expense'] LOOP
    -- security_invoker: callers' own rights/RLS apply (a plain view would run
    -- as its owner and bypass RLS for Supabase's public API roles). The
    -- backend connects as the owner, so it is unaffected.
    EXECUTE format('CREATE OR REPLACE VIEW public.%I WITH (security_invoker = true) AS
                      SELECT * FROM public.%I WHERE NOT "IsDeleted"', t, t || '_all');
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM anon', t);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM authenticated', t);
    END IF;
  END LOOP;
END $$;

-- -------------------------------------------------------------- indexes ----
-- Only deleted rows are indexed, so these stay tiny: restore finds a
-- voucher's rows by DeletedRef, the Deleted Records screen lists by date.
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['SaleHdr','SaleDtl','OpticSale','PurchaseHdr','PurchaseDtl','ReturnHdr','ReturnDtl',
                           'SaleReturnHDR','SaleReturnDtl','TransferHdr','TransferDtl','Payment','Expense'] LOOP
    EXECUTE format('CREATE INDEX IF NOT EXISTS %I ON public.%I ("DeletedRef") WHERE "DeletedRef" IS NOT NULL',
                   lower(t) || '_all_deletedref_idx', t || '_all');
    EXECUTE format('CREATE INDEX IF NOT EXISTS %I ON public.%I ("DeletedDate") WHERE "IsDeleted"',
                   lower(t) || '_all_deleted_idx', t || '_all');
  END LOOP;
  FOREACH t IN ARRAY ARRAY['StockMaster','SupplierMaster','PatientMaster','CategoryMaster','Branch','ExpenseType','UserMaster'] LOOP
    EXECUTE format('CREATE INDEX IF NOT EXISTS %I ON public.%I ("DeletedDate") WHERE "IsDeleted"',
                   lower(t) || '_deleted_idx', t);
  END LOOP;
END $$;

-- ----------------------------------------------------- permission backfill ----
-- New per-action permissions start out matching what each user could do
-- before, so nobody loses access on deploy day. Admins can untick them.
--   legacy "Delete"          -> the six voucher delete permissions
--   FrmSupplier              -> CreateSupplier
--   FrmCustomer or FrmSale   -> CreateCustomer (the Sale screen's "+ New")
-- Users with no screen permissions at all (superusers, e.g. admin) need
-- nothing: they can do everything.
INSERT INTO "UserRole"(userid, formname, createuser, createdate)
SELECT DISTINCT r.userid, p.formname, 'migration-006', public.cnx_now()
  FROM "UserRole" r
  JOIN (VALUES ('Delete','DeleteSale'), ('Delete','DeletePurchase'), ('Delete','DeleteReturn'),
               ('Delete','DeleteSaleReturn'), ('Delete','DeleteTransfer'), ('Delete','DeleteExpense'),
               ('FrmSupplier','CreateSupplier'),
               ('FrmCustomer','CreateCustomer'), ('FrmSale','CreateCustomer')) AS p(source, formname)
    ON p.source = r.formname
 WHERE NOT EXISTS (SELECT 1 FROM "UserRole" x WHERE x.userid = r.userid AND x.formname = p.formname);

COMMIT;
