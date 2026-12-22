const pool = require("../db/pool");
const { localNow, SQL_NOW } = require("../lib/localTime");
const { sessionUser, RestoreError } = require("../lib/softDelete");
const { parsePagination } = require("../lib/pagination");
const { accountError } = require("../lib/moneyAccount");

// Blank account = the branch's cash drawer (migration 012).
const accountOf = (body) => (body.AccountID === undefined || body.AccountID === "" ? null : body.AccountID);

async function list(req, res, next) {
  try {
    const { page, pageSize, offset } = parsePagination(req.query);
    const q = (req.query.q || "").trim();
    const { branchId, fromDate, toDate } = req.query;

    const where = [`e.status <> 'delete'`];
    const params = [];

    if (q) {
      params.push(`%${q}%`);
      where.push(`(et.expensetype ILIKE $${params.length} OR e.description ILIKE $${params.length})`);
    }
    if (branchId) {
      params.push(branchId);
      where.push(`e.branchid = $${params.length}`);
    }
    if (fromDate) {
      params.push(fromDate);
      where.push(`e.expensedate::date >= $${params.length}`);
    }
    if (toDate) {
      params.push(toDate);
      where.push(`e.expensedate::date <= $${params.length}`);
    }

    const whereSql = where.join(" AND ");
    const countResult = await pool.query(
      `SELECT COUNT(*) FROM "Expense" e JOIN "ExpenseType" et ON e.expensetypeid = et.expensetypeid WHERE ${whereSql}`,
      params
    );
    const total = parseInt(countResult.rows[0].count, 10);

    const dataParams = [...params, pageSize, offset];
    const { rows } = await pool.query(
      `SELECT e.expenseid, e.expensetypeid, e.expensedate, e.description, e.amount, e.branchid,
              et.expensetype, b.branchname, e.createuser, e."AccountID", ma."Name" AS "AccountName"
       FROM "Expense" e
       JOIN "ExpenseType" et ON e.expensetypeid = et.expensetypeid
       LEFT JOIN "Branch" b ON e.branchid = b.id
       LEFT JOIN "MoneyAccount" ma ON ma."AccountID" = e."AccountID"
       WHERE ${whereSql}
       ORDER BY e.expensedate DESC, e.expenseid DESC
       LIMIT $${dataParams.length - 1} OFFSET $${dataParams.length}`,
      dataParams
    );

    res.json({ data: rows, page, pageSize, total, totalPages: Math.ceil(total / pageSize) || 1 });
  } catch (err) {
    next(err);
  }
}

function validate(body) {
  const errors = [];
  if (!body.expensetypeid) errors.push("Expense Type is required");
  if (!body.branchid) errors.push("Branch is required");
  if (!body.expensedate) errors.push("Date is required");
  if (!body.description || !body.description.trim()) errors.push("Description is required");
  if (body.amount === undefined || body.amount === "" || Number(body.amount) <= 0) errors.push("Amount is required");
  return errors;
}

async function create(req, res, next) {
  try {
    const body = req.body;
    const errors = validate(body);
    const badAccount = await accountError(pool, accountOf(body));
    if (badAccount) errors.push(badAccount);
    if (errors.length) return res.status(400).json({ errors });

    const now = localNow();
    const { rows } = await pool.query(
      `INSERT INTO "Expense"
        (expensetypeid, expensedate, description, amount, status, createuser, createdate, updateuser, updatedate, branchid, "LastModifiedDate", "AccountID")
       VALUES ($1,$2,$3,$4,'active',$5,$6,$5,$6,$7,$6,$8)
       RETURNING expenseid`,
      [body.expensetypeid, body.expensedate, body.description.trim(), body.amount, sessionUser(req), now, body.branchid, accountOf(body)]
    );
    res.status(201).json({ expenseid: rows[0].expenseid });
  } catch (err) {
    next(err);
  }
}

async function update(req, res, next) {
  try {
    const id = req.params.id;
    const body = req.body;
    const errors = validate(body);
    const badAccount = await accountError(pool, accountOf(body));
    if (badAccount) errors.push(badAccount);
    if (errors.length) return res.status(400).json({ errors });

    const now = localNow();
    const { rowCount } = await pool.query(
      `UPDATE "Expense" SET
        expensetypeid = $1, expensedate = $2, description = $3, amount = $4,
        updateuser = $5, updatedate = $6, branchid = $7, "LastModifiedDate" = $6, "AccountID" = $9
       WHERE expenseid = $8 AND status <> 'delete'`,
      [body.expensetypeid, body.expensedate, body.description.trim(), body.amount, sessionUser(req), now, body.branchid, id, accountOf(body)]
    );
    if (rowCount === 0) return res.status(404).json({ error: "Not found" });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
}

// Soft delete, restorable from Deleted Records. status is kept in step with
// the flag for anything that still checks status <> 'delete'.
async function remove(req, res, next) {
  try {
    const { rowCount } = await pool.query(
      `UPDATE "Expense_all" SET status = 'delete', "IsDeleted" = true, "DeletedBy" = $2, "DeletedDate" = ${SQL_NOW},
              "DeletedRef" = 'expense:' || expenseid
        WHERE expenseid = $1 AND NOT "IsDeleted"`,
      [req.params.id, sessionUser(req)]
    );
    if (rowCount === 0) return res.status(404).json({ error: "Not found" });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
}

// Restores a deleted expense inside the caller's transaction.
async function restore(client, id) {
  const { rowCount } = await client.query(
    `UPDATE "Expense_all" SET status = 'active', "IsDeleted" = false, "DeletedBy" = NULL, "DeletedDate" = NULL, "DeletedRef" = NULL
      WHERE expenseid = $1 AND "IsDeleted"`,
    [id]
  );
  if (rowCount === 0) throw new RestoreError("Deleted expense not found", 404);
}

module.exports = { list, create, update, remove, restore };
