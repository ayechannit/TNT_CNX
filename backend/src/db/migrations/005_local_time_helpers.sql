-- 005: shop-local time helpers for SQL (CNX = Asia/Bangkok, UTC+7).
--
-- The database session runs in UTC, but every timestamp column holds shop
-- wall-clock time (see backend/src/lib/localTime.js). Later migrations
-- (defaults, triggers, report functions) stamp the time with cnx_now() /
-- cnx_today() instead of a bare now(), which would be 7 hours behind.
-- Same role as MDY's mdy_now()/mdy_today() (MDY migration 0011).
--
-- Changes no data. Safe to re-run.
-- Run by hand in the Supabase SQL editor, before 006.

CREATE OR REPLACE FUNCTION public.cnx_now()
RETURNS timestamp LANGUAGE sql STABLE AS $$
  SELECT (now() AT TIME ZONE 'Asia/Bangkok')::timestamp;
$$;

CREATE OR REPLACE FUNCTION public.cnx_today()
RETURNS date LANGUAGE sql STABLE AS $$
  SELECT public.cnx_now()::date;
$$;
