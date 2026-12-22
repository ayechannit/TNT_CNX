const {
  ROW_LIMIT, need, opt, SALES_PARAMS, salesValues, withSql,
  SALE_LINES, STOCK_COST, SALE_LINE_COST, STOCK_MOVES,
} = require("../lib/reportSql");

// Reports ported from TNT_MDY (Phase 4, Dec 2026): MDY's report_<key>
// functions from 0018 (sales), 0020 (customers, stock, profitability), 0021
// (internal control), 0024 and 0032, as SQL text. Merged into the Reports
// list by reportsController.js. Every report ends in LIMIT ROW_LIMIT.

const SQL_discount_by_invoice = `
  SELECT t.* FROM (
    SELECT to_char(h."SaleDate"::date, 'YYYY-MM-DD') AS "SaleDate", h."SaleCode", p."PatientName" AS "CustomerName",
           h."TotalAmount" + h."Discount" - h."Tax" AS "Gross", h."Discount",
           CASE WHEN h."TotalAmount" + h."Discount" - h."Tax" = 0 THEN 0
                ELSE round(h."Discount" * 100 / (h."TotalAmount" + h."Discount" - h."Tax"), 1) END AS "DiscountPercent",
           h."TotalAmount" AS "Net",
           CASE WHEN pr."Code" IS NOT NULL THEN 'Promotion ' || pr."Code"
                WHEN EXISTS (SELECT 1 FROM "OpticSale" o WHERE o.salehdrid = h."SaleID" AND COALESCE(o.memberid, '') <> '')
                THEN 'Member' ELSE 'Manual' END AS "Kind",
           h."Note" AS "Remark"
      FROM "SaleHdr" h
      LEFT JOIN "PatientMaster" p ON p."PatientID" = h."PatientID"
      LEFT JOIN "Promotion" pr ON pr."PromotionID" = h."PromotionID"
     WHERE h."Discount" > 0
       AND h."SaleDate"::date BETWEEN $1::date AND $2::date AND ($3::int IS NULL OR h."BranchID" = $3::int)
     ORDER BY h."SaleDate", h."SaleCode"
     LIMIT ${ROW_LIMIT}
  ) t`;

const SQL_foc_by_category = `
  SELECT t.* FROM (
    SELECT to_char(h."SaleDate"::date, 'YYYY-MM-DD') AS "SaleDate", h."SaleCode", p."PatientName" AS "CustomerName",
           COALESCE(c."CategoryName", '(no category)') AS "CategoryName", s."StockCode", s."StockName",
           d."Qty", d."Qty" * COALESCE(s.sellprice, 0) AS "Value", sp."Name" AS "SalesPerson"
      FROM "SaleHdr" h
      JOIN "SaleDtl" d ON d."SaleHDRID" = h."SaleID"
      JOIN "StockMaster" s ON s."StockID" = d."StockCode"::integer
      LEFT JOIN "CategoryMaster" c ON c."CategoryID" = s."CategoryID"
      LEFT JOIN "PatientMaster" p ON p."PatientID" = h."PatientID"
      LEFT JOIN "SalesPerson" sp ON sp."SalesPersonID" = h."SalesPersonID"
     WHERE d."Price" = 0
       AND h."SaleDate"::date BETWEEN $1::date AND $2::date AND ($3::int IS NULL OR h."BranchID" = $3::int)
       AND ($4::int IS NULL OR s."CategoryID" = $4::int)
     ORDER BY h."SaleDate", h."SaleCode", d."SaleDtlID"
     LIMIT ${ROW_LIMIT}
  ) t`;

const SQL_promotion = `
  SELECT t.* FROM (
    SELECT to_char(h."SaleDate"::date, 'YYYY-MM-DD') AS "SaleDate", h."SaleCode", pr."Code" AS "PromotionCode",
           pr."Name" AS "PromotionName", p."PatientName" AS "CustomerName",
           s."StockCode", s."StockName", d."Qty", d."Price", d."Amount", d."Discount", d."Amount" - d."Discount" AS "Net"
      FROM "SaleHdr" h
      JOIN "Promotion" pr ON pr."PromotionID" = h."PromotionID"
      JOIN "SaleDtl" d ON d."SaleHDRID" = h."SaleID" AND d."Discount" > 0
      LEFT JOIN "StockMaster" s ON s."StockID" = d."StockCode"::integer
      LEFT JOIN "PatientMaster" p ON p."PatientID" = h."PatientID"
     WHERE h."SaleDate"::date BETWEEN $1::date AND $2::date AND ($3::int IS NULL OR h."BranchID" = $3::int)
       AND (NULLIF(btrim($4::text), '') IS NULL OR lower(pr."Code") = lower(btrim($4::text)))
     ORDER BY h."SaleDate", h."SaleCode", s."StockName"
     LIMIT ${ROW_LIMIT}
  ) t`;

const SQL_sale_return_by_invoice = `
  SELECT t.* FROM (
    SELECT to_char(rh."ReturnDate"::date, 'YYYY-MM-DD') AS "ReturnDate", rh."SaleCode",
           to_char(h."SaleDate"::date, 'YYYY-MM-DD') AS "SaleDate", p."PatientName" AS "CustomerName",
           s."StockCode", s."StockName", rd."Qty", rd."Price", rd."Amount", rh."Note"
      FROM "SaleReturnHDR" rh
      JOIN "SaleReturnDtl" rd ON rd."SaleReturnHdrID" = rh."SaleReturnHDRID"
      LEFT JOIN "SaleHdr_all" h ON h."SaleCode" = rh."SaleCode"
      LEFT JOIN "PatientMaster" p ON p."PatientID" = rh."PatientID"
      LEFT JOIN "StockMaster" s ON s."StockID" = rd."StockID"
     WHERE rh."ReturnDate"::date BETWEEN $1::date AND $2::date AND ($3::int IS NULL OR rh."BranchID" = $3::int)
     ORDER BY rh."ReturnDate", rh."SaleCode", s."StockName"
     LIMIT ${ROW_LIMIT}
  ) t`;

// Bands in baht (MDY's are in kyat): CNX's typical invoice is about 2,000.
const SQL_sales_by_amount = `
  WITH ranges(n, label, lo, hi) AS (
    VALUES (1, 'Under 1,000', NULL::numeric, 1000::numeric),
           (2, '1,000 - 1,999', 1000, 2000),
           (3, '2,000 - 4,999', 2000, 5000),
           (4, '5,000 - 9,999', 5000, 10000),
           (5, '10,000 and above', 10000, NULL)
  ), s AS (
    SELECT h."TotalAmount" AS net FROM "SaleHdr" h
     WHERE h."SaleDate"::date BETWEEN $1::date AND $2::date AND ($3::int IS NULL OR h."BranchID" = $3::int)
  ), grand AS (SELECT sum(net) AS total FROM s)
  SELECT t.* FROM (
    SELECT r.label AS "AmountRange",
           count(s.net) AS "Invoices",
           COALESCE(sum(s.net), 0) AS "Net",
           CASE WHEN COALESCE((SELECT total FROM grand), 0) = 0 THEN 0
                ELSE round(COALESCE(sum(s.net), 0) * 100 / (SELECT total FROM grand), 1) END AS "Percent"
      FROM ranges r
      LEFT JOIN s ON (r.lo IS NULL OR s.net >= r.lo) AND (r.hi IS NULL OR s.net < r.hi)
     GROUP BY r.n, r.label
     ORDER BY r.n
  ) t`;

const SQL_sales_by_branch = `
  WITH s AS (
    SELECT h."BranchID" AS branch, count(*) AS invoices,
           sum(h."TotalAmount" + h."Discount" - h."Tax") AS gross, sum(h."Discount") AS discount, sum(h."TotalAmount") AS net
      FROM "SaleHdr" h WHERE h."SaleDate"::date BETWEEN $1::date AND $2::date GROUP BY h."BranchID"
  ), r AS (
    SELECT rh."BranchID" AS branch, sum(rh."ReturnAmount") AS returns
      FROM "SaleReturnHDR" rh WHERE rh."ReturnDate"::date BETWEEN $1::date AND $2::date GROUP BY rh."BranchID"
  )
  SELECT t.* FROM (
    SELECT b.branchname AS "BranchName",
           COALESCE(s.invoices, 0) AS "Invoices", COALESCE(s.gross, 0) AS "Gross",
           COALESCE(s.discount, 0) AS "Discount", COALESCE(s.net, 0) AS "Net",
           COALESCE(r.returns, 0) AS "Returns",
           COALESCE(s.net, 0) - COALESCE(r.returns, 0) AS "NetAfterReturns"
      FROM "Branch" b
      LEFT JOIN s ON s.branch = b.id
      LEFT JOIN r ON r.branch = b.id
     WHERE s.branch IS NOT NULL OR r.branch IS NOT NULL
     ORDER BY COALESCE(s.net, 0) DESC, b.branchname
  ) t`;

