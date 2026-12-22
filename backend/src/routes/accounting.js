const express = require("express");
const pool = require("../db/pool");
const { createCrudRouter } = require("../lib/genericCrud");
const { sessionUser } = require("../lib/softDelete");
const { localNow } = require("../lib/localTime");

// Phase 7, the accounting module (migration 013, ported from TNT_MDY). The
// ledger itself is a database view over the vouchers; these are the
// screens around it:
//   /gl-accounts          Chart of Accounts       (FrmChartOfAccounts)
//   /journals             Journals                (FrmJournal)
//   /fixed-assets         Fixed Assets            (FrmFixedAsset)
//   /budgets              Budgets                 (FrmBudget)
//   /accounting-settings  Accounting Settings     (FrmAccountingSettings)
//   /opening-balances     Opening Balances        (FrmOpeningBalance)
//   /bank-recon           Bank Reconciliation     (FrmBankReconciliation)

const TYPES = ["ASSET", "LIABILITY", "EQUITY", "INCOME", "COST_OF_SALES", "EXPENSE"];
const CASH_FLOW = ["", "OPERATING", "INVESTING", "FINANCING"];
// A real calendar day as YYYY-MM-DD (2026-02-30 is not).
const isDate = (v) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v || ""));
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
};
const num = (v) => (v === undefined || v === null || v === "" ? NaN : Number(v));

// Calls one of 013's functions; each returns a single jsonb value.
async function fn(name, args, casts) {
  const list = args.map((_, i) => `$${i + 1}${casts[i] ? "::" + casts[i] : ""}`).join(", ");
  const { rows } = await pool.query(`SELECT public.${name}(${list}) AS r`, args);
  return rows[0].r;
}

// The functions answer {error, status} for a refusal the user should see.
function sendResult(res, data, okStatus = 200) {
  if (data && data.error) return res.status(data.status || 400).json({ error: data.error });
  return res.status(okStatus).json(data);
}

async function lockDate() {
  const { rows } = await pool.query(`SELECT "LockDate" FROM "AccountingSetting" WHERE id = 1`);
  return rows.length ? rows[0].LockDate : null;
}

// ------------------------------------------------------ chart of accounts --
const glCrud = createCrudRouter({
  table: '"GLAccount"',
  idColumn: "AccountID",
  columns: ["Code", "Name", "Type", "CashFlow", "IsActive", "Note"],
  searchColumns: ["Code", "Name"],
  filterColumns: ["Type"],
  defaultSort: "Code",
  auditColumns: { createUser: "CreateUser", createDate: "CreateDate", updateUser: "UpdateUser", updateDate: "UpdateDate" },
  softDelete: true,
});

async function checkGlAccount(req, res, next) {
  const b = req.body || {};
  const errors = [];
  b.Code = String(b.Code || "").trim();
  b.Name = String(b.Name || "").trim();
  if (!b.Code) errors.push("Code is required");
  if (b.Code.length > 20) errors.push("Code can be at most 20 characters");
  if (!b.Name) errors.push("Name is required");
  if (!TYPES.includes(b.Type)) errors.push("Choose the account type");
  if (!CASH_FLOW.includes(b.CashFlow || "")) errors.push("Cash flow must be Operating, Investing or Financing");
  b.CashFlow = b.CashFlow || null;
  b.IsActive = b.IsActive === undefined || b.IsActive === "" ? true : b.IsActive === true || b.IsActive === "true";
  if (errors.length) return res.status(400).json({ errors });
  try {
    const { rows: same } = await pool.query(`SELECT "AccountID" FROM "GLAccount" WHERE "Code" = $1 AND NOT "IsDeleted"`, [b.Code]);
    if (same.some((a) => String(a.AccountID) !== String(req.params.id || ""))) {
      return res.status(400).json({ errors: [`Code ${b.Code} is already used`] });
    }
    if (req.params.id) {
      const { rows } = await pool.query(`SELECT "SystemKey", "Type" FROM "GLAccount" WHERE "AccountID" = $1`, [req.params.id]);
      const cur = rows[0];
      if (cur && cur.SystemKey && cur.Type !== b.Type) {
        return res.status(400).json({ errors: ["This account is used by automatic posting: its type cannot change"] });
      }
      if (cur && cur.SystemKey && !b.IsActive) {
        return res.status(400).json({ errors: ["This account is used by automatic posting: it cannot be made inactive"] });
      }
    }
    next();
  } catch (err) {
    next(err);
  }
}

