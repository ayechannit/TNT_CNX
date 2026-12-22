const pool = require("../db/pool");
const { SQL_NOW } = require("../lib/localTime");
const { heldPerms, isSuperuser } = require("../middleware/requireScreen");
const { HISTORY_SQL } = require("../lib/prescription");
const { ROW_LIMIT, need, opt, SALE_LINES } = require("../lib/reportSql");
const { MORE_REPORTS } = require("./moreReports");
const { FN_REPORTS } = require("./fnReports");

// Reporting layer ported from the ~45 legacy R_* stored procedures.
//
// A handful of the legacy procs were intentionally NOT ported 1:1:
//  - R_SaleVoucher, R_Slip, R_OpticSlip, R_PurchaseVoucher, R_ReturnVoucher,
//    R_ReturnSlip, R_Return, R_Purchase, R_SaleReturnVoucher, R_TransferSlip,
//    R_DebitVoucher - these are all "look up one existing voucher's data for
//    printing/reprint", which is already covered by the getById endpoints on
//    /api/sales, /api/purchases, /api/returns, /api/sale-returns, /api/transfers.
//  - R_Get_Profit just `SELECT * FROM temp_profit`, a cache table that only
//    R_Profit itself populates as a side effect of being called - ported
//    R_Profit's live computation as `profit_report` instead of reading that
//    cache. The "BalanceSheet" proc backing R_BalanceSheet.rdlc isn't present
//    in this migrated database at all (only a stale, manually-populated
//    temp_balancesheet row survived) - `balance_sheet_report` reconstructs
//    its line items from the RDLC's own field labels/formulas instead (see
//    the comment on that report below).
//  - R_StockUsage and R_TransferStock reference tables that do not exist in
//    this migrated schema at all (DailyTransactionHDR/DTL, BranchMaster,
//    StockUnit, BrandMaster, UnitMaster) - confirmed via information_schema.
//    They are legacy/broken in TNTV1_CNX itself, so left out.
//  - R_PurchaseLens folded into `purchase_summary_by_item` (same shape as
//    R_PurchaseStock, just pre-filtered to one category) - added an optional
//    categoryId filter instead of a separate report.