const SQL_sales_by_customer = `
  SELECT t.* FROM (
    SELECT p."PatientName" AS "CustomerName", p."PhoneNo",
           COALESCE(string_agg(DISTINCT m.memberid, ', '), NULLIF(p."memberID", '')) AS "memberID",
           count(*) AS "Invoices", sum(h."TotalAmount") AS "Net",
           sum(h."Paid") AS "Received", sum(h."LeftOver") AS "Balance",
           to_char(max(h."SaleDate")::date, 'YYYY-MM-DD') AS "LastSaleDate"
      FROM "SaleHdr" h LEFT JOIN "PatientMaster" p ON p."PatientID" = h."PatientID"
      LEFT JOIN LATERAL (
        SELECT NULLIF(max(o.memberid), '') AS memberid FROM "OpticSale" o WHERE o.salehdrid = h."SaleID"
      ) m ON true
     WHERE h."SaleDate"::date BETWEEN $1::date AND $2::date AND ($3::int IS NULL OR h."BranchID" = $3::int)
       AND ($4::int IS NULL OR h."PatientID" = $4::int)
     GROUP BY h."PatientID", p."PatientName", p."PhoneNo", p."memberID"
     ORDER BY sum(h."TotalAmount") DESC, p."PatientName"
     LIMIT ${ROW_LIMIT}
  ) t`;

const SQL_sales_by_date = `
  SELECT t.* FROM (
    SELECT to_char(h."SaleDate"::date, 'YYYY-MM-DD') AS "SaleDate",
           count(*) AS "Invoices",
           sum(h."TotalAmount" + h."Discount" - h."Tax") AS "Gross",
           sum(h."Discount") AS "Discount",
           sum(h."TotalAmount") AS "Net",
           sum(h."Paid") AS "Received",
           sum(h."LeftOver") AS "Balance"
      FROM "SaleHdr" h
     WHERE h."SaleDate"::date BETWEEN $1::date AND $2::date AND ($3::int IS NULL OR h."BranchID" = $3::int)
     GROUP BY h."SaleDate"::date
     ORDER BY h."SaleDate"::date
  ) t`;

const SQL_sales_by_stock = `
  SELECT t.* FROM (
    SELECT to_char(l.sale_date, 'YYYY-MM-DD') AS "SaleDate", l.sale_code AS "SaleCode", p."PatientName",
           COALESCE(g."GroupName", '(no group)') AS "GroupName", COALESCE(c."CategoryName", '(no category)') AS "CategoryName",
           s."StockCode", s."StockName", l.qty AS "Qty", l.price AS "Price", l.amount AS "Amount",
           l.discount AS "Discount", l.net AS "Net", sp."Name" AS "SalesPerson"
      FROM (${SALE_LINES}) l
      JOIN "StockMaster" s ON s."StockID" = l.stock_id
      LEFT JOIN "CategoryMaster" c ON c."CategoryID" = s."CategoryID"
      LEFT JOIN "StockGroup" g ON g."GroupID" = c."GroupID"
      LEFT JOIN "PatientMaster" p ON p."PatientID" = l.patient_id
      LEFT JOIN "SalesPerson" sp ON sp."SalesPersonID" = l.sales_person_id
     WHERE ($4::int IS NULL OR c."GroupID" = $4::int)
       AND ($5::int IS NULL OR s."CategoryID" = $5::int)
       AND ($6::int IS NULL OR l.stock_id = $6::int)
     ORDER BY g."SortOrder" NULLS LAST, g."GroupName", c."CategoryName", s."StockName", l.sale_date, l.sale_code
     LIMIT ${ROW_LIMIT}
  ) t`;

const SQL_top_selling_stock = `
  SELECT t.* FROM (
    SELECT row_number() OVER (ORDER BY sum(d."Qty") DESC, sum(d."Amount") DESC, s."StockName") AS "Rank",
           s."Barcode", s."StockCode", s."StockName", sum(d."Qty") AS "SaleQty", sum(d."Amount") AS "Amount"
      FROM "SaleHdr" h
      JOIN "SaleDtl" d ON d."SaleHDRID" = h."SaleID"
      JOIN "StockMaster" s ON s."StockID" = d."StockCode"::integer
     WHERE h."SaleDate"::date BETWEEN $1::date AND $2::date AND ($3::int IS NULL OR h."BranchID" = $3::int)
       AND ($5::int IS NULL OR s."CategoryID" = $5::int)
     GROUP BY s."StockID", s."Barcode", s."StockCode", s."StockName"
     ORDER BY 1
     LIMIT GREATEST(COALESCE($4::int, 50), 1)
  ) t`;

const SQL_adjustment_history = `
  SELECT t.* FROM (
    SELECT * FROM (
      SELECT to_char(m."MoveDate", 'YYYY-MM-DD') AS "Date", m."Kind", m."Voucher", b.branchname AS "Branch",
             s."StockCode", s."StockName", m."QtyIn" - m."QtyOut" AS "QtyChange", m."Amount", m."By", m."At" AS at
        FROM (${STOCK_MOVES}) m
        LEFT JOIN "StockMaster" s ON s."StockID" = m."StockID"
        LEFT JOIN "Branch" b ON b.id = m."BranchID"
       WHERE m."Kind" IN ('Adjustment', 'Damage', 'Return to Supplier')
         AND m."MoveDate" BETWEEN $1::date AND $2::date AND ($3::int IS NULL OR m."BranchID" = $3::int)
      UNION ALL
      SELECT to_char(v.dd::date, 'YYYY-MM-DD'), 'Deleted ' || v.kind, v.code, b.branchname, NULL, NULL, NULL, v.amount, v.who, v.dd
        FROM (
          SELECT 'Sale' AS kind, "SaleCode" AS code, "TotalAmount" AS amount, "DeletedBy" AS who, "DeletedDate" AS dd, "BranchID" AS br, "IsDeleted" AS del FROM "SaleHdr_all"
          UNION ALL SELECT 'Purchase', "PurchaseCode", "TotalAmount", "DeletedBy", "DeletedDate", "BranchID", "IsDeleted" FROM "PurchaseHdr_all"
          UNION ALL SELECT 'Return / Damage', "ReturnCode", "TotalAmount", "DeletedBy", "DeletedDate", "BranchID", "IsDeleted" FROM "ReturnHdr_all"
          UNION ALL SELECT 'Sale Return', "SaleCode", "ReturnAmount", "DeletedBy", "DeletedDate", "BranchID", "IsDeleted" FROM "SaleReturnHDR_all"
          UNION ALL SELECT 'Transfer', "TransferCode", "TotalAmount", "DeletedBy", "DeletedDate", "FromBranchID", "IsDeleted" FROM "TransferHdr_all"
          UNION ALL SELECT 'Expense', 'EXP-' || expenseid, amount, "DeletedBy", "DeletedDate", branchid, "IsDeleted" FROM "Expense_all"
        ) v
        LEFT JOIN "Branch" b ON b.id = v.br
       WHERE v.del AND v.dd::date BETWEEN $1::date AND $2::date AND ($3::int IS NULL OR v.br = $3::int)
    ) u
    ORDER BY u."Date", u.at, u."Kind"
    LIMIT ${ROW_LIMIT}
  ) t`;

const SQL_aging_stock = `
  SELECT t.* FROM (
    SELECT s."StockCode", s."StockName", c."CategoryName", q.qty AS "Qty",
           to_char(lp.last_buy, 'YYYY-MM-DD') AS "LastPurchaseDate", $1::date - lp.last_buy AS "Days",
           CASE WHEN lp.last_buy IS NULL THEN 'Never' WHEN $1::date - lp.last_buy <= 30 THEN '0-30'
                WHEN $1::date - lp.last_buy <= 60 THEN '31-60' WHEN $1::date - lp.last_buy <= 90 THEN '61-90'
                ELSE 'Over 90' END AS "AgeGroup",
           round(q.qty * COALESCE(sc."AvgCost", 0), 2) AS "CostValue"
      FROM "StockMaster" s
      LEFT JOIN "CategoryMaster" c ON c."CategoryID" = s."CategoryID"
      LEFT JOIN (${STOCK_COST}) sc ON sc."StockID" = s."StockID"
      CROSS JOIN LATERAL (SELECT COALESCE(sum(sb."Qty"), 0) AS qty FROM "StockBalance" sb
                           WHERE sb."StockID" = s."StockID" AND ($2::int IS NULL OR sb."BranchID" = $2::int)) q
      CROSS JOIN LATERAL (
        SELECT max(h."PurchaseDate")::date AS last_buy FROM "PurchaseHdr" h JOIN "PurchaseDtl" d ON d."PurchaseHDRID" = h."PurchaseID"
         WHERE d."StockCode" = s."StockID"::text AND h."PurchaseDate"::date <= $1::date) lp
     WHERE NOT s."IsDeleted" AND q.qty > 0
     ORDER BY s."StockName"
     LIMIT ${ROW_LIMIT}
  ) t`;

