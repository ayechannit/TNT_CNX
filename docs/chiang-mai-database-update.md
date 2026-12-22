# Chiang Mai: database update before deploying

The new Chiang Mai version (branch `mdy-parity`) needs database scripts that are **not yet run** on the Chiang Mai Supabase.
**Run them before deploying.** If the new version is deployed first, parts of it will fail.

Scripts are in `backend/src/db/migrations/`. Status checked on the Chiang Mai database on **22 December 2026**.

## Scripts to run, in this order

Run one at a time. Wait for "Success" before the next one. Stop if there is an error, and do not skip a script.

| Done | Script | What it adds |
|---|---|---|
| [ ] | `005_local_time_helpers.sql` | Thailand time for the later scripts. **Needed before 006** |
| [ ] | `006_soft_delete.sql` | Delete and restore (Deleted Records) |
| [ ] | `007_duplicate_check.sql` | Warning for a duplicate customer or supplier |
| [ ] | `008_add_power_and_prescription.sql` | ADD power, and the customer's eye power record |
| [ ] | `009_sales_person_and_stock_group.sql` | Sales Person, Stock Group |
| [ ] | `010_promotions_and_sales_targets.sql` | Promotions, Sales Targets |
| [ ] | `011_reports_and_internal_control.sql` | Cost of each sale line, Activity Log, Price Change History |
| [ ] | `012_cash_and_bank.sql` | Cash and bank accounts, cash transfers |
| [ ] | `013_accounting.sql` | Accounting. Large script: it may take a while |

## Do not run these

| Script | Why |
|---|---|
| `002` | Already run |
| `003_shift_utc_timestamps_to_local.sql` | Looks already done: the saved sale times are normal shop hours. **Running it twice makes the times wrong** |
| `014_test_fee_category.sql` | Already run ("Service (Refund)" = Refund to doctor, "test fee" = Shop) |
| Any script from `TNT_MDY` (`0001` to `0035`) | Those are for Mandalay only |

Not needed for the deploy:
- `001`: run, except 2 indexes that only affect speed (`idx_saledtl_hdr`, `idx_salereturnhdr_salecode`). Safe to run again.
- `004_repair_missing_stock_balances.sql`: repairs wrong stock quantities. On 22 December 2026 all 1,102 balances were already correct, so there is nothing to repair.

## Before starting

- [ ] Do it after the shop closes, so nobody is saving sales.
- [ ] Take a Supabase backup of Chiang Mai.
- [ ] Best: try all the scripts and the new version on a copy of the database first.
- [ ] Check the project name at the top of the Supabase page is **Chiang Mai**, not Mandalay.

## Steps

1. Run `005` to `013` in order, using the table above.
2. Check they worked: run the query below. Every column must be `true`.
3. Push `mdy-parity` to GitHub and merge it into `main`.
4. Deploy.
5. Check the live site, using the list below.

```sql
SELECT to_regproc('public.cnx_now')              IS NOT NULL AS s005,
       to_regclass('public."SaleHdr_all"')       IS NOT NULL AS s006,
       to_regproc('public.find_duplicate_customers') IS NOT NULL AS s007,
       to_regclass('public."PatientPrescription"') IS NOT NULL AS s008,
       to_regclass('public."SalesPerson"')       IS NOT NULL AS s009,
       to_regclass('public."SalesTarget"')       IS NOT NULL AS s010,
       to_regclass('public."ActivityLog"')       IS NOT NULL AS s011,
       to_regclass('public."MoneyAccount"')      IS NOT NULL AS s012,
       to_regclass('public.gl_lines')            IS NOT NULL AS s013,
       EXISTS (SELECT 1 FROM information_schema.columns
                WHERE table_name = 'CategoryMaster' AND column_name = 'TestFeeType') AS s014;
```

## After deploying

- [ ] Sign in, open the Sale screen and make one small test sale, then delete it.
- [ ] Reports > Sales: the new names are there (Sales By Product, Discount Report, Test Fees Report, Supplier Payables Report).
- [ ] Reports > Customers: Member Usage Report opens.
- [ ] Inventory > Category: "Service (Refund)" shows *Refund to doctor*.
- [ ] People > Sales Person: add the shop's sales persons.
- [ ] Inventory > Category: fill in the blank Groups.
- [ ] The shop has no test fee item yet: add one under the right category if they charge test fees.
- [ ] Staff enter every payment to the doctor as an **Expense**. The amount is the "Refund to doctor" total on the Test Fees Report.
