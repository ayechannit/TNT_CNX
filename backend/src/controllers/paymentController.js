const pool = require("../db/pool");
const { parsePagination } = require("../lib/pagination");
const { MONEY_KINDS } = require("../lib/moneyAccount");

// Payments (Phase 5): a read-only list. Payment rows are always written by
// a Sale / Purchase / Return / Transfer action, never created or edited
// here. Superusers only (no assignable screen permission), as in MDY.
async function list(req, res, next) {
  try {
    const { page, pageSize, offset } = parsePagination(req.query);
    const q = (req.query.q || "").trim();
    const { tablename, branchid, fromDate, toDate } = req.query;
    const where = [];
    const params = [];
    const add = (sql, v) => {
      params.push(v);
      where.push(sql.replace("?", `$${params.length}`));
    };

    if (q) add(`p.code ILIKE ?`, `%${q}%`);
    if (tablename) add(`p.tablename = ?`, tablename);
    if (branchid) add(`p.branchid = ?::int`, branchid);
    if (fromDate) add(`p.paymentdate::date >= ?::date`, fromDate);
    if (toDate) add(`p.paymentdate::date <= ?::date`, toDate);
    const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";

    const count = await pool.query(`SELECT COUNT(*) FROM "Payment" p ${whereSql}`, params);
    const total = parseInt(count.rows[0].count, 10);
    const n = params.length;
    // A money row with no account is the branch's cash drawer.
    const { rows } = await pool.query(
      `SELECT p.paymentid, p.code, p.paymentdate, p.paidamount, p.tablename, p.createuser, p.branchid,
              b.branchname, p."AccountID", COALESCE(a."Name", bc."Name") AS "AccountName"
         FROM "Payment" p
         LEFT JOIN "Branch" b ON b.id = p.branchid
         LEFT JOIN "MoneyAccount" a ON a."AccountID" = p."AccountID"
         LEFT JOIN LATERAL (SELECT c."Name" FROM "MoneyAccount" c
                             WHERE p."AccountID" IS NULL AND p.tablename = ANY($${n + 1}::text[])
                               AND c."Kind" = 'CASH' AND c."BranchID" = p.branchid AND NOT c."IsDeleted"
                             ORDER BY c."AccountID" LIMIT 1) bc ON true
         ${whereSql}
        ORDER BY p.paymentdate DESC, p.paymentid DESC
        LIMIT $${n + 2} OFFSET $${n + 3}`,
      [...params, MONEY_KINDS, pageSize, offset]
    );
    res.json({ data: rows, page, pageSize, total, totalPages: Math.ceil(total / pageSize) || 1 });
  } catch (err) {
    next(err);
  }
}

module.exports = { list };