const SQL_branch_profitability = `
  SELECT t.* FROM (
    SELECT b.branchname AS "Branch", x.sales AS "Sales", x.cost AS "Cost", x.sales - x.cost AS "GrossProfit",
           x.expenses AS "Expenses", x.sales - x.cost - x.expenses AS "NetProfit",
           CASE WHEN x.sales <> 0 THEN round((x.sales - x.cost - x.expenses) * 100 / x.sales, 1) END AS "NetMarginPercent"
      FROM "Branch" b
      CROSS JOIN LATERAL (
        SELECT COALESCE((SELECT sum(h."TotalAmount" - h."Tax") FROM "SaleHdr" h
                          WHERE h."BranchID" = b.id AND h."SaleDate"::date BETWEEN $1::date AND $2::date), 0) AS sales,
               COALESCE((SELECT sum(l."Cost") FROM (${SALE_LINE_COST}) l
                          WHERE l."BranchID" = b.id AND l."SaleDate" BETWEEN $1::date AND $2::date), 0) AS cost,
               COALESCE((SELECT sum(e.amount) FROM "Expense" e
                          WHERE e.branchid = b.id AND e.expensedate::date BETWEEN $1::date AND $2::date AND COALESCE(e.status, '') <> 'delete'), 0) AS expenses
      ) x
     WHERE NOT b."IsDeleted" AND (x.sales <> 0 OR x.expenses <> 0)
     ORDER BY x.sales - x.cost - x.expenses DESC, b.branchname
  ) t`;

const SQL_branch_stock = `
  SELECT t.* FROM (
    SELECT s."StockCode", s."StockName", c."CategoryName", b.branchname AS "Branch", sb."Qty"
      FROM "StockBalance" sb
      JOIN "StockMaster" s ON s."StockID" = sb."StockID"
      JOIN "Branch" b ON b.id = sb."BranchID"
      LEFT JOIN "CategoryMaster" c ON c."CategoryID" = s."CategoryID"
     WHERE NOT s."IsDeleted" AND sb."Qty" <> 0 AND ($1::int IS NULL OR s."CategoryID" = $1::int)
     ORDER BY s."StockName", b.branchname
     LIMIT ${ROW_LIMIT}
  ) t`;

const SQL_customer_aging = `
  SELECT t.* FROM (
    SELECT p."PatientName" AS "CustomerName", p."PhoneNo", count(*) AS "Invoices",
           COALESCE(sum(h."LeftOver") FILTER (WHERE $1::date - h."SaleDate"::date <= 30), 0) AS "Days0to30",
           COALESCE(sum(h."LeftOver") FILTER (WHERE $1::date - h."SaleDate"::date BETWEEN 31 AND 60), 0) AS "Days31to60",
           COALESCE(sum(h."LeftOver") FILTER (WHERE $1::date - h."SaleDate"::date BETWEEN 61 AND 90), 0) AS "Days61to90",
           COALESCE(sum(h."LeftOver") FILTER (WHERE $1::date - h."SaleDate"::date > 90), 0) AS "Over90",
           sum(h."LeftOver") AS "Total",
           string_agg(DISTINCT COALESCE(u."UserName", h."CreateUser"), ', ') AS "Cashier"
      FROM "SaleHdr" h LEFT JOIN "PatientMaster" p ON p."PatientID" = h."PatientID"
      -- CreateUser is the old numeric UserID on Windows-app sales and the
      -- user name on web sales (as in Sales By Item / Cashier).
      LEFT JOIN LATERAL (
        SELECT um."UserID", um."UserName" FROM "UserMaster" um
         WHERE um."UserID"::text = h."CreateUser" OR um."UserName" = h."CreateUser" LIMIT 1) u ON true
     WHERE h."LeftOver" > 0 AND h."SaleDate"::date <= $1::date
       AND ($2::int IS NULL OR h."BranchID" = $2::int)
       AND (COALESCE($3::text, '') = '' OR h."CreateUser" = $3::text OR u."UserName" = $3::text OR u."UserID"::text = $3::text)
     GROUP BY h."PatientID", p."PatientName", p."PhoneNo"
     ORDER BY sum(h."LeftOver") DESC, p."PatientName"
     LIMIT ${ROW_LIMIT}
  ) t`;

const SQL_customer_profitability = `
  WITH cost AS (
    SELECT l."SaleID", sum(l."Cost") AS cost FROM (${SALE_LINE_COST}) l
     WHERE l."SaleDate" BETWEEN $1::date AND $2::date AND ($3::int IS NULL OR l."BranchID" = $3::int)
     GROUP BY l."SaleID"),
  x AS (
    SELECT h."PatientID", h."TotalAmount" - h."Tax" AS sales, COALESCE(c.cost, 0) AS cost
      FROM "SaleHdr" h LEFT JOIN cost c ON c."SaleID" = h."SaleID"
     WHERE h."SaleDate"::date BETWEEN $1::date AND $2::date AND ($3::int IS NULL OR h."BranchID" = $3::int))
  SELECT t.* FROM (
    SELECT p."PatientName" AS "CustomerName", p."PhoneNo", count(*) AS "Invoices", sum(x.sales) AS "Sales", sum(x.cost) AS "Cost",
           sum(x.sales) - sum(x.cost) AS "Profit",
           CASE WHEN sum(x.sales) <> 0 THEN round((sum(x.sales) - sum(x.cost)) * 100 / sum(x.sales), 1) END AS "MarginPercent"
      FROM x
      LEFT JOIN "PatientMaster" p ON p."PatientID" = x."PatientID"
     GROUP BY x."PatientID", p."PatientName", p."PhoneNo"
     ORDER BY sum(x.sales) - sum(x.cost) DESC, p."PatientName"
     LIMIT ${ROW_LIMIT}
  ) t`;

const SQL_customer_statement = `
  WITH ev AS (
    SELECT h."SaleDate"::date AS d, 1 AS ord, h."SaleID" AS id, 'Invoice' AS kind, h."SaleCode" AS voucher, h."BranchID" AS br,
           h."TotalAmount" AS debit, NULL::numeric AS credit
      FROM "SaleHdr" h WHERE h."PatientID" = $3::int
    UNION ALL
    SELECT p.paymentdate::date, 2, h."SaleID", CASE WHEN p.tablename = 'SALE' THEN 'Paid at sale' ELSE 'Debt received' END,
           h."SaleCode", h."BranchID", NULL, p.paidamount
      FROM "Payment" p JOIN "SaleHdr" h ON h."SaleCode" = p.code
     WHERE h."PatientID" = $3::int AND p.tablename IN ('SALE', 'DEBITPAID') AND p.paidamount <> 0
    -- CNX (not in MDY): a sale return is a credit for the goods returned,
    -- and the cash paid back for it a debit, so the balance matches what the
    -- customer still owes after a return cancelled part of the debt.
    UNION ALL
    SELECT rh."ReturnDate"::date, 3, h."SaleID", 'Sale return', h."SaleCode", rh."BranchID", NULL, rh."ReturnAmount"
      FROM "SaleReturnHDR" rh JOIN "SaleHdr" h ON h."SaleCode" = rh."SaleCode"
     WHERE h."PatientID" = $3::int AND rh."ReturnAmount" <> 0
    UNION ALL
    SELECT rh."ReturnDate"::date, 4, h."SaleID", 'Refund paid', h."SaleCode", rh."BranchID", rh."ReturnBalance", NULL
      FROM "SaleReturnHDR" rh JOIN "SaleHdr" h ON h."SaleCode" = rh."SaleCode"
     WHERE h."PatientID" = $3::int AND rh."ReturnBalance" > 0
  ),
  lines AS (
    SELECT $1::date AS d, 0 AS ord, 0 AS id, 'Opening balance' AS kind, NULL::text AS voucher, NULL::integer AS br,
           NULL::numeric AS debit, NULL::numeric AS credit,
           COALESCE((SELECT sum(COALESCE(debit, 0) - COALESCE(credit, 0)) FROM ev WHERE d < $1::date), 0) AS delta
    UNION ALL
    SELECT d, ord, id, kind, voucher, br, debit, credit, COALESCE(debit, 0) - COALESCE(credit, 0) FROM ev WHERE d BETWEEN $1::date AND $2::date
  )
  SELECT t.* FROM (
    SELECT to_char(l.d, 'YYYY-MM-DD') AS "Date", l.kind AS "Type", l.voucher AS "Voucher", b.branchname AS "Branch",
           l.debit AS "Debit", l.credit AS "Credit",
           sum(l.delta) OVER (ORDER BY l.d, l.ord = 0 DESC, l.id, l.ord ROWS UNBOUNDED PRECEDING) AS "Balance"
      FROM lines l LEFT JOIN "Branch" b ON b.id = l.br
     ORDER BY l.d, l.ord = 0 DESC, l.id, l.ord
     LIMIT ${ROW_LIMIT}
  ) t`;

const SQL_due_payment = `
  SELECT t.* FROM (
    SELECT to_char(h."PurchaseDate"::date, 'YYYY-MM-DD') AS "PurchaseDate", h."PurchaseCode", h."VoucherNo",
           s."SupplierName", b.branchname AS "Branch", h."TotalAmount" AS "Total", h."Paid", h."LeftOver" AS "Due",
           $1::date - h."PurchaseDate"::date AS "Days"
      FROM "PurchaseHdr" h
      LEFT JOIN "SupplierMaster" s ON s."SupplierID" = h."SupplierID"
      LEFT JOIN "Branch" b ON b.id = h."BranchID"
     WHERE h."LeftOver" > 0 AND h."PurchaseDate"::date <= $1::date
       AND ($2::int IS NULL OR h."BranchID" = $2::int) AND ($3::int IS NULL OR h."SupplierID" = $3::int)
     ORDER BY h."PurchaseDate", h."PurchaseCode"
     LIMIT ${ROW_LIMIT}
  ) t`;

