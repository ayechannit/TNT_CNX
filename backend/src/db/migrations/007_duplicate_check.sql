-- 007: duplicate warning when saving a customer or supplier.
-- Ported from MDY migration 0017 (same functions, same names).
--
-- The screens call these before saving and, when anything matches, show the
-- matches with "Save anyway" / "Cancel" - a warning, not a rule.
--   Customers: same phone number (digits only; spaces/dashes ignored).
--     Not the name: many different people share names.
--   Suppliers: same name (case/extra spaces ignored) or same phone number.
-- Deleted records (006) and the record being edited don't count.
-- Phone numbers with fewer than 6 digits are too short to compare.
--
-- Changes no data. Safe to re-run.
-- Run by hand in the Supabase SQL editor AFTER 006.

-- Lets the phone lookup use an index instead of reading every customer.
CREATE INDEX IF NOT EXISTS patientmaster_phone_digits_idx
  ON public."PatientMaster" ((regexp_replace("PhoneNo", '\D', '', 'g')));

CREATE OR REPLACE FUNCTION public.find_duplicate_customers(p_phone text, p_exclude_id integer)
RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'PatientID', p."PatientID", 'PatientName', p."PatientName", 'PhoneNo', p."PhoneNo", 'memberID', p."memberID")
         ORDER BY p."PatientID"), '[]'::jsonb)
    FROM (
      SELECT * FROM "PatientMaster"
       WHERE length(regexp_replace(COALESCE(p_phone, ''), '\D', '', 'g')) >= 6
         AND regexp_replace("PhoneNo", '\D', '', 'g') = regexp_replace(p_phone, '\D', '', 'g')
         AND NOT "IsDeleted"
         AND "PatientID" IS DISTINCT FROM p_exclude_id
       ORDER BY "PatientID"
       LIMIT 20
    ) p;
$$;

CREATE OR REPLACE FUNCTION public.find_duplicate_suppliers(p_name text, p_phone text, p_exclude_id integer)
RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'SupplierID', s."SupplierID", 'SupplierName', s."SupplierName", 'PhoneNo', s."PhoneNo")
         ORDER BY s."SupplierID"), '[]'::jsonb)
    FROM "SupplierMaster" s
   WHERE NOT s."IsDeleted"
     AND s."SupplierID" IS DISTINCT FROM p_exclude_id
     AND (
       (btrim(COALESCE(p_name, '')) <> ''
        AND lower(regexp_replace(btrim(s."SupplierName"), '\s+', ' ', 'g')) = lower(regexp_replace(btrim(p_name), '\s+', ' ', 'g')))
       OR (length(regexp_replace(COALESCE(p_phone, ''), '\D', '', 'g')) >= 6
           AND regexp_replace(s."PhoneNo", '\D', '', 'g') = regexp_replace(p_phone, '\D', '', 'g'))
     );
$$;