// An account still in use cannot be deleted: make it inactive instead.
async function checkGlDelete(req, res, next) {
  try {
    const id = req.params.id;
    const { rows } = await pool.query(`SELECT "SystemKey" FROM "GLAccount" WHERE "AccountID" = $1`, [id]);
    if (rows[0] && rows[0].SystemKey) return res.status(400).json({ error: "This account is used by automatic posting and cannot be deleted." });
    const checks = [
      ['"MoneyAccount"', '"GLAccountID"', "a money account"],
      ['"ExpenseType"', '"GLAccountID"', "an expense type"],
      ['"JournalLine"', '"AccountID"', "a journal"],
      ['"Budget"', '"AccountID"', "a budget"],
    ];
    for (const [table, col, what] of checks) {
      const { rows: used } = await pool.query(`SELECT 1 FROM ${table} WHERE ${col} = $1 LIMIT 1`, [id]);
      if (used.length) return res.status(400).json({ error: `This account is used by ${what}. Make it inactive instead.` });
    }
    next();
  } catch (err) {
    next(err);
  }
}

const glRouter = express.Router();
glRouter.post("/", checkGlAccount);
glRouter.put("/:id", checkGlAccount);
glRouter.delete("/:id", checkGlDelete);
glRouter.use(glCrud);

// Account names for pickers (journal lines, budgets, fixed assets, reports).
async function glOptions(req, res, next) {
  try {
    const { rows } = await pool.query(
      `SELECT "AccountID","Code","Name","Type","IsActive","SystemKey" FROM "GLAccount" WHERE NOT "IsDeleted" ORDER BY "Code"`
    );
    res.json(rows);
  } catch (err) {
    next(err);
  }
}

// ---------------------------------------------------------------- journals --
const journalRouter = express.Router();

journalRouter.get("/", async (req, res, next) => {
  try {
    const where = [];
    const params = [];
    if (isDate(req.query.fromDate)) { params.push(req.query.fromDate); where.push(`j."JournalDate" >= $${params.length}::date`); }
    if (isDate(req.query.toDate)) { params.push(req.query.toDate); where.push(`j."JournalDate" <= $${params.length}::date`); }
    const { rows } = await pool.query(
      `SELECT j.*, COALESCE((SELECT json_agg(l ORDER BY l."LineID") FROM "JournalLine" l WHERE l."JournalID" = j."JournalID"), '[]') AS lines
         FROM "Journal" j ${where.length ? "WHERE " + where.join(" AND ") : ""}
        ORDER BY j."JournalDate" DESC, j."JournalID" DESC
        LIMIT 500`,
      params
    );
    res.json({ data: rows });
  } catch (err) {
    next(err);
  }
});

journalRouter.post("/", async (req, res, next) => {
  try {
    const b = req.body || {};
    const lines = Array.isArray(b.lines) ? b.lines.filter((l) => l && l.accountId) : [];
    const data = await fn("post_journal", [JSON.stringify({ date: b.date, memo: b.memo, user: sessionUser(req), lines })], ["jsonb"]);
    sendResult(res, data, 201);
  } catch (err) {
    next(err);
  }
});

journalRouter.post("/:id/reverse", async (req, res, next) => {
  try {
    const date = (req.body && req.body.date) || null;
    if (!isDate(date)) return res.status(400).json({ error: "Choose the reversal date." });
    if (!Number.isInteger(Number(req.params.id))) return res.status(404).json({ error: "Journal not found" });
    const data = await fn("reverse_journal", [Number(req.params.id), date, sessionUser(req)], ["int", "date", "text"]);
    sendResult(res, data, 201);
  } catch (err) {
    next(err);
  }
});