// Each report: { label, category, params: [{name,label,type,required}], build(query) => {text, values} }
const REPORTS = {
  // ---------- Sales ----------
  sales_report: {
    label: "Sale Report (Summary)",
    category: "Sales",
    print: {
      orientation: "landscape",
      columns: [
        { field: "SaleDate", header: "Sale Date", type: "date" },
        { field: "SaleCode", header: "Sale Code" },
        { field: "CustomerName", header: "Customer Name" },
        { field: "CustomerInfo", header: "Customer Info" },
        { field: "memberID", header: "Member ID" },
        { field: "TotalAmount", header: "Total Amount", type: "number" },
        { field: "Discount", header: "Discount", type: "number" },
        { field: "NetAmount", header: "Net Amount", type: "number" },
        { field: "Receive", header: "Receive", type: "number" },
        { field: "Balance", header: "Balance", type: "number" },
        { field: "SalesPerson", header: "Sales Person" },
        { field: "Remark", header: "Remark" },
      ],
      totals: ["TotalAmount", "Discount", "NetAmount", "Receive", "Balance"],
    },
    params: [{ name: "fromDate", type: "date", required: true }, { name: "toDate", type: "date", required: true }, { name: "branchId", type: "branch", required: false }],
    build(q) {
      // MDY 0032: + sales person; Total is Net + Discount - Tax (it added the
      // tax before); the member ID is the one used on the invoice.
      return {
        text: `SELECT h."SaleDate", h."SaleCode", p."PatientName" AS "CustomerName",
                (COALESCE(p."Age",'') || '/' || COALESCE(p."PhoneNo",'')) AS "CustomerInfo",
                COALESCE(NULLIF((SELECT max(o.memberid) FROM "OpticSale" o WHERE o.salehdrid = h."SaleID"), ''), p."memberID") AS "memberID",
                (h."TotalAmount" + h."Discount" - COALESCE(h."Tax", 0)) AS "TotalAmount", h."Discount",
                h."TotalAmount" AS "NetAmount", h."Paid" AS "Receive", h."LeftOver" AS "Balance",
                sp."Name" AS "SalesPerson", h."Note" AS "Remark"
         FROM "SaleHdr" h JOIN "PatientMaster" p ON h."PatientID" = p."PatientID"
         LEFT JOIN "SalesPerson" sp ON sp."SalesPersonID" = h."SalesPersonID"
         WHERE h."SaleDate"::date BETWEEN $1::date AND $2::date AND ($3::int IS NULL OR h."BranchID" = $3::int)
         ORDER BY h."SaleDate", h."SaleCode" LIMIT ${ROW_LIMIT}`,
        values: [need(q, "fromDate"), need(q, "toDate"), opt(q, "branchId")],
      };
    },
  },
  sales_detail_report: {
    label: "Sale Report (Item Detail)",
    category: "Sales",
    print: {
      orientation: "landscape",
      columns: [
        { field: "SaleDate", header: "Sale Date", type: "date" },
        { field: "SaleCode", header: "Sale Code" },
        { field: "CustomerName", header: "Customer Name" },
        { field: "CustomerInfo", header: "Customer Info" },
        { field: "memberID", header: "Member ID" },
        { field: "StockCode", header: "Stock Code" },
        { field: "StockName", header: "Stock Name" },
        { field: "Qty", header: "Qty", type: "int" },
        { field: "Price", header: "Price", type: "number" },
        { field: "Amount", header: "Total Amount", type: "number" },
        { field: "Discount", header: "Discount", type: "number" },
        { field: "NetAmount", header: "Net Amount", type: "number" },
        { field: "SalesPerson", header: "Sales Person" },
        { field: "Remark", header: "Remark" },
      ],
      totals: ["Qty", "Amount", "Discount", "NetAmount"],
    },
    params: [{ name: "fromDate", type: "date", required: true }, { name: "toDate", type: "date", required: true }, { name: "branchId", type: "branch", required: false }],
    build(q) {
      // MDY 0032: each line's share of the invoice discount, its Net and the
      // sales person, so the lines add up to the invoices.
      return {
        text: `SELECT l.sale_date AS "SaleDate", l.sale_code AS "SaleCode", p."PatientName" AS "CustomerName",
                (COALESCE(p."Age",'') || '/' || COALESCE(p."PhoneNo",'')) AS "CustomerInfo",
                COALESCE(NULLIF((SELECT max(o.memberid) FROM "OpticSale" o WHERE o.salehdrid = l.sale_id), ''), p."memberID") AS "memberID",
                s."StockCode", s."StockName", l.qty AS "Qty", l.price AS "Price", l.amount AS "Amount",
                l.discount AS "Discount", l.net AS "NetAmount", sp."Name" AS "SalesPerson", l.note AS "Remark"
         FROM (${SALE_LINES}) l
         JOIN "PatientMaster" p ON l.patient_id = p."PatientID"
         JOIN "StockMaster" s ON l.stock_id = s."StockID"
         LEFT JOIN "SalesPerson" sp ON sp."SalesPersonID" = l.sales_person_id
         ORDER BY l.sale_date, l.sale_code, l.dtl_id LIMIT ${ROW_LIMIT}`,
        values: [need(q, "fromDate"), need(q, "toDate"), opt(q, "branchId")],
      };
    },
  },
  sales_by_cashier: {
    label: "Sales By Item / Cashier",
    category: "Sales",
    print: {
      orientation: "portrait",
      columns: [
        { field: "StockName", header: "Stock Name" },
        { field: "CategoryName", header: "Category" },
        { field: "Qty", header: "Qty", type: "int" },
        { field: "Price", header: "Each", type: "number" },
        { field: "Amount", header: "Total", type: "number" },
      ],
      totals: ["Amount"],
    },
    params: [{ name: "fromDate", type: "date", required: true }, { name: "toDate", type: "date", required: true }, { name: "branchId", type: "branch", required: false }, { name: "cashierUserId", type: "text", required: false }],
    build(q) {
      const cashier = opt(q, "cashierUserId", "");
      return {
        text: `SELECT (s."StockCode" || ' - ' || s."StockName") AS "StockName", SUM(d."Qty") AS "Qty", d."Price", c."CategoryName", u."RealName",
                SUM(d."Amount") AS "Amount"
         FROM "SaleHdr" h JOIN "SaleDtl" d ON h."SaleID" = d."SaleHDRID"
         JOIN "StockMaster" s ON d."StockCode"::int = s."StockID"
         JOIN "CategoryMaster" c ON s."CategoryID" = c."CategoryID"
         -- CreateUser is the old numeric UserID for Windows-app sales, but
         -- the user NAME for sales made in this web app; match either. A
         -- bare ::int cast crashed the report on any web sale.
         LEFT JOIN "UserMaster" u ON u."UserID"::text = h."CreateUser" OR u."UserName" = h."CreateUser"
         WHERE h."SaleDate"::date BETWEEN $1::date AND $2::date AND ($3::int IS NULL OR h."BranchID" = $3::int)
           AND ($4 = '' OR h."CreateUser" = $4
                OR h."CreateUser" = (SELECT "UserName" FROM "UserMaster" WHERE "UserID"::text = $4))
         GROUP BY s."StockCode", s."StockName", d."Price", c."CategoryName", u."RealName"
         ORDER BY s."StockName" LIMIT ${ROW_LIMIT}`,
        values: [need(q, "fromDate"), need(q, "toDate"), opt(q, "branchId"), cashier],
      };
    },
  },
  monthly_sale_by_item: {
    label: "Sale By Item (From - To Date)",
    category: "Sales",
    print: {
      orientation: "portrait",
      columns: [
        { field: "StockName", header: "Stock Name" },
        { field: "CategoryName", header: "Category" },
        { field: "Qty", header: "Qty", type: "int" },
        { field: "Price", header: "Each", type: "number" },
        { field: "Amount", header: "Total Amount", type: "number" },
        { field: "Discount", header: "Discount", type: "number" },
        { field: "Net", header: "Net Amount", type: "number" },
      ],
      totals: ["Qty", "Amount", "Discount", "Net"],
    },
    params: [{ name: "fromDate", type: "date", required: true }, { name: "toDate", type: "date", required: true }, { name: "branchId", type: "branch", required: false }],
    build(q) {
      // MDY 0032: was the current month only; now From - To, with Discount
      // and Net so it agrees with the other sales reports.
      return {
        text: `SELECT (s."StockCode" || ' - ' || s."StockName") AS "StockName", c."CategoryName",
                sum(l.qty) AS "Qty", l.price AS "Price", sum(l.amount) AS "Amount",
                sum(l.discount) AS "Discount", sum(l.net) AS "Net"
           FROM (${SALE_LINES}) l
           JOIN "StockMaster" s ON l.stock_id = s."StockID"
           LEFT JOIN "CategoryMaster" c ON s."CategoryID" = c."CategoryID"
          GROUP BY s."StockCode", s."StockName", l.price, c."CategoryName"
          ORDER BY s."StockName", l.price LIMIT ${ROW_LIMIT}`,
        values: [need(q, "fromDate"), need(q, "toDate"), opt(q, "branchId")],
      };
    },
  },
  cash_receipts_sale: {
    label: "Cash Receipts (Sales)",
    category: "Sales",
    print: {
      orientation: "portrait",
      columns: [
        { field: "ReceiveDate", header: "Receive Date", type: "date" },
        { field: "SaleVoucher", header: "Sale Voucher" },
        { field: "CustomerName", header: "Customer Name" },
        { field: "CustomerInfo", header: "Customer Info" },
        { field: "memberID", header: "Member ID" },
        { field: "Received", header: "Received", type: "number" },
      ],
      totals: ["Received"],
    },
    params: [{ name: "fromDate", type: "date", required: true }, { name: "toDate", type: "date", required: true }, { name: "branchId", type: "branch", required: false }],
    build(q) {
      return {
        text: `SELECT p.paymentdate AS "ReceiveDate", p.code AS "SaleVoucher", pm."PatientName" AS "CustomerName",
                (COALESCE(pm."Age",'') || '/' || COALESCE(pm."PhoneNo",'')) AS "CustomerInfo", pm."memberID",
                p.paidamount AS "Received"
         FROM "Payment" p JOIN "SaleHdr" h ON h."SaleCode" = p.code
         JOIN "PatientMaster" pm ON h."PatientID" = pm."PatientID"
         WHERE (p.tablename = 'SALE' OR p.tablename = 'DEBITPAID')
           AND p.paymentdate::date BETWEEN $1::date AND $2::date AND ($3::int IS NULL OR p.branchid = $3::int)
         ORDER BY p.paymentdate LIMIT ${ROW_LIMIT}`,
        values: [need(q, "fromDate"), need(q, "toDate"), opt(q, "branchId")],
      };
    },
  },
  sale_debtors_by_customer: {
    label: "Sale Debtors By Customer",
    category: "Sales",
    print: {
      orientation: "portrait",
      columns: [
        { field: "PatientName", header: "Customer" },
        { field: "PhoneNo", header: "Phone Number" },
        { field: "TotalAmount", header: "Total", type: "number" },
        { field: "TotalPaid", header: "Paid", type: "number" },
        { field: "LeftOver", header: "Debit", type: "number" },
      ],
      totals: [],
    },
    params: [{ name: "fromDate", type: "date", required: true }, { name: "toDate", type: "date", required: true }, { name: "branchId", type: "branch", required: false }, { name: "search", type: "text", required: false }],
    build(q) {
      const search = opt(q, "search", "");
      return {
        text: `SELECT pm."PatientID", pm."PatientName", pm."PhoneNo",
                SUM(h."TotalAmount") AS "TotalAmount", SUM(COALESCE(h."Paid",0)) AS "TotalPaid",
                SUM(COALESCE(p.paidamount,0)) AS "LeftOver"
         FROM "SaleHdr" h JOIN "PatientMaster" pm ON h."PatientID" = pm."PatientID"
         LEFT JOIN "Payment" p ON h."SaleCode" = p.code AND p.tablename = 'SALEDEBIT'
         WHERE ($1::int IS NULL OR h."BranchID" = $1::int) AND h."SaleDate"::date BETWEEN $2::date AND $3::date
           AND ($4 = '' OR pm."PatientName" ILIKE '%' || $4 || '%' OR pm."PhoneNo" ILIKE '%' || $4 || '%')
         GROUP BY pm."PatientID", pm."PatientName", pm."PhoneNo"
         ORDER BY pm."PatientName" LIMIT ${ROW_LIMIT}`,
        values: [opt(q, "branchId"), need(q, "fromDate"), need(q, "toDate"), search],
      };
    },
  },
  sale_debtors_by_voucher: {
    label: "Sale Debtors By Voucher",
    category: "Sales",
    print: {
      orientation: "portrait",
      columns: [
        { field: "SaleDate", header: "Date", type: "date" },
        { field: "SaleCode", header: "Vr No" },
        { field: "PatientName", header: "Patient" },
        { field: "TotalAmount", header: "Total", type: "number" },
        { field: "Paid", header: "Paid", type: "number" },
        { field: "LeftOver", header: "Debit", type: "number" },
      ],
      totals: ["TotalAmount", "Paid", "LeftOver"],
    },
    params: [{ name: "fromDate", type: "date", required: true }, { name: "toDate", type: "date", required: true }, { name: "branchId", type: "branch", required: false }, { name: "search", type: "text", required: false }],
    build(q) {
      const search = opt(q, "search", "");
      return {
        text: `SELECT h."SaleCode", h."SaleDate"::date AS "SaleDate",
                (pm."PatientName" || '/' || pm."PhoneNo") AS "PatientName",
                h."TotalAmount", h."Paid", p.paidamount AS "LeftOver"
         FROM "SaleHdr" h JOIN "PatientMaster" pm ON h."PatientID" = pm."PatientID"
         LEFT JOIN "Payment" p ON h."SaleCode" = p.code AND p.tablename = 'SALEDEBIT'
         WHERE ($1::int IS NULL OR h."BranchID" = $1::int) AND h."SaleDate"::date BETWEEN $2::date AND $3::date
           AND ($4 = '' OR h."SaleCode" ILIKE '%' || $4 || '%')
         ORDER BY h."SaleCode" LIMIT ${ROW_LIMIT}`,
        values: [opt(q, "branchId"), need(q, "fromDate"), need(q, "toDate"), search],
      };
    },
  },
  sale_debit_receive: {
    label: "Sale Debit Payments Received",
    category: "Sales",
    print: {
      orientation: "portrait",
      columns: [
        { field: "paymentdate", header: "Paid Date", type: "date" },
        { field: "SaleCode", header: "Code" },
        { field: "PatientName", header: "Customer Name" },
        { field: "PhoneNo", header: "Phone No" },
        { field: "Sex", header: "Sex" },
        { field: "paidamount", header: "Paid Amount", type: "number" },
      ],
      totals: ["paidamount"],
    },
    params: [{ name: "fromDate", type: "date", required: true }, { name: "toDate", type: "date", required: true }, { name: "branchId", type: "branch", required: false }],
    build(q) {
      return {
        text: `SELECT p.paymentdate, h."SaleCode", p.paidamount, h."TotalAmount", pm."PatientName", pm."PhoneNo", pm."Sex"
         FROM "Payment" p JOIN "SaleHdr" h ON p.code = h."SaleCode"
         JOIN "PatientMaster" pm ON h."PatientID" = pm."PatientID"
         WHERE p.tablename = 'DEBITPAID' AND h."Status" != 'Delete'
           AND p.paymentdate::date BETWEEN $1::date AND $2::date AND ($3::int IS NULL OR p.branchid = $3::int)
         ORDER BY h."SaleCode" LIMIT ${ROW_LIMIT}`,
        values: [need(q, "fromDate"), need(q, "toDate"), opt(q, "branchId")],
      };
    },
  },
  refund_service_sales: {
    label: "Service Sales (Category 2) Summary",
    category: "Sales",
    print: {
      orientation: "portrait",
      columns: [
        { field: "StockName", header: "Stock Name" },
        { field: "Qty", header: "Qty", type: "int" },
        { field: "Price", header: "Each", type: "number" },
        { field: "Amount", header: "Total", type: "number" },
      ],
      totals: ["Amount"],
    },
    params: [{ name: "fromDate", type: "date", required: true }, { name: "toDate", type: "date", required: true }, { name: "branchId", type: "branch", required: false }],
    build(q) {
      return {
        text: `SELECT (s."StockCode" || ' - ' || s."StockName") AS "StockName", SUM(d."Qty") AS "Qty", d."Price", SUM(d."Amount") AS "Amount"
         FROM "SaleDtl" d JOIN "StockMaster" s ON d."StockCode"::int = s."StockID"
         JOIN "SaleHdr" h ON d."SaleHDRID" = h."SaleID"
         WHERE s."CategoryID" = 2 AND h."SaleDate"::date BETWEEN $1::date AND $2::date AND ($3::int IS NULL OR h."BranchID" = $3::int)
         GROUP BY s."StockCode", s."StockName", d."Price" LIMIT ${ROW_LIMIT}`,
        values: [need(q, "fromDate"), need(q, "toDate"), opt(q, "branchId")],
      };
    },
  },
  member_usage_count: {
    label: "Member Usage Count",
    category: "Sales",
    print: {
      orientation: "portrait",
      columns: [
        { field: "PatientName", header: "Customer Name" },
        { field: "memberID", header: "Member Card ID" },
        { field: "MCount", header: "Member (Count)", type: "int" },
      ],
      totals: [],
    },
    params: [{ name: "fromDate", type: "date", required: true }, { name: "toDate", type: "date", required: true }, { name: "search", type: "text", required: false }],
    build(q) {
      const search = opt(q, "search", "");
      return {
        // MDY 0025: count each member id's uses once, then match customers
        // (counting per customer timed out on a year of data).
        // By the sale's date: web-app sales left the optic row's createdate
        // blank before Phase 4, so they were never counted.
        text: `WITH u AS MATERIALIZED (
           SELECT o.memberid, count(*) AS n FROM "OpticSale" o JOIN "SaleHdr" h ON h."SaleID" = o.salehdrid
            WHERE o.memberid <> '' AND h."SaleDate"::date BETWEEN $1::date AND $2::date
            GROUP BY o.memberid)
         SELECT p."PatientID", p."PatientName", p."memberID", u.n AS "MCount"
           FROM u JOIN "PatientMaster" p ON p."memberID" = u.memberid AND p."memberID" <> ''
          WHERE p."PatientName" ILIKE '%' || $3 || '%' OR p."memberID" ILIKE '%' || $3 || '%'
          ORDER BY u.n DESC LIMIT ${ROW_LIMIT}`,
        values: [need(q, "fromDate"), need(q, "toDate"), search],
      };
    },
  },
  member_usage_voucher: {
    label: "Member Usage Vouchers",
    category: "Sales",
    print: {
      orientation: "portrait",
      columns: [
        { field: "SaleCode", header: "Sale Code" },
        { field: "PatientName", header: "Customer Name" },
        { field: "Discount", header: "Discount", type: "number" },
        { field: "TotalAmount", header: "Total Amount", type: "number" },
        { field: "MemberID", header: "Member Card ID" },
        { field: "MemberName", header: "Member Name" },
      ],
      totals: [],
    },
    params: [{ name: "fromDate", type: "date", required: true }, { name: "toDate", type: "date", required: true }, { name: "search", type: "text", required: false }],
    build(q) {
      const search = opt(q, "search", "");
      return {
        text: `SELECT s."SaleCode", p."PatientName", s."TotalAmount", s."Discount", o.memberid AS "MemberID",
                pm."PatientName" AS "MemberName"
         FROM "OpticSale" o
         JOIN "SaleHdr" s ON o.salehdrid = s."SaleID"
         JOIN "PatientMaster" p ON s."PatientID" = p."PatientID"
         -- MDY 0025: only sales that used a member card (non-member sales
         -- matched every customer with a blank id), one owner name per card.
         LEFT JOIN LATERAL (
           SELECT x."PatientName" FROM "PatientMaster" x
            WHERE x."memberID" <> '' AND x."memberID" = o.memberid
            ORDER BY x."PatientID" LIMIT 1) pm ON true
         WHERE o.memberid <> '' AND btrim(o.memberid) <> ''
           AND (s."SaleCode" ILIKE '%' || $1 || '%' OR o.memberid ILIKE '%' || $1 || '%' OR pm."PatientName" ILIKE '%' || $1 || '%')
           AND s."SaleDate"::date BETWEEN $2::date AND $3::date
         ORDER BY s."SaleDate" LIMIT ${ROW_LIMIT}`,
        values: [search, need(q, "fromDate"), need(q, "toDate")],
      };
    },
  },

  // ---------- Sales persons, targets, promotions, power (migrations 008-010) ----------
  sales_by_sales_person: {
    label: "Sales By Sales Person",
    category: "Sales",
    print: {
      orientation: "landscape",
      columns: [
        { field: "SaleDate", header: "Date", type: "date" },
        { field: "SaleCode", header: "Invoice" },
        { field: "CustomerName", header: "Customer" },
        { field: "StockCode", header: "Stock Code" },
        { field: "StockName", header: "Stock Name" },
        { field: "Qty", header: "Qty", type: "int" },
        { field: "Price", header: "Price", type: "number" },
        { field: "Amount", header: "Amount", type: "number" },
        { field: "Discount", header: "Discount", type: "number" },
        { field: "Net", header: "Net Amount", type: "number" },
      ],
      group: { field: "SalesPerson", subtotalLabel: "Sales person total", subtotalColumns: ["Qty", "Amount", "Discount", "Net"] },
      totals: ["Qty", "Amount", "Discount", "Net"],
    },
    params: [{ name: "fromDate", type: "date", required: true }, { name: "toDate", type: "date", required: true },
      { name: "branchId", type: "branch", required: false }, { name: "salesPersonId", type: "salesperson", required: false }],
    build(q) {
      // Blank sales person = everyone, with sales that have none listed last as "(not recorded)".
      return {
        text: `WITH l AS (${SALE_LINES})
         SELECT COALESCE(sp."Name", '(not recorded)') AS "SalesPerson", to_char(l.sale_date, 'YYYY-MM-DD') AS "SaleDate",
                l.sale_code AS "SaleCode", p."PatientName" AS "CustomerName", s."StockCode", s."StockName",
                l.qty AS "Qty", l.price AS "Price", l.amount AS "Amount", l.discount AS "Discount", l.net AS "Net"
           FROM l
           LEFT JOIN "SalesPerson" sp ON sp."SalesPersonID" = l.sales_person_id
           LEFT JOIN "PatientMaster" p ON p."PatientID" = l.patient_id
           LEFT JOIN "StockMaster" s ON s."StockID" = l.stock_id
          WHERE $4::int IS NULL OR l.sales_person_id = $4::int
          ORDER BY (sp."SalesPersonID" IS NULL), sp."Name", l.sale_date, l.sale_code, l.dtl_id LIMIT ${ROW_LIMIT}`,
        values: [need(q, "fromDate"), need(q, "toDate"), opt(q, "branchId"), opt(q, "salesPersonId")],
      };
    },
  },
  sales_target: {
    label: "Sales & Target",
    category: "Sales",
    print: {
      orientation: "landscape",
      columns: [
        { field: "BranchName", header: "Branch" },
        { field: "FromDate", header: "From", type: "date" },
        { field: "ToDate", header: "To", type: "date" },
        { field: "Target", header: "Target", type: "number" },
        { field: "NetSales", header: "Net Sales", type: "number" },
        { field: "Achievement", header: "Achieved %" },
        { field: "ShortOver", header: "Short (-) / Over", type: "number" },
        { field: "Note", header: "Note" },
      ],
      totals: ["Target", "NetSales", "ShortOver"],
    },
    params: [{ name: "fromDate", type: "date", required: true }, { name: "toDate", type: "date", required: true },
      { name: "branchId", type: "branch", required: false }],
    build(q) {
      // Targets overlapping the dates; net sales (sales minus sale returns)
      // counted over each target's own period.
      return {
        text: `SELECT b.branchname AS "BranchName", to_char(st."FromDate", 'YYYY-MM-DD') AS "FromDate",
                to_char(st."ToDate", 'YYYY-MM-DD') AS "ToDate", st."TargetAmount" AS "Target", x.net AS "NetSales",
                round(x.net * 100 / st."TargetAmount", 1) AS "Achievement", x.net - st."TargetAmount" AS "ShortOver", st."Note"
           FROM "SalesTarget" st
           JOIN "Branch" b ON b.id = st."BranchID"
           CROSS JOIN LATERAL (
             SELECT COALESCE((SELECT sum(h."TotalAmount") FROM "SaleHdr" h
                               WHERE h."BranchID" = st."BranchID" AND h."SaleDate"::date BETWEEN st."FromDate" AND st."ToDate"), 0)
                  - COALESCE((SELECT sum(rh."ReturnAmount") FROM "SaleReturnHDR" rh
                               WHERE rh."BranchID" = st."BranchID" AND rh."ReturnDate"::date BETWEEN st."FromDate" AND st."ToDate"), 0) AS net
           ) x
          WHERE NOT st."IsDeleted" AND st."FromDate" <= $2::date AND st."ToDate" >= $1::date
            AND ($3::int IS NULL OR st."BranchID" = $3::int)
          ORDER BY b.branchname, st."FromDate" LIMIT ${ROW_LIMIT}`,
        values: [need(q, "fromDate"), need(q, "toDate"), opt(q, "branchId")],
      };
    },
  },
  prescription_history: {
    label: "Patient Prescription (Power History)",
    category: "Sales",
    print: {
      orientation: "landscape",
      columns: [
        { field: "Date", header: "Date", type: "date" },
        { field: "Source", header: "From" },
        { field: "SphereOD", header: "Sphere OD" },
        { field: "SphereOS", header: "Sphere OS" },
        { field: "CylinderOD", header: "Cyl OD" },
        { field: "CylinderOS", header: "Cyl OS" },
        { field: "AxisOD", header: "Axis OD" },
        { field: "AxisOS", header: "Axis OS" },
        { field: "PrismOD", header: "Prism OD" },
        { field: "PrismOS", header: "Prism OS" },
        { field: "PD", header: "PD" },
        { field: "AddPower", header: "ADD" },
      ],
      totals: [],
    },
    params: [{ name: "customerId", type: "customer", required: true }],
    build(q) {
      // Same query as the Sale screen's power history.
      return { text: `${HISTORY_SQL} LIMIT ${ROW_LIMIT}`, values: [need(q, "customerId")] };
    },
  },
  // ---------- Purchases ----------
  purchase_report: {
    label: "Purchase Report (Summary)",
    category: "Purchases",
    print: {
      orientation: "landscape",
      columns: [
        { field: "PurchaseDate", header: "PurDate", type: "date" },
        { field: "PurchaseCode", header: "PurVoucher" },
        { field: "SupplierName", header: "Supplier Name" },
        { field: "SupplierInfo", header: "Supplier Info" },
        { field: "TotalAmount", header: "Total Amount", type: "number" },
        { field: "Discount", header: "Discount", type: "number" },
        { field: "NetAmount", header: "Net Amount", type: "number" },
        { field: "Receive", header: "Paid", type: "number" },
        { field: "Balance", header: "Balance", type: "number" },
        { field: "Remark", header: "Remark" },
      ],
      totals: ["TotalAmount", "Discount", "NetAmount", "Receive", "Balance"],
    },
    params: [{ name: "fromDate", type: "date", required: true }, { name: "toDate", type: "date", required: true }, { name: "branchId", type: "branch", required: false }],
    build(q) {
      return {
        text: `SELECT h."PurchaseDate", h."PurchaseCode", s."SupplierName", s."PhoneNo" AS "SupplierInfo",
                (h."TotalAmount" + h."Discount" + h."Tax") AS "TotalAmount", h."Discount",
                h."TotalAmount" AS "NetAmount", h."Paid" AS "Receive", h."LeftOver" AS "Balance", h."Note" AS "Remark"
         FROM "PurchaseHdr" h JOIN "SupplierMaster" s ON h."SupplierID" = s."SupplierID"
         WHERE h."PurchaseDate"::date BETWEEN $1::date AND $2::date AND ($3::int IS NULL OR h."BranchID" = $3::int)
         ORDER BY h."PurchaseDate" LIMIT ${ROW_LIMIT}`,
        values: [need(q, "fromDate"), need(q, "toDate"), opt(q, "branchId")],
      };
    },
  },
  purchase_detail_report: {
    label: "Purchase Report (Item Detail)",
    category: "Purchases",
    print: {
      orientation: "landscape",
      columns: [
        { field: "PurchaseDate", header: "PurDate", type: "date" },
        { field: "PurchaseCode", header: "PurVoucher" },
        { field: "CustomerName", header: "Supplier Name" },
        { field: "SupplierInfo", header: "Supplier Info" },
        { field: "StockCode", header: "Stock Code" },
        { field: "StockName", header: "Stock Name" },
        { field: "Qty", header: "Qty", type: "int" },
        { field: "Price", header: "Cost", type: "number" },
        { field: "Amount", header: "Amount", type: "number" },
        { field: "Remark", header: "Remark" },
      ],
      totals: [],
    },
    params: [{ name: "fromDate", type: "date", required: true }, { name: "toDate", type: "date", required: true }, { name: "branchId", type: "branch", required: false }],
    build(q) {
      return {
        text: `SELECT h."PurchaseDate", h."PurchaseCode", s."SupplierName" AS "CustomerName", s."PhoneNo" AS "SupplierInfo",
                st."StockCode", st."StockName", d."Qty", d."Price", d."Amount", h."Note" AS "Remark"
         FROM "PurchaseHdr" h JOIN "PurchaseDtl" d ON h."PurchaseID" = d."PurchaseHDRID"
         JOIN "SupplierMaster" s ON h."SupplierID" = s."SupplierID"
         JOIN "StockMaster" st ON d."StockCode"::int = st."StockID"
         WHERE h."PurchaseDate"::date BETWEEN $1::date AND $2::date AND ($3::int IS NULL OR h."BranchID" = $3::int)
         ORDER BY h."PurchaseDate" LIMIT ${ROW_LIMIT}`,
        values: [need(q, "fromDate"), need(q, "toDate"), opt(q, "branchId")],
      };
    },
  },
  purchase_summary_by_item: {
    label: "Purchase Summary By Item",
    category: "Purchases",
    print: {
      orientation: "portrait",
      columns: [
        { field: "StockName", header: "Stock Name" },
        { field: "CategoryName", header: "Category" },
        { field: "Qty", header: "Qty", type: "int" },
        { field: "Price", header: "Each", type: "number" },
        { field: "Amount", header: "Total", type: "number" },
      ],
      totals: ["Amount"],
    },
    params: [{ name: "fromDate", type: "date", required: true }, { name: "toDate", type: "date", required: true }, { name: "branchId", type: "branch", required: false }, { name: "supplierId", type: "supplier", required: false }, { name: "categoryId", type: "category", required: false }],
    build(q) {
      const supplierId = opt(q, "supplierId", "");
      const categoryId = opt(q, "categoryId", "");
      return {
        text: `SELECT (s."StockCode" || ' - ' || s."StockName") AS "StockName", SUM(d."Qty") AS "Qty", d."Price", c."CategoryName", sup."SupplierName",
                SUM(d."Amount") AS "Amount"
         FROM "PurchaseHdr" h JOIN "PurchaseDtl" d ON h."PurchaseID" = d."PurchaseHDRID"
         JOIN "StockMaster" s ON d."StockCode"::int = s."StockID"
         JOIN "CategoryMaster" c ON s."CategoryID" = c."CategoryID"
         JOIN "SupplierMaster" sup ON h."SupplierID" = sup."SupplierID"
         WHERE h."PurchaseDate"::date BETWEEN $1::date AND $2::date AND ($3::int IS NULL OR h."BranchID" = $3::int)
           AND ($4 = '' OR h."SupplierID"::text = $4)
           AND ($5 = '' OR s."CategoryID"::text = $5)
         GROUP BY s."StockCode", s."StockName", d."Price", c."CategoryName", sup."SupplierName"
         ORDER BY s."StockName" LIMIT ${ROW_LIMIT}`,
        values: [need(q, "fromDate"), need(q, "toDate"), opt(q, "branchId"), supplierId, categoryId],
      };
    },
  },
  monthly_purchase_by_item: {
    label: "Monthly Purchase By Item (Current Month)",
    category: "Purchases",
    print: {
      orientation: "portrait",
      columns: [
        { field: "StockName", header: "Stock Name" },
        { field: "CategoryName", header: "Category" },
        { field: "Qty", header: "Qty", type: "int" },
        { field: "Price", header: "Each", type: "number" },
        { field: "_lineTotal", header: "Total", type: "number", compute: "qtyPrice" },
      ],
      totals: [],
    },
    params: [{ name: "branchId", type: "branch", required: false }],
    build(q) {
      return {
        text: `SELECT (s."StockCode" || '-' || s."StockName") AS "StockName", SUM(d."Qty") AS "Qty", d."Price", c."CategoryName"
         FROM "PurchaseHdr" h JOIN "PurchaseDtl" d ON h."PurchaseID" = d."PurchaseHDRID"
         JOIN "StockMaster" s ON d."StockCode"::int = s."StockID"
         JOIN "CategoryMaster" c ON s."CategoryID" = c."CategoryID"
         WHERE date_trunc('month', h."PurchaseDate"::date) = date_trunc('month', ${SQL_NOW} - interval '1 day')
           AND ($1::int IS NULL OR h."BranchID" = $1::int)
         GROUP BY s."StockCode", s."StockName", d."Price", c."CategoryName"
         ORDER BY s."StockName" LIMIT ${ROW_LIMIT}`,
        values: [opt(q, "branchId")],
      };
    },
  },
  cash_payments_purchase: {
    label: "Cash Payments (Purchases)",
    category: "Purchases",
    print: {
      orientation: "portrait",
      columns: [
        { field: "ReceiveDate", header: "Pay Date", type: "date" },
        { field: "SaleVoucher", header: "Sale Voucher" },
        { field: "SupplierName", header: "Supplier Name" },
        { field: "CustomerInfo", header: "Supplier Info" },
        { field: "Paid", header: "Paid", type: "number" },
      ],
      totals: ["Paid"],
    },
    params: [{ name: "fromDate", type: "date", required: true }, { name: "toDate", type: "date", required: true }, { name: "branchId", type: "branch", required: false }],
    build(q) {
      return {
        text: `SELECT p.paymentdate AS "ReceiveDate", p.code AS "SaleVoucher", sm."SupplierName", sm."PhoneNo" AS "CustomerInfo", p.paidamount AS "Paid"
         FROM "Payment" p JOIN "PurchaseHdr" h ON h."PurchaseCode" = p.code
         JOIN "SupplierMaster" sm ON h."SupplierID" = sm."SupplierID"
         WHERE (p.tablename = 'PURCHASE' OR p.tablename = 'CREDITPAID')
           AND p.paymentdate::date BETWEEN $1::date AND $2::date AND ($3::int IS NULL OR p.branchid = $3::int)
         ORDER BY p.paymentdate LIMIT ${ROW_LIMIT}`,
        values: [need(q, "fromDate"), need(q, "toDate"), opt(q, "branchId")],
      };
    },
  },
  purchase_creditors: {
    label: "Purchase Creditors (Unpaid)",
    category: "Purchases",
    print: {
      orientation: "portrait",
      columns: [
        { field: "PurchaseDate", header: "Date", type: "date" },
        { field: "PurchaseCode", header: "Vr No" },
        { field: "SupplierName", header: "Supplier" },
        { field: "TotalAmount", header: "Total", type: "number" },
        { field: "Paid", header: "Paid", type: "number" },
        { field: "LeftOver", header: "Credit", type: "number" },
      ],
      totals: ["TotalAmount", "Paid", "LeftOver"],
    },
    params: [{ name: "fromDate", type: "date", required: true }, { name: "toDate", type: "date", required: true }, { name: "branchId", type: "branch", required: false }, { name: "supplierId", type: "supplier", required: false }],
    build(q) {
      const supplierId = opt(q, "supplierId", "");
      return {
        text: `SELECT h."PurchaseCode", h."PurchaseDate", s."SupplierName", h."Discount", h."Tax", h."TotalAmount", h."Paid", h."LeftOver", h."Note"
         FROM "PurchaseHdr" h JOIN "SupplierMaster" s ON h."SupplierID" = s."SupplierID"
         WHERE h."Status" = 'LEFTOVER' AND h."PurchaseDate"::date BETWEEN $1::date AND $2::date AND ($3::int IS NULL OR h."BranchID" = $3::int)
           AND ($4 = '' OR h."SupplierID"::text = $4)
         ORDER BY h."PurchaseDate" LIMIT ${ROW_LIMIT}`,
        values: [need(q, "fromDate"), need(q, "toDate"), opt(q, "branchId"), supplierId],
      };
    },
  },

  // ---------- Returns ----------
  return_summary_by_item: {
    label: "Return / Damage Summary By Item",
    category: "Returns",
    print: {
      orientation: "portrait",
      columns: [
        { field: "Date", header: "Date", type: "date" },
        { field: "SupplierName", header: "Supplier Name" },
        { field: "StockName", header: "Stock Name" },
        { field: "Qty", header: "Qty", type: "int" },
        { field: "Price", header: "Price", type: "number" },
      ],
      totals: [],
    },
    params: [{ name: "fromDate", type: "date", required: true }, { name: "toDate", type: "date", required: true }, { name: "branchId", type: "branch", required: false }, { name: "type", type: "select", options: ["RETURN", "DAMAGE"], required: true }, { name: "supplierId", type: "supplier", required: false }],
    build(q) {
      const supplierId = opt(q, "supplierId", "");
      return {
        text: `SELECT h."Date", s."StockCode", s."StockName", SUM(d."Qty") AS "Qty", d."Price", c."CategoryName", sm."SupplierName",
                h."Type", SUM(d."Amount") AS "Amount"
         FROM "ReturnHdr" h JOIN "ReturnDtl" d ON h."ReturnID" = d."ReturnHDRID"
         JOIN "StockMaster" s ON d."StockCode"::int = s."StockID"
         JOIN "CategoryMaster" c ON s."CategoryID" = c."CategoryID"
         JOIN "SupplierMaster" sm ON h."SupplierID" = sm."SupplierID"
         WHERE ($5 = '' OR h."SupplierID"::text = $5)
           AND h."Date"::date BETWEEN $1::date AND $2::date AND h."Type" = $4 AND ($3::int IS NULL OR h."BranchID" = $3::int)
         GROUP BY h."Date", s."StockCode", s."StockName", d."Price", c."CategoryName", sm."SupplierName", h."Type"
         ORDER BY h."Date" LIMIT ${ROW_LIMIT}`,
        values: [need(q, "fromDate"), need(q, "toDate"), opt(q, "branchId"), need(q, "type"), supplierId],
      };
    },
  },
  monthly_return_by_item: {
    label: "Monthly Return / Damage By Item (Current Month)",
    category: "Returns",
    print: {
      orientation: "portrait",
      columns: [
        { field: "StockName", header: "Stock Name" },
        { field: "CategoryName", header: "Category" },
        { field: "Qty", header: "Qty", type: "int" },
        { field: "Price", header: "Each", type: "number" },
        { field: "_lineTotal", header: "Total", type: "number", compute: "qtyPrice" },
      ],
      totals: [],
    },
    params: [{ name: "branchId", type: "branch", required: false }, { name: "status", type: "select", options: ["PAID", "LEFTOVER"], required: true }],
    build(q) {
      return {
        text: `SELECT (s."StockCode" || ' - ' || s."StockName") AS "StockName", SUM(d."Qty") AS "Qty", d."Price", c."CategoryName", h."Status"
         FROM "ReturnHdr" h JOIN "ReturnDtl" d ON h."ReturnID" = d."ReturnHDRID"
         JOIN "StockMaster" s ON d."StockCode"::int = s."StockID"
         JOIN "CategoryMaster" c ON s."CategoryID" = c."CategoryID"
         WHERE date_trunc('month', h."Date"::date) = date_trunc('month', ${SQL_NOW} - interval '1 day')
           AND h."Status" = $2 AND ($1::int IS NULL OR h."BranchID" = $1::int)
         GROUP BY s."StockCode", s."StockName", d."Price", c."CategoryName", h."Status"
         ORDER BY s."StockName" LIMIT ${ROW_LIMIT}`,
        values: [opt(q, "branchId"), need(q, "status")],
      };
    },
  },
  return_creditors: {
    label: "Return / Damage Creditors (Unpaid)",
    category: "Returns",
    print: {
      orientation: "portrait",
      columns: [
        { field: "ReturnCode", header: "Code" },
        { field: "Date", header: "Date", type: "date" },
        { field: "SupplierName", header: "Supplier" },
        { field: "TotalAmount", header: "Total", type: "number" },
        { field: "Paid", header: "Paid", type: "number" },
        { field: "LeftOver", header: "Credit", type: "number" },
        { field: "Note", header: "Note" },
      ],
      totals: ["TotalAmount", "Paid", "LeftOver"],
    },
    params: [{ name: "branchId", type: "branch", required: false }, { name: "type", type: "select", options: ["RETURN", "DAMAGE"], required: true }, { name: "supplierId", type: "supplier", required: false }],
    build(q) {
      const supplierId = opt(q, "supplierId", "");
      return {
        text: `SELECT h."ReturnCode", h."Date", s."SupplierName", h."TotalAmount", h."Paid", h."LeftOver", h."Note", h."Type"
         FROM "ReturnHdr" h JOIN "SupplierMaster" s ON h."SupplierID" = s."SupplierID"
         WHERE ($1::int IS NULL OR h."BranchID" = $1::int) AND h."Status" = 'LEFTOVER' AND h."Type" = $2
           AND ($3 = '' OR h."SupplierID"::text = $3)
         ORDER BY h."Date" LIMIT ${ROW_LIMIT}`,
        values: [opt(q, "branchId"), need(q, "type"), supplierId],
      };
    },
  },
  sale_return_summary: {
    label: "Sale Return Summary By Item",
    category: "Returns",
    print: {
      orientation: "portrait",
      columns: [
        { field: "StockName", header: "Stock Name" },
        { field: "CategoryName", header: "Category" },
        { field: "Qty", header: "Qty", type: "int" },
        { field: "Price", header: "Price", type: "number" },
        { field: "Amount", header: "Amount", type: "number" },
        { field: "TotalPaid", header: "Total Paid", type: "number" },
      ],
      totals: ["Amount"],
    },
    params: [{ name: "fromDate", type: "date", required: true }, { name: "toDate", type: "date", required: true }],
    build(q) {
      return {
        text: `SELECT (s."StockCode" || ' - ' || s."StockName") AS "StockName", c."CategoryName", SUM(d."Qty") AS "Qty", d."Price", SUM(d."Amount") AS "Amount",
                (SELECT SUM(paidamount) FROM "Payment" WHERE tablename = 'SALERETURN' AND paymentdate::date BETWEEN $1::date AND $2::date) AS "TotalPaid"
         FROM "SaleReturnDtl" d JOIN "StockMaster" s ON d."StockID" = s."StockID"
         JOIN "CategoryMaster" c ON s."CategoryID" = c."CategoryID"
         WHERE d."CreateDate"::date BETWEEN $1::date AND $2::date
         GROUP BY s."StockCode", s."StockName", c."CategoryName", d."Price" LIMIT ${ROW_LIMIT}`,
        values: [need(q, "fromDate"), need(q, "toDate")],
      };
    },
  },
  sale_return_by_customer: {
    label: "Sale Return Detail By Customer",
    category: "Returns",
    print: {
      orientation: "portrait",
      columns: [
        { field: "ReturnDate", header: "Return Date", type: "date" },
        { field: "SaleCode", header: "Sale Code" },
        { field: "StockName", header: "Stock Name" },
        { field: "CategoryName", header: "Category" },
        { field: "PatientName", header: "Customer" },
        { field: "Qty", header: "Qty", type: "int" },
        { field: "Price", header: "Price", type: "number" },
        { field: "Amount", header: "Amount", type: "number" },
      ],
      totals: ["Amount"],
    },
    params: [{ name: "fromDate", type: "date", required: true }, { name: "toDate", type: "date", required: true }, { name: "branchId", type: "branch", required: false }],
    build(q) {
      // MDY 0011: one row per return per item, with the return date and the
      // invoice the items came back from.
      return {
        text: `SELECT to_char(h."ReturnDate"::date, 'YYYY-MM-DD') AS "ReturnDate", h."SaleCode",
                (s."StockCode" || ' - ' || s."StockName") AS "StockName", SUM(d."Qty") AS "Qty", d."Price", c."CategoryName", pm."PatientName",
                SUM(d."Amount") AS "Amount"
         FROM "SaleReturnHDR" h JOIN "SaleReturnDtl" d ON h."SaleReturnHDRID" = d."SaleReturnHdrID"
         JOIN "StockMaster" s ON d."StockID" = s."StockID"
         LEFT JOIN "CategoryMaster" c ON s."CategoryID" = c."CategoryID"
         LEFT JOIN "PatientMaster" pm ON h."PatientID" = pm."PatientID"
         WHERE h."ReturnDate"::date BETWEEN $1::date AND $2::date AND ($3::int IS NULL OR h."BranchID" = $3::int)
         GROUP BY h."SaleReturnHDRID", h."ReturnDate", h."SaleCode", s."StockCode", s."StockName", d."Price", c."CategoryName", pm."PatientName"
         ORDER BY h."ReturnDate", h."SaleCode", s."StockName" LIMIT ${ROW_LIMIT}`,
        values: [need(q, "fromDate"), need(q, "toDate"), opt(q, "branchId")],
      };
    },
  },

  // ---------- Stock ----------
  stock_balance_by_date: {
    label: "Stock Balance As Of Date",
    category: "Stock",
    print: {
      orientation: "portrait",
      columns: [
        { field: "Branch", header: "Branch" },
        { field: "StockCode", header: "Stock Code" },
        { field: "StockName", header: "Stock Name" },
        { field: "StockBalance", header: "Stock Balance", type: "int" },
        { field: "AvgPurchasePrice", header: "Avg Purchase Price", type: "number" },
        { field: "TotalValue", header: "Total", type: "number" },
      ],
      totals: ["TotalValue"],
    },
    params: [{ name: "asOfDate", type: "date", required: true }, { name: "branchId", type: "branch", required: false }, { name: "stockCode", type: "text", required: false }],
    build(q) {
      const branchId = opt(q, "branchId", null);
      const stockCode = opt(q, "stockCode", null);
      return {
        text: `WITH movements AS (
           SELECT sm."StockID",
             COALESCE((SELECT SUM(pd."Qty") FROM "PurchaseDtl" pd JOIN "PurchaseHdr" ph ON pd."PurchaseHDRID" = ph."PurchaseID"
               WHERE pd."StockCode"::int = sm."StockID" AND ph."PurchaseDate"::date <= $1::date
                 AND ($2::int IS NULL OR ph."BranchID" = $2::int)), 0)
             +
             COALESCE((SELECT SUM(srd."Qty") FROM "SaleReturnDtl" srd JOIN "SaleReturnHDR" srh ON srd."SaleReturnHdrID" = srh."SaleReturnHDRID"
               WHERE srd."StockID" = sm."StockID" AND srh."ReturnDate"::date <= $1::date
                 AND ($2::int IS NULL OR srh."BranchID" = $2::int)), 0)
             +
             COALESCE((SELECT SUM(td."Qty") FROM "TransferDtl" td JOIN "TransferHdr" th ON td."TransferHdrID" = th."TransferID"
               WHERE td."FK_StockCode"::int = sm."StockID" AND th."TransferStatus" = 'Done' AND th."TransferDate"::date <= $1::date
                 AND th."ToBranchID" = $2::int), 0)
             -
             COALESCE((SELECT SUM(sd."Qty") FROM "SaleDtl" sd JOIN "SaleHdr" sh ON sd."SaleHDRID" = sh."SaleID"
               WHERE sd."StockCode"::int = sm."StockID" AND sh."SaleDate"::date <= $1::date
                 AND ($2::int IS NULL OR sh."BranchID" = $2::int)), 0)
             -
             COALESCE((SELECT SUM(rd."Qty") FROM "ReturnDtl" rd JOIN "ReturnHdr" rh ON rd."ReturnHDRID" = rh."ReturnID"
               WHERE rd."StockCode"::int = sm."StockID" AND rh."Date"::date <= $1::date
                 AND ($2::int IS NULL OR rh."BranchID" = $2::int)), 0)
             -
             COALESCE((SELECT SUM(td."Qty") FROM "TransferDtl" td JOIN "TransferHdr" th ON td."TransferHdrID" = th."TransferID"
               WHERE td."FK_StockCode"::int = sm."StockID" AND th."TransferDate"::date <= $1::date
                 -- Stock leaves the source when the transfer is created (Open),
                 -- not when it is received. For All Branches only the still-Open
                 -- (in transit) quantity is missing; Done ones net to zero.
                 AND (CASE WHEN $2::int IS NULL THEN th."TransferStatus" <> 'Done' ELSE th."FromBranchID" = $2::int END)), 0)
             +
             COALESCE((SELECT SUM(a."AdjustedQty" - a."CurrentQty") FROM "Adjustment" a
               WHERE a."StockID" = sm."StockID" AND a."AdjustmentDate"::date <= $1::date
                 AND ($2::int IS NULL OR a."BranchID" = $2::int)), 0)
             AS "CalculatedBalance"
           FROM "StockMaster" sm
         ),
         -- Weighted by qty, across all branches: stock that reached a branch by
         -- transfer has no purchase row there, but it still cost what was paid.
         purchase_cost AS (
           SELECT pd."StockCode"::int AS "StockID",
             SUM(pd."Amount") / NULLIF(SUM(pd."Qty"), 0) AS "AvgPurchasePrice"
           FROM "PurchaseDtl" pd JOIN "PurchaseHdr" ph ON pd."PurchaseHDRID" = ph."PurchaseID"
           WHERE ph."PurchaseDate"::date <= $1::date
           GROUP BY pd."StockCode"::int
         )
         SELECT $1::date AS "BalanceAsOfDate",
           COALESCE((SELECT branchname FROM "Branch" WHERE id = $2::int), 'All Branches') AS "Branch",
           sm."StockID", sm."StockCode", sm."StockName", sm."StockType", sm."Barcode", cat."CategoryName",
           mov."CalculatedBalance" AS "StockBalance",
           pc."AvgPurchasePrice",
           mov."CalculatedBalance" * pc."AvgPurchasePrice" AS "TotalValue"
         FROM "StockMaster" sm JOIN movements mov ON sm."StockID" = mov."StockID"
         LEFT JOIN purchase_cost pc ON sm."StockID" = pc."StockID"
         LEFT JOIN "CategoryMaster" cat ON sm."CategoryID" = cat."CategoryID"
         WHERE ($3::text IS NULL OR sm."StockCode" ILIKE '%' || $3 || '%' OR sm."StockName" ILIKE '%' || $3 || '%' OR sm."Barcode" = $3)
         ORDER BY sm."StockName" LIMIT ${ROW_LIMIT}`,
        values: [need(q, "asOfDate"), branchId, stockCode],
      };
    },
  },

  stock_adjustment_report: {
    label: "Stock Adjustment Report",
    category: "Stock",
    // Only users given this permission (or superusers) see this report.
    perm: "FrmStockAdjustReport",
    print: {
      orientation: "landscape",
      columns: [
        { field: "AdjustmentDate", header: "Date", type: "date" },
        { field: "BranchName", header: "Branch" },
        { field: "StockCode", header: "Stock Code" },
        { field: "StockName", header: "Stock Name" },
        { field: "CategoryName", header: "Category" },
        { field: "CurrentQty", header: "Qty Before", type: "int" },
        { field: "AdjustedQty", header: "Qty After", type: "int" },
        { field: "DiffQty", header: "Difference", type: "int" },
      ],
      totals: ["DiffQty"],
    },
    params: [
      { name: "fromDate", type: "date", required: true },
      { name: "toDate", type: "date", required: true },
      { name: "branchId", type: "branch", required: false },
      { name: "stockCode", type: "text", required: false },
    ],
    build(q) {
      return {
        text: `SELECT a."AdjustmentDate", b.branchname AS "BranchName", sm."StockCode", sm."StockName", cat."CategoryName",
                a."CurrentQty", a."AdjustedQty", (a."AdjustedQty" - a."CurrentQty") AS "DiffQty"
         FROM "Adjustment" a
         JOIN "StockMaster" sm ON a."StockID" = sm."StockID"
         LEFT JOIN "CategoryMaster" cat ON sm."CategoryID" = cat."CategoryID"
         LEFT JOIN "Branch" b ON a."BranchID" = b.id
         WHERE a."AdjustmentDate"::date BETWEEN $1::date AND $2::date
           AND ($3::int IS NULL OR a."BranchID" = $3::int)
           AND ($4::text IS NULL OR sm."StockCode" ILIKE '%' || $4 || '%' OR sm."StockName" ILIKE '%' || $4 || '%' OR sm."Barcode" = $4)
         ORDER BY a."AdjustmentDate", a."AdjustmentID" LIMIT ${ROW_LIMIT}`,
        values: [need(q, "fromDate"), need(q, "toDate"), opt(q, "branchId", null), opt(q, "stockCode", null)],
      };
    },
  },

  // ---------- Expenses / Profit ----------
  expense_report: {
    label: "Expense Report (Detail)",
    category: "Finance",
    print: {
      orientation: "portrait",
      columns: [
        { field: "ExpenseDate", header: "Expense Date", type: "date" },
        { field: "BranchName", header: "Branch Name" },
        { field: "Description", header: "Description" },
        { field: "Amount", header: "Amount", type: "number" },
      ],
      totals: ["Amount"],
    },
    params: [{ name: "fromDate", type: "date", required: true }, { name: "toDate", type: "date", required: true }, { name: "branchId", type: "branch", required: false }],
    build(q) {
      const branchId = opt(q, "branchId", null);
      return {
        text: `SELECT e.expensedate AS "ExpenseDate", b.branchname AS "BranchName", et.expensetype AS "ExpenseType",
                e.description AS "Description", e.amount AS "Amount", e.createuser AS "CreatedBy"
         FROM "Expense" e LEFT JOIN "ExpenseType" et ON e.expensetypeid = et.expensetypeid
         LEFT JOIN "Branch" b ON e.branchid = b.id
         WHERE e.expensedate::date BETWEEN $1::date AND $2::date AND e.status != 'delete'
           AND ($3::int IS NULL OR e.branchid = $3::int)
         ORDER BY e.expensedate LIMIT ${ROW_LIMIT}`,
        values: [need(q, "fromDate"), need(q, "toDate"), branchId],
      };
    },
  },
  expense_summary: {
    label: "Expense Summary By Type",
    category: "Finance",
    print: {
      orientation: "portrait",
      columns: [
        { field: "ExpenseType", header: "Expense Type" },
        { field: "TotalExpense", header: "Amount", type: "number" },
      ],
      totals: ["TotalExpense"],
    },
    params: [{ name: "fromDate", type: "date", required: true }, { name: "toDate", type: "date", required: true }, { name: "branchId", type: "branch", required: false }],
    build(q) {
      return {
        text: `SELECT et.expensetype AS "ExpenseType", SUM(e.amount) AS "TotalExpense"
         FROM "Expense" e JOIN "ExpenseType" et ON e.expensetypeid = et.expensetypeid
         WHERE e.expensedate::date BETWEEN $1::date AND $2::date AND e.status != 'delete' AND ($3::int IS NULL OR e.branchid = $3::int)
         GROUP BY et.expensetype LIMIT ${ROW_LIMIT}`,
        values: [need(q, "fromDate"), need(q, "toDate"), opt(q, "branchId")],
      };
    },
  },
  profit_report: {
    label: "Daily Profit Report",
    category: "Finance",
    print: {
      orientation: "portrait",
      columns: [
        { field: "SaleDate", header: "Date", type: "date" },
        { field: "SaleTotal", header: "Sale", type: "number" },
        { field: "SaleReturnTotal", header: "Sale Return", type: "number" },
        { field: "ServiceTotal", header: "Service", type: "number" },
        { field: "PurchaseTotal", header: "Purchase", type: "number" },
        { field: "ReturnTotal", header: "Return", type: "number" },
        { field: "DamageTotal", header: "Damage", type: "number" },
        { field: "TransferIn", header: "Transfer In", type: "number" },
        { field: "TransferOut", header: "Transfer Out", type: "number" },
        { field: "ExpenseTotal", header: "Expense", type: "number" },
      ],
      totals: ["SaleTotal", "SaleReturnTotal", "ServiceTotal", "PurchaseTotal", "ReturnTotal", "DamageTotal", "TransferIn", "TransferOut", "ExpenseTotal"],
    },
    params: [{ name: "fromDate", type: "date", required: true }, { name: "toDate", type: "date", required: true }, { name: "branchId", type: "branch", required: false }],
    build(q) {
      // MDY 0024: each source totalled per day once and joined to the days
      // (nine sub-queries for every day were slow). Blank branch = all;
      // transfers between the shop's own branches then show 0.
      return {
        text: `WITH days AS (SELECT d::date AS d FROM generate_series($1::date, $2::date, interval '1 day') AS d),
         sale AS (
           SELECT "SaleDate"::date AS d, sum("TotalAmount") AS v FROM "SaleHdr"
            WHERE "SaleDate" >= $1::date AND "SaleDate" < $2::date + 1 AND ($3::int IS NULL OR "BranchID" = $3::int) GROUP BY 1),
         sret AS (
           SELECT "ReturnDate"::date AS d, sum("ReturnBalance") AS v FROM "SaleReturnHDR"
            WHERE "ReturnDate" >= $1::date AND "ReturnDate" < $2::date + 1 AND ($3::int IS NULL OR "BranchID" = $3::int) GROUP BY 1),
         service AS (
           SELECT h."SaleDate"::date AS d, sum(dt."Amount") AS v
             FROM "SaleHdr" h JOIN "SaleDtl" dt ON h."SaleID" = dt."SaleHDRID"
             JOIN "StockMaster" s ON dt."StockCode"::int = s."StockID"
            WHERE s."CategoryID" = 2 AND h."SaleDate" >= $1::date AND h."SaleDate" < $2::date + 1 AND ($3::int IS NULL OR h."BranchID" = $3::int)
            GROUP BY 1),
         purchase AS (
           SELECT "PurchaseDate"::date AS d, sum("TotalAmount") AS v FROM "PurchaseHdr"
            WHERE "PurchaseDate" >= $1::date AND "PurchaseDate" < $2::date + 1 AND ($3::int IS NULL OR "BranchID" = $3::int) GROUP BY 1),
         ret AS (
           SELECT "Date"::date AS d, sum("TotalAmount") FILTER (WHERE "Type" = 'RETURN') AS r,
                  sum("TotalAmount") FILTER (WHERE "Type" = 'DAMAGE') AS dm
             FROM "ReturnHdr"
            WHERE "Date" >= $1::date AND "Date" < $2::date + 1 AND ($3::int IS NULL OR "BranchID" = $3::int) GROUP BY 1),
         tin AS (
           SELECT "TransferDate"::date AS d, sum("TotalAmount") AS v FROM "TransferHdr"
            WHERE "TransferDate" >= $1::date AND "TransferDate" < $2::date + 1 AND "ToBranchID" = $3::int AND "TransferStatus" = 'Done' GROUP BY 1),
         tout AS (
           SELECT "TransferDate"::date AS d, sum("TotalAmount") AS v FROM "TransferHdr"
            WHERE "TransferDate" >= $1::date AND "TransferDate" < $2::date + 1 AND "FromBranchID" = $3::int GROUP BY 1),
         exp AS (
           SELECT expensedate::date AS d, sum(amount) AS v FROM "Expense"
            WHERE status != 'delete' AND expensedate >= $1::date AND expensedate < $2::date + 1 AND ($3::int IS NULL OR branchid = $3::int) GROUP BY 1)
         SELECT days.d AS "SaleDate",
                COALESCE(sale.v, 0) AS "SaleTotal", COALESCE(sret.v, 0) AS "SaleReturnTotal", COALESCE(service.v, 0) AS "ServiceTotal",
                COALESCE(purchase.v, 0) AS "PurchaseTotal", COALESCE(ret.r, 0) AS "ReturnTotal", COALESCE(ret.dm, 0) AS "DamageTotal",
                COALESCE(tin.v, 0) AS "TransferIn", COALESCE(tout.v, 0) AS "TransferOut", COALESCE(exp.v, 0) AS "ExpenseTotal"
           FROM days
           LEFT JOIN sale ON sale.d = days.d LEFT JOIN sret ON sret.d = days.d LEFT JOIN service ON service.d = days.d
           LEFT JOIN purchase ON purchase.d = days.d LEFT JOIN ret ON ret.d = days.d
           LEFT JOIN tin ON tin.d = days.d LEFT JOIN tout ON tout.d = days.d LEFT JOIN exp ON exp.d = days.d
          ORDER BY days.d LIMIT ${ROW_LIMIT}`,
        values: [need(q, "fromDate"), need(q, "toDate"), opt(q, "branchId")],
      };
    },
  },
  balance_sheet_report: {
    label: "Balance Sheet",
    category: "Finance",
    // Ported from the legacy "BalanceSheet" stored proc / R_BalanceSheet.rdlc.
    // That proc isn't present in this migrated database (only a stale,
    // manually-populated temp_balancesheet row survived the migration), so
    // each line below is reconstructed from the RDLC's field labels using the
    // same underlying tables/aggregates already established by the other
    // ported reports (Payment.tablename for cash movements, Hdr.LeftOver for
    // outstanding debt, ReturnHdr.Type for return/damage splits, etc).
    // "FEE" (a component of the RDLC's "Service Sales" alongside its
    // mislabeled "REFUND" field, itself confirmed elsewhere - see profit_report
    // - to actually mean category-2 "service" sales) has no discoverable
    // source in this schema and is treated as 0.
    print: {
      orientation: "portrait",
      statement: {
        lines: [
          { section: "Sale Revenue" },
          { label: "Product Sales", field: "ProductSales" },
          { label: "Sale Debt Receives", field: "SaleDebtReceives" },
          { label: "Sale Returns", field: "SaleReturns" },
          { label: "Sale Debts", field: "SaleDebts" },
          { label: "Service Sales", field: "ServiceSales" },
          { label: "Total Sale Revenue", field: "TotalSaleRevenue", bold: true },
          { section: "Purchase Expenses" },
          { label: "Purchase Stocks", field: "PurchaseStocks" },
          { label: "Purchase Credit Payments", field: "PurchaseCreditPayments" },
          { label: "Purchase Return Receives", field: "PurchaseReturnReceives" },
          { label: "Purchase Return Debts", field: "PurchaseReturnDebts" },
          { label: "Purchase Return Debt Receives", field: "PurchaseReturnDebtReceives" },
          { label: "Purchase Credits", field: "PurchaseCredits" },
          { label: "Damage Stocks", field: "DamageStocks" },
          { label: "Total Purchase Income", field: "TotalPurchaseIncome", bold: true },
          { section: "Sale Expenses" },
          { label: "Sale Refunds", field: "SaleRefunds" },
          { label: "Total Sale Expenses", field: "TotalSaleExpenses", bold: true },
          { section: "Income" },
          { label: "Total Income", field: "TotalIncome", bold: true },
          { section: "Expense" },
          { label: "Total Purchase Expenses", field: "TotalPurchaseExpenses", bold: true },
          { label: "Total Expenses", field: "TotalExpenses", bold: true },
          { label: "Total Debts", field: "TotalDebts", bold: true },
          { label: "Total Credits", field: "TotalCredits", bold: true },
          { label: "Net Earning", field: "NetEarning", bold: true, big: true },
          { section: "General Expense" },
          { label: "Total General Expense", field: "TotalGeneralExpense" },
          { label: "Transfer In", field: "TransferIn" },
          { label: "Transfer Out", field: "TransferOut" },
        ],
      },
    },
    params: [{ name: "fromDate", type: "date", required: true }, { name: "toDate", type: "date", required: true }, { name: "branchId", type: "branch", required: false }],
    build(q) {
      const fromDate = need(q, "fromDate");
      const toDate = need(q, "toDate");
      const branchId = opt(q, "branchId");
      return {
        text: `WITH raw AS (
           SELECT
             COALESCE((SELECT SUM(p.paidamount) FROM "Payment" p WHERE p.tablename = 'SALE' AND p.paymentdate::date BETWEEN $1::date AND $2::date AND ($3::int IS NULL OR p.branchid = $3::int)), 0) AS "SALE",
             COALESCE((SELECT SUM(p.paidamount) FROM "Payment" p WHERE p.tablename = 'DEBITPAID' AND p.paymentdate::date BETWEEN $1::date AND $2::date AND ($3::int IS NULL OR p.branchid = $3::int)), 0) AS "DEBITPAID",
             COALESCE((SELECT SUM(p.paidamount) FROM "Payment" p WHERE p.tablename = 'PURCHASE' AND p.paymentdate::date BETWEEN $1::date AND $2::date AND ($3::int IS NULL OR p.branchid = $3::int)), 0) AS "PURCHASE",
             COALESCE((SELECT SUM(p.paidamount) FROM "Payment" p WHERE p.tablename = 'CREDITPAID' AND p.paymentdate::date BETWEEN $1::date AND $2::date AND ($3::int IS NULL OR p.branchid = $3::int)), 0) AS "CREDITPAID",
             COALESCE((SELECT SUM(p.paidamount) FROM "Payment" p WHERE p.tablename = 'SALERETURN' AND p.paymentdate::date BETWEEN $1::date AND $2::date AND ($3::int IS NULL OR p.branchid = $3::int)), 0) AS "SALERETURN",
             COALESCE((SELECT SUM(p.paidamount) FROM "Payment" p WHERE p.tablename = 'DEBITRETURN' AND p.paymentdate::date BETWEEN $1::date AND $2::date AND ($3::int IS NULL OR p.branchid = $3::int)), 0) AS "DEBITRETURN",
             COALESCE((SELECT SUM(h."Paid") FROM "ReturnHdr" h WHERE h."Type" = 'RETURN' AND h."Date"::date BETWEEN $1::date AND $2::date AND ($3::int IS NULL OR h."BranchID" = $3::int)), 0) AS "PRETURN",
             COALESCE((SELECT SUM(h."LeftOver") FROM "ReturnHdr" h WHERE h."Type" = 'RETURN' AND h."Date"::date BETWEEN $1::date AND $2::date AND ($3::int IS NULL OR h."BranchID" = $3::int)), 0) AS "PDEBIT",
             COALESCE((SELECT SUM(h."TotalAmount") FROM "ReturnHdr" h WHERE h."Type" = 'DAMAGE' AND h."Date"::date BETWEEN $1::date AND $2::date AND ($3::int IS NULL OR h."BranchID" = $3::int)), 0) AS "DAMAGE",
             COALESCE((SELECT SUM(h."LeftOver") FROM "SaleHdr" h WHERE h."SaleDate"::date BETWEEN $1::date AND $2::date AND ($3::int IS NULL OR h."BranchID" = $3::int)), 0) AS "DEBIT",
             COALESCE((SELECT SUM(h."LeftOver") FROM "PurchaseHdr" h WHERE h."PurchaseDate"::date BETWEEN $1::date AND $2::date AND ($3::int IS NULL OR h."BranchID" = $3::int)), 0) AS "CREDIT",
             COALESCE((SELECT SUM(dt."Amount") FROM "SaleHdr" h JOIN "SaleDtl" dt ON h."SaleID" = dt."SaleHDRID" JOIN "StockMaster" s ON dt."StockCode"::int = s."StockID"
               WHERE s."CategoryID" = 2 AND ($3::int IS NULL OR h."BranchID" = $3::int) AND h."SaleDate"::date BETWEEN $1::date AND $2::date), 0) AS "REFUND",
             COALESCE((SELECT SUM(amount) FROM "Expense" WHERE status != 'delete' AND expensedate::date BETWEEN $1::date AND $2::date AND ($3::int IS NULL OR branchid = $3::int)), 0) AS "EXPENSE",
             COALESCE((SELECT SUM("TotalAmount") FROM "TransferHdr" WHERE "TransferDate"::date BETWEEN $1::date AND $2::date AND "ToBranchID" = $3 AND "TransferStatus" = 'Done'), 0) AS "TransferIn",
             COALESCE((SELECT SUM("TotalAmount") FROM "TransferHdr" WHERE "TransferDate"::date BETWEEN $1::date AND $2::date AND "FromBranchID" = $3), 0) AS "TransferOut"
         )
         SELECT
           ("SALE" - "REFUND") AS "ProductSales",
           "REFUND" AS "ServiceSales",
           "DEBITPAID" AS "SaleDebtReceives",
           "SALERETURN" AS "SaleReturns",
           "DEBIT" AS "SaleDebts",
           ("SALE" + "DEBITPAID") AS "TotalSaleRevenue",
           "PURCHASE" AS "PurchaseStocks",
           "CREDITPAID" AS "PurchaseCreditPayments",
           "PRETURN" AS "PurchaseReturnReceives",
           "PDEBIT" AS "PurchaseReturnDebts",
           "DEBITRETURN" AS "PurchaseReturnDebtReceives",
           "CREDIT" AS "PurchaseCredits",
           "DAMAGE" AS "DamageStocks",
           ("PRETURN" + "DEBITRETURN") AS "TotalPurchaseIncome",
           "REFUND" AS "SaleRefunds",
           ("REFUND" + "SALERETURN" + "DAMAGE") AS "TotalSaleExpenses",
           ("SALE" + "DEBITPAID" + "PRETURN" + "DEBITRETURN") AS "TotalIncome",
           ("PURCHASE" + "CREDITPAID") AS "TotalPurchaseExpenses",
           ("PURCHASE" + "CREDITPAID" + "SALERETURN" + "DAMAGE" + "REFUND" + "EXPENSE") AS "TotalExpenses",
           ("DEBIT" + "PDEBIT") AS "TotalDebts",
           "CREDIT" AS "TotalCredits",
           "EXPENSE" AS "TotalGeneralExpense",
           "TransferIn" AS "TransferIn",
           "TransferOut" AS "TransferOut",
           (("SALE" + "DEBITPAID" + "PRETURN" + "DEBITRETURN") + ("DEBIT" + "PDEBIT") - ("PURCHASE" + "CREDITPAID" + "SALERETURN" + "DAMAGE" + "REFUND" + "EXPENSE") + "CREDIT" + "TransferIn" - "TransferOut") AS "NetEarning"
         FROM raw`,
        values: [fromDate, toDate, branchId],
      };
    },
  },

  // ---------- Transfers ----------
  transfer_report_detail: {
    label: "Transfer Report (Detail)",
    category: "Transfers",
    print: {
      orientation: "portrait",
      columns: [
        { field: "TransferCode", header: "Transfer Code" },
        { field: "TransferDate", header: "Transfer Date", type: "date" },
        { field: "FromBranch", header: "From Branch" },
        { field: "ToBranch", header: "To Branch" },
        { field: "StockCode", header: "Stock Code" },
        { field: "StockName", header: "Stock Name" },
        { field: "Qty", header: "Qty", type: "int" },
        { field: "Price", header: "Price", type: "number" },
        { field: "Total", header: "Total Amount", type: "number" },
        { field: "TransferStatus", header: "Status" },
      ],
      totals: [],
    },
    params: [
      { name: "branchId", type: "branch", required: true },
      { name: "reportType", type: "select", options: ["TransferIn", "TransferOut"], required: true },
      { name: "fromDate", type: "date", required: true },
      { name: "toDate", type: "date", required: true },
      { name: "status", type: "select", options: ["Open", "Done"], required: false },
      { name: "filterBranchId", type: "branch", required: false },
    ],
    build(q) {
      const reportType = need(q, "reportType");
      const status = opt(q, "status", null);
      const filterBranchId = opt(q, "filterBranchId", null);
      const isOut = reportType === "TransferOut";
      return {
        text: `SELECT th."TransferID", th."TransferCode", th."TransferDate", bf.branchname AS "FromBranch", bt.branchname AS "ToBranch",
                th."TransferStatus", th."TransferBy", sm."StockCode", sm."StockName", td."Qty", td."Price", td."Total",
                '${isOut ? "Transfer Out" : "Transfer In"}' AS "ReportType"
         FROM "TransferHdr" th JOIN "TransferDtl" td ON th."TransferID" = td."TransferHdrID"
         JOIN "Branch" bf ON th."FromBranchID" = bf.id JOIN "Branch" bt ON th."ToBranchID" = bt.id
         JOIN "StockMaster" sm ON td."FK_StockCode"::int = sm."StockID"
         WHERE th."${isOut ? "FromBranchID" : "ToBranchID"}" = $1
           AND th."TransferDate"::date BETWEEN $2::date AND $3::date
           AND ($4::text IS NULL OR th."TransferStatus" = $4)
           AND ($5::int IS NULL OR th."${isOut ? "ToBranchID" : "FromBranchID"}" = $5::int)
         ORDER BY th."TransferDate", th."TransferID" LIMIT ${ROW_LIMIT}`,
        values: [need(q, "branchId"), need(q, "fromDate"), need(q, "toDate"), status, filterBranchId],
      };
    },
  },
  transfer_report_summary: {
    label: "Transfer Report (Summary)",
    category: "Transfers",
    print: {
      orientation: "portrait",
      columns: [
        { field: "StockCode", header: "Stock Code" },
        { field: "StockName", header: "Stock Name" },
        { field: "TotalQty", header: "Total Qty", type: "int" },
        { field: "TotalAmount", header: "Total Amount", type: "number" },
      ],
      group: { field: "BranchName", subtotalLabel: "Branch Total", subtotalColumns: ["TotalQty", "TotalAmount"] },
      totals: [],
    },
    params: [
      { name: "branchId", type: "branch", required: true },
      { name: "reportType", type: "select", options: ["TransferIn", "TransferOut"], required: true },
      { name: "fromDate", type: "date", required: true },
      { name: "toDate", type: "date", required: true },
      { name: "status", type: "select", options: ["Open", "Done"], required: false },
      { name: "filterBranchId", type: "branch", required: false },
    ],
    build(q) {
      const reportType = need(q, "reportType");
      const status = opt(q, "status", null);
      const filterBranchId = opt(q, "filterBranchId", null);
      const isOut = reportType === "TransferOut";
      const otherBranchAlias = isOut ? "bt" : "bf";
      return {
        text: `SELECT ${otherBranchAlias}.branchname AS "BranchName", sm."StockCode", sm."StockName",
                SUM(td."Qty") AS "TotalQty", SUM(td."Total") AS "TotalAmount"
         FROM "TransferHdr" th JOIN "TransferDtl" td ON th."TransferID" = td."TransferHdrID"
         JOIN "StockMaster" sm ON td."FK_StockCode"::int = sm."StockID"
         JOIN "Branch" ${otherBranchAlias} ON th."${isOut ? "ToBranchID" : "FromBranchID"}" = ${otherBranchAlias}.id
         WHERE th."${isOut ? "FromBranchID" : "ToBranchID"}" = $1
           AND th."TransferDate"::date BETWEEN $2::date AND $3::date
           AND ($4::text IS NULL OR th."TransferStatus" = $4)
           AND ($5::int IS NULL OR th."${isOut ? "ToBranchID" : "FromBranchID"}" = $5::int)
         GROUP BY ${otherBranchAlias}.branchname, sm."StockCode", sm."StockName"
         ORDER BY ${otherBranchAlias}.branchname, sm."StockName" LIMIT ${ROW_LIMIT}`,
        values: [need(q, "branchId"), need(q, "fromDate"), need(q, "toDate"), status, filterBranchId],
      };
    },
  },
  // Reports ported from MDY in Phase 4 (sales, customers, stock,
  // profitability, internal control).
  ...MORE_REPORTS,
  // Cash & bank (Phase 5) and accounting (Phase 7): SQL in report_<key>().
  ...FN_REPORTS,
};

