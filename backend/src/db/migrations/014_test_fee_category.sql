-- 014: Two types of test fee, set per category on the Category screen. Same as
-- part 1 of TNT_MDY migration 0034.
--   SHOP   = the shop's own income
--   REFUND = paid on to the doctor in full
--   blank  = not a test fee
--
-- The Test Fees Report lists both, each with its own total. Daily Profit and
-- the Finance Balance Sheet treat the REFUND categories as they treated
-- category number 2 before. Starting values: category 2 "Service (Refund)" =
-- REFUND, the categories named "test fee" = SHOP. Only the first run sets
-- them, so a re-run keeps the shop's own choices.
--
-- Run by hand in the Supabase SQL editor, AFTER 013 and BEFORE deploying.
-- Safe to run more than once.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                  WHERE table_schema = 'public' AND table_name = 'CategoryMaster' AND column_name = 'TestFeeType') THEN
    ALTER TABLE public."CategoryMaster" ADD COLUMN "TestFeeType" character varying(10)
      CHECK ("TestFeeType" IN ('SHOP', 'REFUND'));
    EXECUTE $q$UPDATE public."CategoryMaster" SET "TestFeeType" = 'SHOP' WHERE btrim("CategoryName") ILIKE 'test fee%'$q$;
    EXECUTE $q$UPDATE public."CategoryMaster" SET "TestFeeType" = 'REFUND' WHERE "CategoryID" = 2$q$;
  END IF;
END $$;
