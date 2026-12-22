const pool = require("../db/pool");
const { parsePagination } = require("../lib/pagination");
const { isSuperuser, heldPerms } = require("../middleware/requireScreen");
const { RestoreError } = require("../lib/softDelete");
const sale = require("./saleController");
const purchase = require("./purchaseController");
const ret = require("./returnController");
const saleReturn = require("./saleReturnController");
const transfer = require("./transferController");
const expense = require("./expenseController");
const stock = require("./stockController");
const promotion = require("./promotionController");

// The Deleted Records screen (ported from MDY): lists soft-deleted records of
// one type and restores them. Vouchers are read from their "<name>_all"
// tables (the plain names are views that hide deleted rows - migration 006);
// master data from the table itself. Restoring needs that type's delete
// permission. Vouchers restore through their controller, which re-applies
// the stock movement; master data is simply un-flagged.
//
// Each type gives its list query (alias r, plus the joined name as "name")
// and maps a row to the list's fixed columns: title, detail, date, amount.
const TYPES = {
  sale: {
    label: "Sale", table: "SaleHdr_all", id: "SaleID", perm: "DeleteSale", restore: sale.restore,
    select: `r."SaleID" AS id, r."SaleCode", r."SaleDate", r."TotalAmount", p."PatientName" AS name`,
    join: `LEFT JOIN "PatientMaster" p ON p."PatientID" = r."PatientID"`,
    map: (r) => ({ title: r.SaleCode, detail: r.name, date: r.SaleDate, amount: r.TotalAmount }),
  },
  purchase: {
    label: "Purchase", table: "PurchaseHdr_all", id: "PurchaseID", perm: "DeletePurchase", restore: purchase.restore,
    select: `r."PurchaseID" AS id, r."PurchaseCode", r."PurchaseDate", r."TotalAmount", s."SupplierName" AS name`,
    join: `LEFT JOIN "SupplierMaster" s ON s."SupplierID" = r."SupplierID"`,
    map: (r) => ({ title: r.PurchaseCode, detail: r.name, date: r.PurchaseDate, amount: r.TotalAmount }),
  },
  return: {
    label: "Return / Damage", table: "ReturnHdr_all", id: "ReturnID", perm: "DeleteReturn", restore: ret.restore,
    select: `r."ReturnID" AS id, r."ReturnCode", r."Date", r."Type", r."TotalAmount", s."SupplierName" AS name`,
    join: `LEFT JOIN "SupplierMaster" s ON s."SupplierID" = r."SupplierID"`,
    map: (r) => ({ title: r.ReturnCode, detail: [r.Type, r.name].filter(Boolean).join(" - "), date: r.Date, amount: r.TotalAmount }),
  },
  salereturn: {
    label: "Sale Return", table: "SaleReturnHDR_all", id: "SaleReturnHDRID", perm: "DeleteSaleReturn", restore: saleReturn.restore,
    select: `r."SaleReturnHDRID" AS id, r."SaleCode", r."ReturnDate", r."ReturnAmount", p."PatientName" AS name`,
    join: `LEFT JOIN "PatientMaster" p ON p."PatientID" = r."PatientID"`,
    map: (r) => ({ title: `Return of ${r.SaleCode}`, detail: r.name, date: r.ReturnDate, amount: r.ReturnAmount }),
  },
  transfer: {
    label: "Transfer", table: "TransferHdr_all", id: "TransferID", perm: "DeleteTransfer", restore: transfer.restore,
    select: `r."TransferID" AS id, r."TransferCode", r."TransferDate", r."TotalAmount", bf.branchname AS from_name, bt.branchname AS to_name`,
    join: `LEFT JOIN "Branch" bf ON bf.id = r."FromBranchID" LEFT JOIN "Branch" bt ON bt.id = r."ToBranchID"`,
    map: (r) => ({ title: r.TransferCode, detail: `${r.from_name || "?"} → ${r.to_name || "?"}`, date: r.TransferDate, amount: r.TotalAmount }),
  },
  expense: {
    label: "Expense", table: "Expense_all", id: "expenseid", perm: "DeleteExpense", restore: expense.restore,
    select: `r.expenseid AS id, r.expensedate, r.description, r.amount, t.expensetype AS name`,
    join: `LEFT JOIN "ExpenseType" t ON t.expensetypeid = r.expensetypeid`,
    map: (r) => ({ title: r.name || "Expense", detail: r.description, date: r.expensedate, amount: r.amount }),
  },
  stock: {
    label: "Stock", table: "StockMaster", id: "StockID", perm: "DeleteStock", restore: stock.restore,
    select: `r."StockID" AS id, r."StockCode", r."StockName"`,
    map: (r) => ({ title: r.StockName, detail: r.StockCode }),
  },
  supplier: {
    label: "Supplier", table: "SupplierMaster", id: "SupplierID", perm: "DeleteSupplier",
    select: `r."SupplierID" AS id, r."SupplierName", r."PhoneNo"`,
    map: (r) => ({ title: r.SupplierName, detail: r.PhoneNo }),
  },
  customer: {
    label: "Customer", table: "PatientMaster", id: "PatientID", perm: "DeleteCustomer",
    select: `r."PatientID" AS id, r."PatientName", r."PhoneNo", r."memberID"`,
    map: (r) => ({ title: r.PatientName, detail: [r.PhoneNo, r.memberID && `Member ${r.memberID}`].filter(Boolean).join(" · ") }),
  },
  category: {
    label: "Category", table: "CategoryMaster", id: "CategoryID", perm: "DeleteCategory",
    select: `r."CategoryID" AS id, r."CategoryName"`,
    map: (r) => ({ title: r.CategoryName }),
  },
  branch: {
    label: "Branch", table: "Branch", id: "id", perm: "DeleteBranch",
    select: `r.id AS id, r.branchno, r.branchname`,
    map: (r) => ({ title: r.branchname, detail: r.branchno }),
  },
  expensetype: {
    label: "Expense Type", table: "ExpenseType", id: "expensetypeid", perm: "DeleteExpenseType",
    select: `r.expensetypeid AS id, r.expensetype`,
    map: (r) => ({ title: r.expensetype }),
  },
  stockgroup: {
    label: "Stock Group", table: "StockGroup", id: "GroupID", perm: "DeleteCategory",
    select: `r."GroupID" AS id, r."GroupName"`,
    map: (r) => ({ title: r.GroupName }),
  },
  salesperson: {
    label: "Sales Person", table: "SalesPerson", id: "SalesPersonID", perm: "DeleteSalesPerson",
    select: `r."SalesPersonID" AS id, r."Name", r."PhoneNo"`,
    map: (r) => ({ title: r.Name, detail: r.PhoneNo }),
  },
  salestarget: {
    label: "Sales Target", table: "SalesTarget", id: "SalesTargetID", perm: "DeleteSalesTarget",
    select: `r."SalesTargetID" AS id, r."FromDate", r."ToDate", r."TargetAmount", b.branchname AS name`,
    join: `LEFT JOIN "Branch" b ON b.id = r."BranchID"`,
    map: (r) => ({ title: r.name || "Sales target", detail: `${r.FromDate} to ${r.ToDate}`, amount: r.TargetAmount }),
  },
  promotion: {
    label: "Promotion", table: "Promotion", id: "PromotionID", perm: "DeletePromotion", restore: promotion.restore,
    select: `r."PromotionID" AS id, r."Code", r."Name", r."FromDate", r."ToDate"`,
    map: (r) => ({ title: r.Code, detail: `${r.Name} (${r.FromDate} to ${r.ToDate})` }),
  },
  moneyaccount: {
    label: "Money Account", table: "MoneyAccount", id: "AccountID", perm: "DeleteMoneyAccount",
    select: `r."AccountID" AS id, r."Name", r."Kind", r."OpeningBalance"`,
    map: (r) => ({ title: r.Name, detail: r.Kind === "CASH" ? "Cash drawer" : "Bank / mobile pay", amount: r.OpeningBalance }),
  },
  cashtransfer: {
    label: "Cash Transfer", table: "MoneyTransfer", id: "MoneyTransferID", perm: "DeleteCashTransfer",
    select: `r."MoneyTransferID" AS id, r."TransferDate", r."Amount", f."Name" AS "FromName", t."Name" AS "ToName"`,
    join: `LEFT JOIN "MoneyAccount" f ON f."AccountID" = r."FromAccountID" LEFT JOIN "MoneyAccount" t ON t."AccountID" = r."ToAccountID"`,
    map: (r) => ({ title: `CT-${r.id}`, detail: `${r.TransferDate} ${r.FromName || ""} to ${r.ToName || ""}`, amount: r.Amount }),
  },
  user: {
    label: "User", table: "UserMaster", id: "UserID", perm: "DeleteUser",
    select: `r."UserID" AS id, r."UserName", r."RealName"`,
    map: (r) => ({ title: r.UserName, detail: r.RealName }),
  },
};