// A report backed by a report_<key>() function returns one jsonb per row.
function queryFor(report, q) {
  const built = report.build(q);
  if (!report.fn) return built;
  const values = built.values;
  const args = values.map((_, i) => `$${i + 1}`).join(", ");
  return { text: `SELECT r FROM public.${report.fn}(${args}) r`, values, jsonRows: true };
}

// A report with a `perm` is shown only to superusers and users holding that
// formname; every other report is open to anyone who can reach Reports.
async function allowedFor(user) {
  const held = await heldPerms(user.userId);
  const superuser = isSuperuser(user, held);
  return (r) => !r.perm || superuser || held.has(r.perm);
}

async function list(req, res, next) {
  try {
    const allowed = await allowedFor(req.user);
    const data = Object.entries(REPORTS)
      .filter(([, r]) => allowed(r))
      .map(([key, r]) => ({ key, label: r.label, category: r.category, params: r.params, print: r.print }));
    res.json({ data });
  } catch (err) {
    next(err);
  }
}

async function run(req, res, next) {
  const report = REPORTS[req.params.key];
  if (!report) return res.status(404).json({ error: "Unknown report" });
  try {
    if (!(await allowedFor(req.user))(report)) {
      return res.status(403).json({ error: "You do not have permission to view this report." });
    }
    const { text, values, jsonRows } = queryFor(report, req.query);
    const result = await pool.query(text, values);
    const rows = jsonRows ? result.rows.map((x) => x.r) : result.rows;
    // Every report query ends in LIMIT ROW_LIMIT, so hitting exactly that
    // count means there may be more rows than shown - flag it rather than
    // silently presenting a partial result as complete.
    res.json({ data: rows, truncated: rows.length === ROW_LIMIT });
  } catch (err) {
    if (err.status === 400) return res.status(400).json({ error: err.message });
    next(err);
  }
}

module.exports = { list, run };