// ------------------------------------------------------------ fixed assets --
const faCrud = createCrudRouter({
  table: '"FixedAsset"',
  idColumn: "AssetID",
  columns: ["Name", "BranchID", "AssetAccountID", "PurchaseDate", "Cost", "Salvage", "LifeMonths", "PaidFromAccountID",
    "DisposalDate", "DisposalProceeds", "DisposalAccountID", "Note"],
  searchColumns: ["Name"],
  filterColumns: ["BranchID"],
  defaultSort: "PurchaseDate",
  auditColumns: { createUser: "CreateUser", createDate: "CreateDate", updateUser: "UpdateUser", updateDate: "UpdateDate" },
  softDelete: true,
});

async function checkAsset(req, res, next) {
  const b = req.body || {};
  const errors = [];
  for (const k of ["BranchID", "AssetAccountID", "PaidFromAccountID", "DisposalAccountID", "DisposalDate", "Note"]) if (b[k] === "") b[k] = null;
  if (b.Salvage === "" || b.Salvage === undefined || b.Salvage === null) b.Salvage = 0;
  if (b.DisposalProceeds === "" || b.DisposalProceeds === undefined || b.DisposalProceeds === null) b.DisposalProceeds = 0;
  if (!String(b.Name || "").trim()) errors.push("Name is required");
  if (!isDate(b.PurchaseDate)) errors.push("Purchase date is required");
  if (!(num(b.Cost) > 0)) errors.push("Cost must be more than 0");
  if (!(num(b.Salvage) >= 0)) errors.push("Value at the end must be 0 or more");
  else if (num(b.Salvage) > num(b.Cost)) errors.push("Value at the end cannot be more than the cost");
  if (!(Number.isInteger(num(b.LifeMonths)) && num(b.LifeMonths) > 0)) errors.push("Useful life must be a whole number of months");
  if (b.DisposalDate) {
    if (!isDate(b.DisposalDate)) errors.push("Disposal date is not a real day");
    else if (isDate(b.PurchaseDate) && b.DisposalDate < b.PurchaseDate) errors.push("Disposal date cannot be before the purchase date");
    if (!(num(b.DisposalProceeds) >= 0)) errors.push("Sold for must be 0 or more");
  } else {
    b.DisposalProceeds = 0;
    b.DisposalAccountID = null;
  }
  if (errors.length) return res.status(400).json({ errors });
  try {
    const lock = await lockDate();
    if (lock) {
      const dates = [b.PurchaseDate, b.DisposalDate].filter(Boolean);
      if (dates.some((d) => d <= lock)) return res.status(400).json({ errors: [`The books are locked up to ${lock}. Use a later date.`] });
    }
    next();
  } catch (err) {
    next(err);
  }
}

const faRouter = express.Router();
faRouter.post("/", checkAsset);
faRouter.put("/:id", checkAsset);
faRouter.use(faCrud);

// ----------------------------------------------------------------- budgets --
const budgetRouter = express.Router();

budgetRouter.get("/", async (req, res, next) => {
  try {
    const year = Number(req.query.year);
    if (!Number.isInteger(year)) return res.status(400).json({ error: "Choose a year." });
    const branch = req.query.branchId ? Number(req.query.branchId) : null;
    const { rows } = await pool.query(
      `SELECT "AccountID","Month","Amount" FROM "Budget" WHERE "Year" = $1 AND "BranchID" IS NOT DISTINCT FROM $2::int`,
      [year, branch]
    );
    const byAccount = {};
    for (const r of rows) {
      byAccount[r.AccountID] = byAccount[r.AccountID] || Array(12).fill(0);
      byAccount[r.AccountID][r.Month - 1] = Number(r.Amount);
    }
    res.json({ data: Object.entries(byAccount).map(([accountId, months]) => ({ accountId: Number(accountId), months })) });
  } catch (err) {
    next(err);
  }
});