function typeList() {
  return Object.entries(TYPES).map(([key, t]) => ({ key, label: t.label, permission: t.perm }));
}

async function list(req, res, next) {
  try {
    if (!req.query.type) return res.json({ types: typeList() });
    const t = TYPES[req.query.type];
    if (!t) return res.status(400).json({ error: "Unknown record type" });

    const { page, pageSize, offset } = parsePagination(req.query);
    const countRes = await pool.query(`SELECT COUNT(*) FROM "${t.table}" r WHERE r."IsDeleted"`);
    const total = parseInt(countRes.rows[0].count, 10);
    const { rows } = await pool.query(
      `SELECT ${t.select}, r."DeletedBy", r."DeletedDate"
         FROM "${t.table}" r ${t.join || ""}
        WHERE r."IsDeleted"
        ORDER BY r."DeletedDate" DESC NULLS LAST, 1 DESC
        LIMIT $1 OFFSET $2`,
      [pageSize, offset]
    );

    res.json({
      types: typeList(),
      data: rows.map((r) => ({ id: r.id, ...t.map(r), deletedBy: r.DeletedBy, deletedDate: r.DeletedDate })),
      page,
      pageSize,
      total,
      totalPages: Math.ceil(total / pageSize) || 1,
    });
  } catch (err) {
    next(err);
  }
}

async function restore(req, res, next) {
  const t = TYPES[req.params.type];
  if (!t) return res.status(400).json({ error: "Unknown record type" });

  const client = await pool.connect();
  try {
    const held = await heldPerms(req.user.userId);
    if (!isSuperuser(req.user, held) && !held.has(t.perm)) {
      return res.status(403).json({ error: "You do not have permission to perform this action." });
    }

    await client.query("BEGIN");
    if (t.restore) {
      await t.restore(client, req.params.id);
    } else {
      const { rowCount } = await client.query(
        `UPDATE "${t.table}" SET "IsDeleted" = false, "DeletedBy" = NULL, "DeletedDate" = NULL
          WHERE "${t.id}" = $1 AND "IsDeleted"`,
        [req.params.id]
      );
      if (rowCount === 0) throw new RestoreError("Deleted record not found", 404);
    }
    await client.query("COMMIT");
    res.json({ ok: true });
  } catch (err) {
    await client.query("ROLLBACK");
    if (err instanceof RestoreError) return res.status(err.status).json({ error: err.message });
    next(err);
  } finally {
    client.release();
  }
}

module.exports = { list, restore, TYPES };