const SQL_expense_analysis = `
  SELECT t.* FROM (
    SELECT COALESCE(et.expensetype, '(no type)') AS "ExpenseType", to_char(e.expensedate, 'YYYY-MM') AS "Month",
           sum(e.amount) AS "Amount", count(*) AS "Count"
      FROM "Expense" e LEFT JOIN "ExpenseType" et ON et.expensetypeid = e.expensetypeid
     WHERE e.expensedate::date BETWEEN $1::date AND $2::date AND ($3::int IS NULL OR e.branchid = $3::int) AND COALESCE(e.status, '') <> 'delete'
     GROUP BY et.expensetype, to_char(e.expensedate, 'YYYY-MM')
     ORDER BY et.expensetype, 2
  ) t`;

const SQL_inventory_turnover = `
  WITH q AS (
    SELECT "StockID", sum("Qty") AS qty FROM "StockBalance" WHERE $3::int IS NULL OR "BranchID" = $3::int GROUP BY "StockID"),
  sold AS (
    SELECT d."StockCode"::integer AS sid, sum(d."Qty") AS sold
      FROM "SaleHdr" h JOIN "SaleDtl" d ON d."SaleHDRID" = h."SaleID"
     WHERE h."SaleDate"::date BETWEEN $1::date AND $2::date AND ($3::int IS NULL OR h."BranchID" = $3::int)
     GROUP BY 1),
  x AS (
    SELECT s.*, COALESCE(sd.sold, 0) AS sold, COALESCE(q.qty, 0) AS qty
      FROM "StockMaster" s LEFT JOIN q ON q."StockID" = s."StockID" LEFT JOIN sold sd ON sd.sid = s."StockID"
     WHERE NOT s."IsDeleted")
  SELECT t.* FROM (
    SELECT x."StockCode", x."StockName", c."CategoryName", x.sold AS "SoldQty", x.qty AS "CurrentQty",
           CASE WHEN x.qty > 0 THEN round(x.sold / x.qty, 2) END AS "Turnover",
           CASE WHEN x.sold > 0 AND x.qty > 0 THEN round(x.qty * ($2::date - $1::date + 1) / x.sold) END AS "DaysOfStock"
      FROM x LEFT JOIN "CategoryMaster" c ON c."CategoryID" = x."CategoryID"
     WHERE x.sold > 0 OR x.qty > 0
     ORDER BY x.sold DESC, x."StockName"
     LIMIT ${ROW_LIMIT}
  ) t`;

const SQL_new_customers = `
  SELECT t.* FROM (
    SELECT to_char(x.reg, 'YYYY-MM-DD') AS "RegisterDate", p."PatientName" AS "CustomerName", p."PhoneNo",
           p."memberID" AS "MemberID", b.branchname AS "Branch",
           to_char(x.first_sale, 'YYYY-MM-DD') AS "FirstSaleDate", x.sales AS "Invoices"
      FROM "PatientMaster" p
      CROSS JOIN LATERAL (
        SELECT min(h."SaleDate")::date AS first_sale, count(*) AS sales,
               (array_agg(h."BranchID" ORDER BY h."SaleDate", h."SaleID"))[1] AS first_branch
          FROM "SaleHdr" h WHERE h."PatientID" = p."PatientID") s
      CROSS JOIN LATERAL (SELECT COALESCE(p."CreateDate"::date, s.first_sale) AS reg, s.first_sale, s.sales, s.first_branch) x
      LEFT JOIN "Branch" b ON b.id = x.first_branch
     WHERE NOT p."IsDeleted" AND x.reg BETWEEN $1::date AND $2::date AND ($3::int IS NULL OR x.first_branch = $3::int)
     ORDER BY x.reg, p."PatientName"
     LIMIT ${ROW_LIMIT}
  ) t`;

const SQL_new_members = `
  WITH m AS (
    SELECT * FROM "PatientMaster" WHERE NOT "IsDeleted" AND COALESCE("memberID", '') <> ''),
  fs AS (
    SELECT DISTINCT ON (h."PatientID") h."PatientID", h."SaleDate"::date AS first_sale, h."BranchID" AS first_branch
      FROM "SaleHdr" h JOIN m ON m."PatientID" = h."PatientID"
     ORDER BY h."PatientID", h."SaleDate", h."SaleID"),
  used AS (
    SELECT o.memberid, min(h."SaleDate")::date AS first_use
      FROM "OpticSale" o JOIN "SaleHdr" h ON h."SaleID" = o.salehdrid
     WHERE o.memberid <> '' GROUP BY o.memberid),
  x AS (
    SELECT m.*, fs.first_branch, COALESCE(m."MemberDate"::date, u.first_use, fs.first_sale) AS mdate
      FROM m LEFT JOIN fs ON fs."PatientID" = m."PatientID" LEFT JOIN used u ON u.memberid = m."memberID")
  SELECT t.* FROM (
    SELECT to_char(x.mdate, 'YYYY-MM-DD') AS "MemberDate", x."memberID" AS "MemberID", x."PatientName" AS "CustomerName",
           x."PhoneNo", b.branchname AS "Branch"
      FROM x LEFT JOIN "Branch" b ON b.id = x.first_branch
     WHERE x.mdate BETWEEN $1::date AND $2::date AND ($3::int IS NULL OR x.first_branch = $3::int)
     ORDER BY x.mdate, x."memberID"
     LIMIT ${ROW_LIMIT}
  ) t`;

const SQL_product_profitability = `
  SELECT t.* FROM (
    SELECT s."StockCode", s."StockName", c."CategoryName", sum(l."Qty") AS "Qty", sum(l."NetAmount") AS "Sales",
           sum(l."Cost") AS "Cost", sum(l."NetAmount") - sum(l."Cost") AS "Profit",
           CASE WHEN sum(l."NetAmount") <> 0 THEN round((sum(l."NetAmount") - sum(l."Cost")) * 100 / sum(l."NetAmount"), 1) END AS "MarginPercent"
      FROM (${SALE_LINE_COST}) l
      JOIN "StockMaster" s ON s."StockID" = l."StockID"
      LEFT JOIN "CategoryMaster" c ON c."CategoryID" = s."CategoryID"
     WHERE l."SaleDate" BETWEEN $1::date AND $2::date AND ($3::int IS NULL OR l."BranchID" = $3::int) AND ($4::int IS NULL OR s."CategoryID" = $4::int)
     GROUP BY s."StockID", s."StockCode", s."StockName", c."CategoryName"
     ORDER BY sum(l."NetAmount") - sum(l."Cost") DESC, s."StockName"
     LIMIT ${ROW_LIMIT}
  ) t`;

const SQL_slow_moving = `
  WITH q AS (
    SELECT "StockID", sum("Qty") AS qty FROM "StockBalance" WHERE $3::int IS NULL OR "BranchID" = $3::int GROUP BY "StockID"),
  ls AS (
    SELECT d."StockCode"::integer AS sid, max(h."SaleDate")::date AS last_sale
      FROM "SaleHdr" h JOIN "SaleDtl" d ON d."SaleHDRID" = h."SaleID"
     WHERE h."SaleDate"::date <= $1::date AND ($3::int IS NULL OR h."BranchID" = $3::int)
     GROUP BY 1)
  SELECT t.* FROM (
    SELECT s."StockCode", s."StockName", c."CategoryName", q.qty AS "Qty", s.sellprice AS "SellPrice",
           to_char(ls.last_sale, 'YYYY-MM-DD') AS "LastSaleDate", $1::date - ls.last_sale AS "DaysSinceSale"
      FROM "StockMaster" s
      JOIN q ON q."StockID" = s."StockID"
      LEFT JOIN "CategoryMaster" c ON c."CategoryID" = s."CategoryID"
      LEFT JOIN ls ON ls.sid = s."StockID"
     WHERE NOT s."IsDeleted" AND q.qty > 0
       AND (ls.last_sale IS NULL OR $1::date - ls.last_sale > COALESCE($2::int, 90))
     ORDER BY ($1::date - ls.last_sale) DESC NULLS FIRST, s."StockName"
     LIMIT ${ROW_LIMIT}
  ) t`;