budgetRouter.put("/", async (req, res, next) => {
  try {
    const b = req.body || {};
    const year = Number(b.year);
    if (!Number.isInteger(year)) return res.status(400).json({ error: "Choose a year." });
    const rows = Array.isArray(b.rows) ? b.rows : [];
    for (const r of rows) {
      if (!r.accountId || !Array.isArray(r.months) || r.months.length !== 12 || r.months.some((m) => !Number.isFinite(Number(m || 0)))) {
        return res.status(400).json({ error: "Each budget line needs an account and 12 monthly amounts." });
      }
    }
    const data = await fn("save_budget", [
      year,
      b.branchId ? Number(b.branchId) : null,
      JSON.stringify(rows.map((r) => ({ accountId: Number(r.accountId), months: r.months.map((m) => Number(m || 0)) }))),
    ], ["int", "int", "jsonb"]);
    sendResult(res, data);
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------- settings --
const settingsRouter = express.Router();

settingsRouter.get("/", async (req, res, next) => {
  try {
    const { rows } = await pool.query(`SELECT * FROM "AccountingSetting" WHERE id = 1`);
    res.json(rows[0] || { FiscalYearStartMonth: 4, IncomeTaxRate: 22, LockDate: null, LockAllVouchers: true });
  } catch (err) {
    next(err);
  }
});

settingsRouter.put("/", async (req, res, next) => {
  try {
    const b = req.body || {};
    const errors = [];
    const month = Number(b.FiscalYearStartMonth);
    const rate = Number(b.IncomeTaxRate);
    if (!(Number.isInteger(month) && month >= 1 && month <= 12)) errors.push("Choose the month the fiscal year starts");
    if (!(Number.isFinite(rate) && rate >= 0 && rate <= 100)) errors.push("Income tax rate must be between 0 and 100");
    const lock = b.LockDate || null;
    if (lock && !isDate(lock)) errors.push("Lock date is not a real day");
    if (errors.length) return res.status(400).json({ errors });
    const { rows } = await pool.query(
      `UPDATE "AccountingSetting" SET "FiscalYearStartMonth" = $1, "IncomeTaxRate" = $2, "LockDate" = $3::date,
              "LockAllVouchers" = $4, "UpdateUser" = $5, "UpdateDate" = $6
        WHERE id = 1 RETURNING *`,
      [month, rate, lock, b.LockAllVouchers !== false, sessionUser(req), localNow()]
    );
    res.json(rows[0]);
  } catch (err) {
    next(err);
  }
});

// ------------------------------------------------------ opening balances --
const openingRouter = express.Router();

// The current opening entry: {booksStartDate, lines: [{accountId, branchId, debit, credit, memo}]}
openingRouter.get("/", async (req, res, next) => {
  try {
    const { rows: set } = await pool.query(`SELECT "BooksStartDate", "LockDate" FROM "AccountingSetting" WHERE id = 1`);
    const { rows: jv } = await pool.query(
      `SELECT j."JournalID", j."JournalNo",
              COALESCE((SELECT json_agg(l ORDER BY l."LineID") FROM "JournalLine" l WHERE l."JournalID" = j."JournalID"), '[]') AS lines
         FROM "Journal" j WHERE j."Kind" = 'OPENING' LIMIT 1`
    );
    const s = set[0];
    const j = jv[0];
    res.json({
      booksStartDate: s ? s.BooksStartDate : null,
      lockDate: s ? s.LockDate : null,
      journalNo: j ? j.JournalNo : null,
      lines: j ? j.lines.map((l) => ({ accountId: l.AccountID, branchId: l.BranchID, debit: Number(l.Debit), credit: Number(l.Credit), memo: l.Memo })) : [],
    });
  } catch (err) {
    next(err);
  }
});

// The system's balances the day before a start date, to start from.
openingRouter.get("/suggest", async (req, res, next) => {
  try {
    if (!isDate(req.query.date)) return res.status(400).json({ error: "Choose the day the books start" });
    res.json({ data: await fn("opening_balance_suggestions", [req.query.date], ["date"]) });
  } catch (err) {
    next(err);
  }
});

openingRouter.put("/", async (req, res, next) => {
  try {
    const b = req.body || {};
    if (!isDate(b.date)) return res.status(400).json({ error: "Choose the day the books start" });
    const lines = (Array.isArray(b.lines) ? b.lines : [])
      .filter((l) => l && l.accountId)
      .map((l) => ({ accountId: Number(l.accountId), branchId: l.branchId || null, debit: Number(l.debit) || 0, credit: Number(l.credit) || 0 }));
    const data = await fn("save_opening_balances", [JSON.stringify({ date: b.date, user: sessionUser(req), lines })], ["jsonb"]);
    sendResult(res, data);
  } catch (err) {
    next(err);
  }
});

openingRouter.delete("/", async (req, res, next) => {
  try {
    sendResult(res, await fn("clear_opening_balances", [sessionUser(req)], ["text"]));
  } catch (err) {
    next(err);
  }
});

// --------------------------------------------------- bank reconciliation --
const bankReconRouter = express.Router();
const accountId = (v) => (Number.isInteger(Number(v)) && Number(v) > 0 ? Number(v) : null);

bankReconRouter.get("/", async (req, res, next) => {
  try {
    const id = accountId(req.query.accountId);
    if (!id) return res.status(400).json({ error: "Choose a bank or cash account" });
    if (!isDate(req.query.to)) return res.status(400).json({ error: "Choose the statement date" });
    res.json(await fn("bank_recon_lines", [id, req.query.to], ["int", "date"]));
  } catch (err) {
    next(err);
  }
});

bankReconRouter.get("/history", async (req, res, next) => {
  try {
    const id = accountId(req.query.accountId);
    if (!id) return res.status(400).json({ error: "Choose a bank or cash account" });
    const { rows } = await pool.query(
      `SELECT * FROM "BankRecon" WHERE "AccountID" = $1 ORDER BY "StatementDate" DESC LIMIT 100`, [id]
    );
    res.json({ data: rows });
  } catch (err) {
    next(err);
  }
});

bankReconRouter.post("/clear", async (req, res, next) => {
  try {
    const b = req.body || {};
    const id = accountId(b.accountId);
    const keys = Array.isArray(b.keys) ? b.keys.map(String).filter(Boolean) : [];
    if (!id || keys.length === 0) return res.status(400).json({ error: "Choose an account and at least one line" });
    sendResult(res, await fn("set_bank_cleared", [id, keys, b.cleared !== false, sessionUser(req)], ["int", "text[]", "boolean", "text"]));
  } catch (err) {
    next(err);
  }
});

bankReconRouter.post("/finish", async (req, res, next) => {
  try {
    const b = req.body || {};
    const id = accountId(b.accountId);
    if (!id) return res.status(400).json({ error: "Choose a bank or cash account" });
    if (!isDate(b.statementDate)) return res.status(400).json({ error: "Choose the statement date" });
    if (!Number.isFinite(num(b.statementBalance))) return res.status(400).json({ error: "Enter the statement's closing balance" });
    const data = await fn("finish_bank_recon", [JSON.stringify({
      accountId: id, statementDate: b.statementDate, statementBalance: num(b.statementBalance), user: sessionUser(req),
    })], ["jsonb"]);
    sendResult(res, data, 201);
  } catch (err) {
    next(err);
  }
});

bankReconRouter.post("/undo", async (req, res, next) => {
  try {
    const id = accountId((req.body || {}).accountId);
    if (!id) return res.status(400).json({ error: "Choose a bank or cash account" });
    sendResult(res, await fn("undo_bank_recon", [id], ["int"]));
  } catch (err) {
    next(err);
  }
});

module.exports = { glRouter, glOptions, journalRouter, faRouter, budgetRouter, settingsRouter, openingRouter, bankReconRouter };
