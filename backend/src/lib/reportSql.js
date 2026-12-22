// Pieces shared by the report definitions (controllers/reportsController.js
// and controllers/moreReports.js). MDY keeps these as database views and
// functions (mdy_sale_lines, mdy_stock_cost, mdy_stock_moves); CNX keeps its
// report SQL in JS, so they are SQL text to embed.

const ROW_LIMIT = 5000;

function need(query, name) {
  const v = query[name];
  if (v === undefined || v === null || v === "") throw Object.assign(new Error(`${name} is required`), { status: 400 });
  return v;
}
function opt(query, name, fallback = null) {
  const v = query[name];
  return v === undefined || v === "" ? fallback : v;
}

// Date range + optional branch (blank = all branches): $1 from, $2 to, $3 branch.
const SALES_PARAMS = [
  { name: "fromDate", type: "date", required: true },
  { name: "toDate", type: "date", required: true },
  { name: "branchId", type: "branch", required: false },
];
function salesValues(q) {
  return { values: [need(q, "fromDate"), need(q, "toDate"), opt(q, "branchId")] };
}

// A report's build(): its SQL plus the values a params function gives.
function withSql(text, valuesOf) {
  return (q) => ({ text, values: valuesOf(q).values });
}

// Every sale line from $1 to $2 (optional branch $3) with its share of the
// invoice discount (MDY 0032's mdy_sale_lines). A promotion stores each
// line's discount: those are used as they are. Any other invoice discount
// (manual / member) is shared by line amount, rounded to whole baht, the
// rounding left on the biggest line so the lines add up to the invoice
// discount exactly. Use as a sub-query: FROM (${SALE_LINES}) l
const SALE_LINES = `
  WITH x AS (
    SELECT h."SaleID" AS sale_id, d."SaleDtlID" AS dtl_id, h."SaleDate"::date AS sale_date, h."SaleCode"::text AS sale_code,
           h."BranchID" AS branch_id, h."PatientID" AS patient_id, h."SalesPersonID" AS sales_person_id,
           h."CreateUser"::text AS create_user, h."Note"::text AS note, d."StockCode"::int AS stock_id,
           d."Qty" AS qty, COALESCE(d."Price", 0) AS price, d."Amount" AS amount,
           COALESCE(h."Discount", 0) AS hd, COALESCE(d."Discount", 0) AS ld,
           sum(d."Amount") OVER w AS tot, sum(COALESCE(d."Discount", 0)) OVER w AS ldsum,
           row_number() OVER (PARTITION BY h."SaleID" ORDER BY d."Amount" DESC, d."SaleDtlID") AS rn
      FROM "SaleHdr" h JOIN "SaleDtl" d ON d."SaleHDRID" = h."SaleID"
     WHERE h."SaleDate"::date BETWEEN $1::date AND $2::date AND ($3::int IS NULL OR h."BranchID" = $3::int)
    WINDOW w AS (PARTITION BY h."SaleID")
  ), s AS (
    SELECT x.*, CASE WHEN ldsum = hd THEN ld WHEN tot = 0 THEN 0 ELSE round(hd * amount / tot) END AS share FROM x
  ), f AS (
    SELECT s.*, CASE WHEN rn = 1 THEN hd - (sum(share) OVER (PARTITION BY sale_id) - share) ELSE share END AS discount FROM s
  )
  SELECT sale_id, dtl_id, sale_date, sale_code, branch_id, patient_id, sales_person_id, create_user, note, stock_id,
         qty, price, amount, discount, amount - discount AS net
    FROM f`;

// An item's cost = weighted average of what was paid for it on every
// (not deleted) purchase, all branches (MDY 0020's mdy_stock_cost).
const STOCK_COST = `
  SELECT d."StockCode"::int AS "StockID", round(sum(d."Amount") / NULLIF(sum(d."Qty"), 0), 2) AS "AvgCost"
    FROM "PurchaseDtl" d
   WHERE d."Qty" > 0
   GROUP BY d."StockCode"::int`;