const SQL_stock_movement = `
  WITH m AS (SELECT * FROM (${STOCK_MOVES}) mv WHERE "StockID" = $4::int AND ($3::int IS NULL OR "BranchID" = $3::int)),
  opening AS (SELECT COALESCE(sum("QtyIn" - "QtyOut"), 0) AS q FROM m WHERE "MoveDate" < $1::date),
  lines AS (
    SELECT 0 AS seq, $1::date AS d, NULL::timestamp AS at, 'Opening' AS kind, NULL::text AS voucher, NULL::integer AS branch,
           NULL::numeric AS qin, NULL::numeric AS qout, (SELECT q FROM opening) AS delta, NULL::text AS by
    UNION ALL
    SELECT 1, "MoveDate", "At", "Kind", "Voucher", "BranchID", NULLIF("QtyIn", 0), NULLIF("QtyOut", 0), "QtyIn" - "QtyOut", "By"
      FROM m WHERE "MoveDate" BETWEEN $1::date AND $2::date
  )
  SELECT t.* FROM (
    SELECT to_char(l.d, 'YYYY-MM-DD') AS "Date", l.kind AS "Kind", l.voucher AS "Voucher", b.branchname AS "Branch",
           l.qin AS "QtyIn", l.qout AS "QtyOut",
           sum(l.delta) OVER (ORDER BY l.seq, l.d, l.at, l.voucher ROWS UNBOUNDED PRECEDING) AS "Balance", l.by AS "By"
      FROM lines l LEFT JOIN "Branch" b ON b.id = l.branch
     ORDER BY l.seq, l.d, l.at, l.voucher
     LIMIT ${ROW_LIMIT}
  ) t`;

const SQL_stock_value = `
  SELECT t.* FROM (
    SELECT s."StockCode", s."StockName", c."CategoryName", q.qty AS "Qty",
           COALESCE(sc."AvgCost", 0) AS "AvgCost", round(q.qty * COALESCE(sc."AvgCost", 0), 2) AS "CostValue",
           s.sellprice AS "SellPrice", round(q.qty * COALESCE(s.sellprice, 0), 2) AS "SellValue"
      FROM "StockMaster" s
      LEFT JOIN "CategoryMaster" c ON c."CategoryID" = s."CategoryID"
      LEFT JOIN (${STOCK_COST}) sc ON sc."StockID" = s."StockID"
      CROSS JOIN LATERAL (SELECT COALESCE(sum(sb."Qty"), 0) AS qty FROM "StockBalance" sb
                           WHERE sb."StockID" = s."StockID" AND ($1::int IS NULL OR sb."BranchID" = $1::int)) q
     WHERE NOT s."IsDeleted" AND q.qty <> 0 AND ($2::int IS NULL OR s."CategoryID" = $2::int)
     ORDER BY s."StockName"
     LIMIT ${ROW_LIMIT}
  ) t`;

const SQL_supplier_aging = `
  SELECT t.* FROM (
    SELECT s."SupplierName", s."PhoneNo", count(*) AS "Purchases",
           COALESCE(sum(h."LeftOver") FILTER (WHERE $1::date - h."PurchaseDate"::date <= 30), 0) AS "Days0to30",
           COALESCE(sum(h."LeftOver") FILTER (WHERE $1::date - h."PurchaseDate"::date BETWEEN 31 AND 60), 0) AS "Days31to60",
           COALESCE(sum(h."LeftOver") FILTER (WHERE $1::date - h."PurchaseDate"::date BETWEEN 61 AND 90), 0) AS "Days61to90",
           COALESCE(sum(h."LeftOver") FILTER (WHERE $1::date - h."PurchaseDate"::date > 90), 0) AS "Over90",
           sum(h."LeftOver") AS "Total"
      FROM "PurchaseHdr" h LEFT JOIN "SupplierMaster" s ON s."SupplierID" = h."SupplierID"
     WHERE h."LeftOver" > 0 AND h."PurchaseDate"::date <= $1::date AND ($2::int IS NULL OR h."BranchID" = $2::int)
     GROUP BY h."SupplierID", s."SupplierName", s."PhoneNo"
     ORDER BY sum(h."LeftOver") DESC, s."SupplierName"
     LIMIT ${ROW_LIMIT}
  ) t`;

const SQL_supplier_statement = `
  WITH ev AS (
    SELECT h."PurchaseDate"::date AS d, 1 AS ord, h."PurchaseID" AS id, 'Purchase' AS kind, h."PurchaseCode" AS voucher, h."BranchID" AS br,
           h."TotalAmount" AS debit, NULL::numeric AS credit
      FROM "PurchaseHdr" h WHERE h."SupplierID" = $3::int
    UNION ALL
    SELECT p.paymentdate::date, 2, h."PurchaseID", CASE WHEN p.tablename = 'PURCHASE' THEN 'Paid at purchase' ELSE 'Debt paid' END,
           h."PurchaseCode", h."BranchID", NULL, p.paidamount
      FROM "Payment" p JOIN "PurchaseHdr" h ON h."PurchaseCode" = p.code
     WHERE h."SupplierID" = $3::int AND p.tablename IN ('PURCHASE', 'CREDITPAID') AND p.paidamount <> 0
  ),
  lines AS (
    SELECT $1::date AS d, 0 AS ord, 0 AS id, 'Opening balance' AS kind, NULL::text AS voucher, NULL::integer AS br,
           NULL::numeric AS debit, NULL::numeric AS credit,
           COALESCE((SELECT sum(COALESCE(debit, 0) - COALESCE(credit, 0)) FROM ev WHERE d < $1::date), 0) AS delta
    UNION ALL
    SELECT d, ord, id, kind, voucher, br, debit, credit, COALESCE(debit, 0) - COALESCE(credit, 0) FROM ev WHERE d BETWEEN $1::date AND $2::date
  )
  SELECT t.* FROM (
    SELECT to_char(l.d, 'YYYY-MM-DD') AS "Date", l.kind AS "Type", l.voucher AS "Voucher", b.branchname AS "Branch",
           l.debit AS "Debit", l.credit AS "Credit",
           sum(l.delta) OVER (ORDER BY l.d, l.ord = 0 DESC, l.id, l.ord ROWS UNBOUNDED PRECEDING) AS "Balance"
      FROM lines l LEFT JOIN "Branch" b ON b.id = l.br
     ORDER BY l.d, l.ord = 0 DESC, l.id, l.ord
     LIMIT ${ROW_LIMIT}
  ) t`;

const SQL_deleted_transactions = `
  SELECT t.* FROM (
    SELECT to_char(v.dd::date, 'YYYY-MM-DD') AS "DeletedDate", v.kind AS "Kind", v.code AS "Voucher",
           to_char(v.vdate::date, 'YYYY-MM-DD') AS "VoucherDate", b.branchname AS "Branch", v.amount AS "Amount",
           v.who AS "DeletedBy"
      FROM (
        SELECT 'Sale' AS kind, "SaleCode" AS code, "SaleDate" AS vdate, "TotalAmount" AS amount, "DeletedBy" AS who, "DeletedDate" AS dd, "BranchID" AS br, "IsDeleted" AS del FROM "SaleHdr_all"
        UNION ALL SELECT 'Purchase', "PurchaseCode", "PurchaseDate", "TotalAmount", "DeletedBy", "DeletedDate", "BranchID", "IsDeleted" FROM "PurchaseHdr_all"
        UNION ALL SELECT 'Return / Damage', "ReturnCode", "Date", "TotalAmount", "DeletedBy", "DeletedDate", "BranchID", "IsDeleted" FROM "ReturnHdr_all"
        UNION ALL SELECT 'Sale Return', "SaleCode", "ReturnDate", "ReturnAmount", "DeletedBy", "DeletedDate", "BranchID", "IsDeleted" FROM "SaleReturnHDR_all"
        UNION ALL SELECT 'Transfer', "TransferCode", "TransferDate", "TotalAmount", "DeletedBy", "DeletedDate", "FromBranchID", "IsDeleted" FROM "TransferHdr_all"
        UNION ALL SELECT 'Expense', 'EXP-' || expenseid, expensedate, amount, "DeletedBy", "DeletedDate", branchid, "IsDeleted" FROM "Expense_all"
      ) v
      LEFT JOIN "Branch" b ON b.id = v.br
     WHERE v.del AND v.dd::date BETWEEN $1::date AND $2::date AND ($3::int IS NULL OR v.br = $3::int)
     ORDER BY v.dd DESC
     LIMIT ${ROW_LIMIT}
  ) t`;

const SQL_price_change_history = `
  SELECT t.* FROM (
    SELECT to_char(h."ChangedAt", 'YYYY-MM-DD HH24:MI') AS "Time", s."StockCode", s."StockName",
           h."OldPrice", h."NewPrice", h."NewPrice" - h."OldPrice" AS "Change", h."ChangedBy"
      FROM "PriceHistory" h LEFT JOIN "StockMaster" s ON s."StockID" = h."StockID"
     WHERE h."ChangedAt"::date BETWEEN $1::date AND $2::date AND ($3::int IS NULL OR h."StockID" = $3::int)
     ORDER BY h."ChangedAt" DESC, h."PriceHistoryID" DESC
     LIMIT ${ROW_LIMIT}
  ) t`;

const SQL_user_activity_log = `
  SELECT t.* FROM (
    SELECT to_char(a."At", 'YYYY-MM-DD HH24:MI') AS "Time", a."UserName", a."Action", a."RecordType", a."RecordId",
           left(a."Details"::text, 300) AS "Details"
      FROM "ActivityLog" a
     WHERE a."At"::date BETWEEN $1::date AND $2::date
       AND (COALESCE($3::text, '') = '' OR a."UserName" = $3::text)
       AND (COALESCE($4::text, '') = '' OR a."RecordType" = $4::text)
     ORDER BY a."At" DESC, a."ActivityID" DESC
     LIMIT ${ROW_LIMIT}
  ) t`;

const MORE_REPORTS = {
  discount_by_invoice: {
    label: "Discount By Invoice & Remark",
    category: "Sales",
    print: {
      orientation: "landscape",
      columns: [
        { field: "SaleDate", header: "Date", type: "date" },
        { field: "SaleCode", header: "Invoice" },
        { field: "CustomerName", header: "Customer" },
        { field: "Gross", header: "Gross", type: "number" },
        { field: "Discount", header: "Discount", type: "number" },
        { field: "DiscountPercent", header: "%" },
        { field: "Net", header: "Net", type: "number" },
        { field: "Kind", header: "Discount Type" },
        { field: "Remark", header: "Remark" },
      ],
      totals: ["Gross", "Discount", "Net"],
    },
    params: SALES_PARAMS,
    build: withSql(SQL_discount_by_invoice, salesValues),
  },
  foc_by_category: {
    label: "FOC Report",
    category: "Sales",
    print: {
      orientation: "landscape",
      columns: [
        { field: "SaleDate", header: "Date", type: "date" },
        { field: "CustomerName", header: "Customer Name" },
        { field: "SaleCode", header: "Invoice No" },
        { field: "CategoryName", header: "Category" },
        { field: "StockCode", header: "Stock Code" },
        { field: "StockName", header: "Item" },
        { field: "Qty", header: "Qty", type: "int" },
        { field: "Value", header: "Amount (Sell Price)", type: "number" },
        { field: "SalesPerson", header: "Sales Person" },
      ],
      totals: ["Qty", "Value"],
    },
    params: [...SALES_PARAMS, { name: "categoryId", type: "category", required: false }],
    build: withSql(SQL_foc_by_category, (q) => {
      return { values: [...salesValues(q).values, opt(q, "categoryId")] };
    }),
  },
  promotion: {
    label: "Promotion Sales",
    category: "Sales",
    print: {
      orientation: "landscape",
      columns: [
        { field: "SaleDate", header: "Date", type: "date" },
        { field: "SaleCode", header: "Invoice" },
        { field: "PromotionCode", header: "Promotion" },
        { field: "CustomerName", header: "Customer" },
        { field: "StockCode", header: "Stock Code" },
        { field: "StockName", header: "Stock Name" },
        { field: "Qty", header: "Qty", type: "int" },
        { field: "Price", header: "Price", type: "number" },
        { field: "Amount", header: "Amount", type: "number" },
        { field: "Discount", header: "Discount", type: "number" },
        { field: "Net", header: "Net", type: "number" },
      ],
      totals: ["Qty", "Amount", "Discount", "Net"],
    },
    params: [...SALES_PARAMS, { name: "promotionCode", type: "text", required: false }],
    build: withSql(SQL_promotion, (q) => {
      return { values: [...salesValues(q).values, opt(q, "promotionCode")] };
    }),
  },
  sale_return_by_invoice: {
    label: "Sale Return By Sale Invoice",
    category: "Sales",
    print: {
      orientation: "landscape",
      columns: [
        { field: "ReturnDate", header: "Return Date", type: "date" },
        { field: "SaleCode", header: "Sale Invoice" },
        { field: "SaleDate", header: "Sale Date", type: "date" },
        { field: "CustomerName", header: "Customer" },
        { field: "StockCode", header: "Stock Code" },
        { field: "StockName", header: "Stock Name" },
        { field: "Qty", header: "Qty", type: "int" },
        { field: "Price", header: "Price", type: "number" },
        { field: "Amount", header: "Amount", type: "number" },
        { field: "Note", header: "Note" },
      ],
      totals: ["Qty", "Amount"],
    },
    params: SALES_PARAMS,
    build: withSql(SQL_sale_return_by_invoice, salesValues),
  },
  sales_by_amount: {
    label: "Sales By Amount (Ranges)",
    category: "Sales",
    print: {
      orientation: "portrait",
      columns: [
        { field: "AmountRange", header: "Invoice Net Amount" },
        { field: "Invoices", header: "Invoices", type: "int" },
        { field: "Net", header: "Net Total", type: "number" },
        { field: "Percent", header: "% of Net" },
      ],
      totals: ["Invoices", "Net"],
    },
    params: SALES_PARAMS,
    build: withSql(SQL_sales_by_amount, salesValues),
  },
  sales_by_branch: {
    label: "Sales By Branch (All Branches)",
    category: "Sales",
    print: {
      orientation: "landscape",
      columns: [
        { field: "BranchName", header: "Branch" },
        { field: "Invoices", header: "Invoices", type: "int" },
        { field: "Gross", header: "Gross", type: "number" },
        { field: "Discount", header: "Discount", type: "number" },
        { field: "Net", header: "Net", type: "number" },
        { field: "Returns", header: "Sale Returns", type: "number" },
        { field: "NetAfterReturns", header: "Net After Returns", type: "number" },
      ],
      totals: ["Invoices", "Gross", "Discount", "Net", "Returns", "NetAfterReturns"],
    },
    params: [{ name: "fromDate", type: "date", required: true }, { name: "toDate", type: "date", required: true }],
    build: withSql(SQL_sales_by_branch, (q) => {
      return { values: [need(q, "fromDate"), need(q, "toDate")] };
    }),
  },
  sales_by_customer: {
    label: "Sales By Customer",
    category: "Sales",
    print: {
      orientation: "landscape",
      columns: [
        { field: "CustomerName", header: "Customer" },
        { field: "PhoneNo", header: "Phone" },
        { field: "memberID", header: "Member ID" },
        { field: "Invoices", header: "Invoices", type: "int" },
        { field: "Net", header: "Net", type: "number" },
        { field: "Received", header: "Received", type: "number" },
        { field: "Balance", header: "Balance", type: "number" },
        { field: "LastSaleDate", header: "Last Sale", type: "date" },
      ],
      totals: ["Invoices", "Net", "Received", "Balance"],
    },
    params: [...SALES_PARAMS, { name: "customerId", type: "customer", required: false }],
    build: withSql(SQL_sales_by_customer, (q) => {
      return { values: [...salesValues(q).values, opt(q, "customerId")] };
    }),
  },
  sales_by_date: {
    label: "Sales By Date (Daily Totals)",
    category: "Sales",
    print: {
      orientation: "portrait",
      columns: [
        { field: "SaleDate", header: "Date", type: "date" },
        { field: "Invoices", header: "Invoices", type: "int" },
        { field: "Gross", header: "Gross", type: "number" },
        { field: "Discount", header: "Discount", type: "number" },
        { field: "Net", header: "Net", type: "number" },
        { field: "Received", header: "Received", type: "number" },
        { field: "Balance", header: "Balance", type: "number" },
      ],
      totals: ["Invoices", "Gross", "Discount", "Net", "Received", "Balance"],
    },
    params: SALES_PARAMS,
    build: withSql(SQL_sales_by_date, salesValues),
  },
  sales_by_stock: {
    label: "Sales By Stock",
    category: "Sales",
    print: {
      orientation: "landscape",
      columns: [
        { field: "SaleDate", header: "Date", type: "date" },
        { field: "SaleCode", header: "Invoice" },
        { field: "PatientName", header: "Customer" },
        { field: "CategoryName", header: "Category" },
        { field: "StockCode", header: "Stock Code" },
        { field: "StockName", header: "Stock Name" },
        { field: "Qty", header: "Qty", type: "int" },
        { field: "Price", header: "Each", type: "number" },
        { field: "Amount", header: "Total Amount", type: "number" },
        { field: "Discount", header: "Discount", type: "number" },
        { field: "Net", header: "Net Amount", type: "number" },
        { field: "SalesPerson", header: "Sales Person" },
      ],
      group: { field: "GroupName", subtotalLabel: "Group total", subtotalColumns: ["Qty", "Amount", "Discount", "Net"] },
      totals: ["Qty", "Amount", "Discount", "Net"],
    },
    params: [...SALES_PARAMS,
      { name: "groupId", type: "group", required: false },
      { name: "categoryId", type: "category", required: false },
      { name: "stockId", type: "stock", required: false }],
    build: withSql(SQL_sales_by_stock, (q) => {
      return { values: [...salesValues(q).values, opt(q, "groupId"), opt(q, "categoryId"), opt(q, "stockId")] };
    }),
  },
  top_selling_stock: {
    label: "Top Selling Stock",
    category: "Sales",
    print: {
      orientation: "portrait",
      columns: [
        { field: "Rank", header: "No." },
        { field: "Barcode", header: "Barcode" },
        { field: "StockCode", header: "Stock Code" },
        { field: "StockName", header: "Stock Name" },
        { field: "SaleQty", header: "Sale Qty", type: "int" },
        { field: "Amount", header: "Amount", type: "number" },
      ],
      totals: ["SaleQty", "Amount"],
    },
    params: [...SALES_PARAMS, { name: "top", type: "number", required: false, default: 50 }, { name: "categoryId", type: "category", required: false }],
    build: withSql(SQL_top_selling_stock, (q) => {
      const top = Number(opt(q, "top", 50));
      return { values: [...salesValues(q).values, Number.isFinite(top) && top > 0 ? Math.floor(top) : 50, opt(q, "categoryId")] };
    }),
  },
  adjustment_history: {
    label: "Stock Adjustment History",
    category: "Stock",
    // Same permission as the Stock Adjustment Report: it lists adjustments too.
    perm: "FrmStockAdjustReport",
    print: {
      orientation: "landscape",
      columns: [
        { field: "Date", header: "Date", type: "date" },
        { field: "Kind", header: "What" },
        { field: "Voucher", header: "Voucher" },
        { field: "Branch", header: "Branch" },
        { field: "StockCode", header: "Stock Code" },
        { field: "StockName", header: "Stock Name" },
        { field: "QtyChange", header: "Qty +/-", type: "int" },
        { field: "Amount", header: "Amount", type: "number" },
        { field: "By", header: "By" },
      ],
    },
    params: SALES_PARAMS,
    build: withSql(SQL_adjustment_history, salesValues),
  },
  aging_stock: {
    label: "Aging Stock",
    category: "Stock",
    print: {
      orientation: "portrait",
      columns: [
        { field: "StockCode", header: "Stock Code" },
        { field: "StockName", header: "Stock Name" },
        { field: "CategoryName", header: "Category" },
        { field: "Qty", header: "In Stock", type: "int" },
        { field: "LastPurchaseDate", header: "Last Bought", type: "date" },
        { field: "Days", header: "Days", type: "int" },
        { field: "AgeGroup", header: "Age" },
        { field: "CostValue", header: "Cost Value", type: "number" },
      ],
      totals: ["Qty", "CostValue"],
    },
    params: [
      { name: "asOfDate", type: "date", required: true },
      { name: "branchId", type: "branch", required: false },
    ],
    build: withSql(SQL_aging_stock, (q) => {
      return { values: [need(q, "asOfDate"), opt(q, "branchId")] };
    }),
  },
  branch_profitability: {
    label: "Branch Profitability",
    category: "Management",
    print: {
      orientation: "landscape",
      columns: [
        { field: "Branch", header: "Branch" },
        { field: "Sales", header: "Sales", type: "number" },
        { field: "Cost", header: "Cost Of Goods", type: "number" },
        { field: "GrossProfit", header: "Gross Profit", type: "number" },
        { field: "Expenses", header: "Expenses", type: "number" },
        { field: "NetProfit", header: "Net Profit", type: "number" },
        { field: "NetMarginPercent", header: "Net Margin %" },
      ],
      totals: ["Sales", "Cost", "GrossProfit", "Expenses", "NetProfit"],
    },
    params: [
      { name: "fromDate", type: "date", required: true },
      { name: "toDate", type: "date", required: true },
    ],
    build: withSql(SQL_branch_profitability, (q) => {
      return { values: [need(q, "fromDate"), need(q, "toDate")] };
    }),
  },
  branch_stock: {
    label: "Branch-wise Stock",
    category: "Stock",
    print: {
      orientation: "portrait",
      columns: [
        { field: "StockCode", header: "Stock Code" },
        { field: "StockName", header: "Stock Name" },
        { field: "CategoryName", header: "Category" },
        { field: "Branch", header: "Branch" },
        { field: "Qty", header: "Qty", type: "int" },
      ],
      totals: ["Qty"],
    },
    params: [{ name: "categoryId", type: "category", required: false }],
    build: withSql(SQL_branch_stock, (q) => {
      return { values: [opt(q, "categoryId")] };
    }),
  },
  customer_aging: {
    label: "Customer Aging (Unpaid By Age)",
    category: "Customers",
    print: {
      orientation: "landscape",
      columns: [
        { field: "CustomerName", header: "Customer" },
        { field: "PhoneNo", header: "Phone" },
        { field: "Invoices", header: "Invoices", type: "int" },
        { field: "Days0to30", header: "0-30 Days", type: "number" },
        { field: "Days31to60", header: "31-60 Days", type: "number" },
        { field: "Days61to90", header: "61-90 Days", type: "number" },
        { field: "Over90", header: "Over 90 Days", type: "number" },
        { field: "Total", header: "Total Owed", type: "number" },
        { field: "Cashier", header: "Cashier" },
      ],
      totals: ["Invoices", "Days0to30", "Days31to60", "Days61to90", "Over90", "Total"],
    },
    params: [
      { name: "asOfDate", type: "date", required: true },
      { name: "branchId", type: "branch", required: false },
      { name: "cashierUserId", type: "text", required: false },
    ],
    build: withSql(SQL_customer_aging, (q) => {
      return { values: [need(q, "asOfDate"), opt(q, "branchId"), opt(q, "cashierUserId", "")] };
    }),
  },
  customer_profitability: {
    label: "Customer Profitability",
    category: "Management",
    print: {
      orientation: "landscape",
      columns: [
        { field: "CustomerName", header: "Customer" },
        { field: "PhoneNo", header: "Phone" },
        { field: "Invoices", header: "Invoices", type: "int" },
        { field: "Sales", header: "Sales", type: "number" },
        { field: "Cost", header: "Cost", type: "number" },
        { field: "Profit", header: "Profit", type: "number" },
        { field: "MarginPercent", header: "Margin %" },
      ],
      totals: ["Invoices", "Sales", "Cost", "Profit"],
    },
    params: SALES_PARAMS,
    build: withSql(SQL_customer_profitability, salesValues),
  },
  customer_statement: {
    label: "Customer Statement",
    category: "Customers",
    print: {
      orientation: "portrait",
      columns: [
        { field: "Date", header: "Date", type: "date" },
        { field: "Type", header: "Type" },
        { field: "Voucher", header: "Invoice" },
        { field: "Branch", header: "Branch" },
        { field: "Debit", header: "Invoice Amount", type: "number" },
        { field: "Credit", header: "Paid", type: "number" },
        { field: "Balance", header: "Balance", type: "number" },
      ],
      totals: ["Debit", "Credit"],
    },
    params: [
      { name: "fromDate", type: "date", required: true },
      { name: "toDate", type: "date", required: true },
      { name: "customerId", type: "customer", required: true },
    ],
    build: withSql(SQL_customer_statement, (q) => {
      return { values: [need(q, "fromDate"), need(q, "toDate"), need(q, "customerId")] };
    }),
  },
  due_payment: {
    label: "Due Payment (Unpaid Purchases)",
    category: "Purchases",
    print: {
      orientation: "landscape",
      columns: [
        { field: "PurchaseDate", header: "Date", type: "date" },
        { field: "PurchaseCode", header: "Purchase" },
        { field: "VoucherNo", header: "Supplier Voucher" },
        { field: "SupplierName", header: "Supplier" },
        { field: "Branch", header: "Branch" },
        { field: "Total", header: "Total", type: "number" },
        { field: "Paid", header: "Paid", type: "number" },
        { field: "Due", header: "Due", type: "number" },
        { field: "Days", header: "Days Waiting", type: "int" },
      ],
      totals: ["Total", "Paid", "Due"],
    },
    params: [
      { name: "asOfDate", type: "date", required: true },
      { name: "branchId", type: "branch", required: false },
      { name: "supplierId", type: "supplier", required: false },
    ],
    build: withSql(SQL_due_payment, (q) => {
      return { values: [need(q, "asOfDate"), opt(q, "branchId"), opt(q, "supplierId")] };
    }),
  },
  expense_analysis: {
    label: "Expense Analysis (Type x Month)",
    category: "Management",
    print: {
      orientation: "portrait",
      columns: [
        { field: "Month", header: "Month" },
        { field: "Count", header: "Entries", type: "int" },
        { field: "Amount", header: "Amount", type: "number" },
      ],
      group: { field: "ExpenseType", subtotalColumns: ["Count", "Amount"], subtotalLabel: "Type total" },
      totals: ["Count", "Amount"],
    },
    params: SALES_PARAMS,
    build: withSql(SQL_expense_analysis, salesValues),
  },
  inventory_turnover: {
    label: "Inventory Turnover",
    category: "Stock",
    print: {
      orientation: "portrait",
      columns: [
        { field: "StockCode", header: "Stock Code" },
        { field: "StockName", header: "Stock Name" },
        { field: "CategoryName", header: "Category" },
        { field: "SoldQty", header: "Sold", type: "int" },
        { field: "CurrentQty", header: "In Stock", type: "int" },
        { field: "Turnover", header: "Turnover (Sold / Stock)" },
        { field: "DaysOfStock", header: "Days Of Stock Left", type: "int" },
      ],
      totals: ["SoldQty", "CurrentQty"],
    },
    params: SALES_PARAMS,
    build: withSql(SQL_inventory_turnover, salesValues),
  },
  new_customers: {
    label: "New Customer Register",
    category: "Customers",
    print: {
      orientation: "portrait",
      columns: [
        { field: "RegisterDate", header: "Registered", type: "date" },
        { field: "CustomerName", header: "Customer" },
        { field: "PhoneNo", header: "Phone" },
        { field: "MemberID", header: "Member ID" },
        { field: "Branch", header: "Branch" },
        { field: "FirstSaleDate", header: "First Sale", type: "date" },
        { field: "Invoices", header: "Invoices", type: "int" },
      ],
    },
    params: SALES_PARAMS,
    build: withSql(SQL_new_customers, salesValues),
  },
  new_members: {
    label: "New Member Register",
    category: "Customers",
    print: {
      orientation: "portrait",
      columns: [
        { field: "MemberDate", header: "Member Since", type: "date" },
        { field: "MemberID", header: "Member ID" },
        { field: "CustomerName", header: "Customer" },
        { field: "PhoneNo", header: "Phone" },
        { field: "Branch", header: "Branch" },
      ],
    },
    params: SALES_PARAMS,
    build: withSql(SQL_new_members, salesValues),
  },
  product_profitability: {
    label: "Product Profitability",
    category: "Management",
    print: {
      orientation: "landscape",
      columns: [
        { field: "StockCode", header: "Stock Code" },
        { field: "StockName", header: "Stock Name" },
        { field: "CategoryName", header: "Category" },
        { field: "Qty", header: "Qty", type: "int" },
        { field: "Sales", header: "Sales", type: "number" },
        { field: "Cost", header: "Cost", type: "number" },
        { field: "Profit", header: "Profit", type: "number" },
        { field: "MarginPercent", header: "Margin %" },
      ],
      totals: ["Qty", "Sales", "Cost", "Profit"],
    },
    params: [...SALES_PARAMS, { name: "categoryId", type: "category", required: false }],
    build: withSql(SQL_product_profitability, (q) => {
      return { values: [...salesValues(q).values, opt(q, "categoryId")] };
    }),
  },
  slow_moving: {
    label: "Slow Moving Stock",
    category: "Stock",
    print: {
      orientation: "portrait",
      columns: [
        { field: "StockCode", header: "Stock Code" },
        { field: "StockName", header: "Stock Name" },
        { field: "CategoryName", header: "Category" },
        { field: "Qty", header: "In Stock", type: "int" },
        { field: "SellPrice", header: "Sell Price", type: "number" },
        { field: "LastSaleDate", header: "Last Sold", type: "date" },
        { field: "DaysSinceSale", header: "Days Not Sold", type: "int" },
      ],
      totals: ["Qty"],
    },
    params: [
      { name: "asOfDate", type: "date", required: true },
      { name: "days", type: "number", required: false, default: 90 },
      { name: "branchId", type: "branch", required: false },
    ],
    build: withSql(SQL_slow_moving, (q) => {
      const days = Number(opt(q, "days", 90));
      return { values: [need(q, "asOfDate"), Number.isFinite(days) && days >= 0 ? Math.floor(days) : 90, opt(q, "branchId")] };
    }),
  },
  stock_movement: {
    label: "Stock Movement (Qty Ledger)",
    category: "Stock",
    print: {
      orientation: "portrait",
      columns: [
        { field: "Date", header: "Date", type: "date" },
        { field: "Kind", header: "Movement" },
        { field: "Voucher", header: "Voucher" },
        { field: "Branch", header: "Branch" },
        { field: "QtyIn", header: "In", type: "int" },
        { field: "QtyOut", header: "Out", type: "int" },
        { field: "Balance", header: "Balance", type: "int" },
        { field: "By", header: "By" },
      ],
      totals: ["QtyIn", "QtyOut"],
    },
    params: [
      { name: "fromDate", type: "date", required: true },
      { name: "toDate", type: "date", required: true },
      { name: "branchId", type: "branch", required: false },
      { name: "stockId", type: "stock", required: true },
    ],
    build: withSql(SQL_stock_movement, (q) => {
      return { values: [need(q, "fromDate"), need(q, "toDate"), opt(q, "branchId"), need(q, "stockId")] };
    }),
  },
  stock_value: {
    label: "Stock Value (Average Cost)",
    category: "Stock",
    print: {
      orientation: "landscape",
      columns: [
        { field: "StockCode", header: "Stock Code" },
        { field: "StockName", header: "Stock Name" },
        { field: "CategoryName", header: "Category" },
        { field: "Qty", header: "In Stock", type: "int" },
        { field: "AvgCost", header: "Average Cost", type: "number" },
        { field: "CostValue", header: "Cost Value", type: "number" },
        { field: "SellPrice", header: "Sell Price", type: "number" },
        { field: "SellValue", header: "Sell Value", type: "number" },
      ],
      totals: ["Qty", "CostValue", "SellValue"],
    },
    params: [
      { name: "branchId", type: "branch", required: false },
      { name: "categoryId", type: "category", required: false },
    ],
    build: withSql(SQL_stock_value, (q) => {
      return { values: [opt(q, "branchId"), opt(q, "categoryId")] };
    }),
  },
  supplier_aging: {
    label: "Supplier Aging (Unpaid By Age)",
    category: "Purchases",
    print: {
      orientation: "landscape",
      columns: [
        { field: "SupplierName", header: "Supplier" },
        { field: "PhoneNo", header: "Phone" },
        { field: "Purchases", header: "Purchases", type: "int" },
        { field: "Days0to30", header: "0-30 Days", type: "number" },
        { field: "Days31to60", header: "31-60 Days", type: "number" },
        { field: "Days61to90", header: "61-90 Days", type: "number" },
        { field: "Over90", header: "Over 90 Days", type: "number" },
        { field: "Total", header: "Total Owed", type: "number" },
      ],
      totals: ["Purchases", "Days0to30", "Days31to60", "Days61to90", "Over90", "Total"],
    },
    params: [
      { name: "asOfDate", type: "date", required: true },
      { name: "branchId", type: "branch", required: false },
    ],
    build: withSql(SQL_supplier_aging, (q) => {
      return { values: [need(q, "asOfDate"), opt(q, "branchId")] };
    }),
  },
  supplier_statement: {
    label: "Supplier Statement",
    category: "Purchases",
    print: {
      orientation: "portrait",
      columns: [
        { field: "Date", header: "Date", type: "date" },
        { field: "Type", header: "Type" },
        { field: "Voucher", header: "Purchase" },
        { field: "Branch", header: "Branch" },
        { field: "Debit", header: "Purchase Amount", type: "number" },
        { field: "Credit", header: "Paid", type: "number" },
        { field: "Balance", header: "Balance", type: "number" },
      ],
      totals: ["Debit", "Credit"],
    },
    params: [
      { name: "fromDate", type: "date", required: true },
      { name: "toDate", type: "date", required: true },
      { name: "supplierId", type: "supplier", required: true },
    ],
    build: withSql(SQL_supplier_statement, (q) => {
      return { values: [need(q, "fromDate"), need(q, "toDate"), need(q, "supplierId")] };
    }),
  },
  deleted_transactions: {
    label: "Deleted Transaction History",
    category: "Internal Control",
    print: {
      orientation: "landscape",
      columns: [
        { field: "DeletedDate", header: "Deleted On", type: "date" },
        { field: "Kind", header: "Voucher Type" },
        { field: "Voucher", header: "Voucher" },
        { field: "VoucherDate", header: "Voucher Date", type: "date" },
        { field: "Branch", header: "Branch" },
        { field: "Amount", header: "Amount", type: "number" },
        { field: "DeletedBy", header: "Deleted By" },
      ],
      totals: ["Amount"],
    },
    params: SALES_PARAMS,
    build: withSql(SQL_deleted_transactions, salesValues),
  },
  price_change_history: {
    label: "Price Change History",
    category: "Internal Control",
    print: {
      orientation: "portrait",
      columns: [
        { field: "Time", header: "Time" },
        { field: "StockCode", header: "Stock Code" },
        { field: "StockName", header: "Stock Name" },
        { field: "OldPrice", header: "Old Price", type: "number" },
        { field: "NewPrice", header: "New Price", type: "number" },
        { field: "Change", header: "Change", type: "number" },
        { field: "ChangedBy", header: "Changed By" },
      ],
    },
    params: [
      { name: "fromDate", type: "date", required: true },
      { name: "toDate", type: "date", required: true },
      { name: "stockId", type: "stock", required: false },
    ],
    build: withSql(SQL_price_change_history, (q) => {
      return { values: [need(q, "fromDate"), need(q, "toDate"), opt(q, "stockId")] };
    }),
  },
  user_activity_log: {
    label: "User Activity Log",
    category: "Internal Control",
    print: {
      orientation: "landscape",
      columns: [
        { field: "Time", header: "Time" },
        { field: "UserName", header: "User" },
        { field: "Action", header: "Action" },
        { field: "RecordType", header: "Record" },
        { field: "RecordId", header: "Record No" },
        { field: "Details", header: "Details" },
      ],
    },
    params: [
      { name: "fromDate", type: "date", required: true },
      { name: "toDate", type: "date", required: true },
      { name: "userName", type: "text", required: false },
      { name: "recordType", type: "text", required: false },
    ],
    build: withSql(SQL_user_activity_log, (q) => {
      return { values: [need(q, "fromDate"), need(q, "toDate"), opt(q, "userName", ""), opt(q, "recordType", "")] };
    }),
  },
};

module.exports = { MORE_REPORTS };