// Each sale line with its cost: the cost saved on the line when it was sold
// (migration 011), else the item's average cost now (MDY's mdy_sale_lines
// view). Filter it from outside: FROM (${SALE_LINE_COST}) l WHERE l."SaleDate" ...
const SALE_LINE_COST = `
  SELECT h."SaleID", h."SaleDate"::date AS "SaleDate", h."BranchID", h."PatientID", d."StockCode"::int AS "StockID",
         d."Qty", d."Amount" - COALESCE(d."Discount", 0) AS "NetAmount",
         d."Qty" * COALESCE(d."CostPrice", sc."AvgCost", 0) AS "Cost"
    FROM "SaleHdr" h JOIN "SaleDtl" d ON d."SaleHDRID" = h."SaleID"
    LEFT JOIN (${STOCK_COST}) sc ON sc."StockID" = d."StockCode"::int`;

// Every stock movement, one row each, with the same rules as Stock Balance
// As Of Date: a transfer leaves the source when created and arrives when
// received (Done); an adjustment moves the difference (MDY's mdy_stock_moves).
const STOCK_MOVES = `
  SELECT h."PurchaseDate"::date AS "MoveDate", h."BranchID", d."StockCode"::int AS "StockID",
         'Purchase'::text AS "Kind", h."PurchaseCode"::text AS "Voucher", d."Qty" AS "QtyIn", 0::numeric AS "QtyOut",
         d."Amount", h."CreateUser"::text AS "By", h."CreateDate" AS "At"
    FROM "PurchaseHdr" h JOIN "PurchaseDtl" d ON d."PurchaseHDRID" = h."PurchaseID"
  UNION ALL
  SELECT h."SaleDate"::date, h."BranchID", d."StockCode"::int, 'Sale', h."SaleCode", 0, d."Qty", d."Amount", h."CreateUser", h."CreateDate"
    FROM "SaleHdr" h JOIN "SaleDtl" d ON d."SaleHDRID" = h."SaleID"
  UNION ALL
  SELECT h."ReturnDate"::date, h."BranchID", d."StockID", 'Sale Return', h."SaleCode", d."Qty", 0, d."Amount", h."CreateUser", h."CreateDate"
    FROM "SaleReturnHDR" h JOIN "SaleReturnDtl" d ON d."SaleReturnHdrID" = h."SaleReturnHDRID"
  UNION ALL
  SELECT h."Date"::date, h."BranchID", d."StockCode"::int,
         CASE WHEN h."Type" = 'DAMAGE' THEN 'Damage' ELSE 'Return to Supplier' END, h."ReturnCode", 0, d."Qty", d."Amount", h."CreateUser", h."CreateDate"
    FROM "ReturnHdr" h JOIN "ReturnDtl" d ON d."ReturnHDRID" = h."ReturnID"
  UNION ALL
  SELECT h."TransferDate"::date, h."FromBranchID", d."FK_StockCode"::int, 'Transfer Out', h."TransferCode", 0, d."Qty", d."Total", h."CreateUser", h."CreateDate"
    FROM "TransferHdr" h JOIN "TransferDtl" d ON d."TransferHdrID" = h."TransferID"
  UNION ALL
  SELECT h."TransferDate"::date, h."ToBranchID", d."FK_StockCode"::int, 'Transfer In', h."TransferCode", d."Qty", 0, d."Total", h."UpdateUser", h."UpdateDate"
    FROM "TransferHdr" h JOIN "TransferDtl" d ON d."TransferHdrID" = h."TransferID"
   WHERE h."TransferStatus" = 'Done'
  UNION ALL
  SELECT a."AdjustmentDate"::date, a."BranchID", a."StockID", 'Adjustment', 'ADJ-' || a."AdjustmentID",
         GREATEST(a."AdjustedQty" - a."CurrentQty", 0), GREATEST(a."CurrentQty" - a."AdjustedQty", 0), NULL, a."CreateUser", a."CreateDate"
    FROM "Adjustment" a`;

module.exports = {
  ROW_LIMIT, need, opt, SALES_PARAMS, salesValues, withSql,
  SALE_LINES, STOCK_COST, SALE_LINE_COST, STOCK_MOVES,
};
