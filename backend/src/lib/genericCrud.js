const express = require("express");
const pool = require("../db/pool");
const { localNow, SQL_NOW } = require("./localTime");
const { parsePagination } = require("./pagination");
const { sessionUser } = require("./softDelete");
const requirePermission = require("../middleware/requirePermission");

/**
 * Builds a CRUD router for a simple master-data table.
 *
 * config:
 *   table: quoted table name, e.g. '"CategoryMaster"'
 *   idColumn: primary key column name, e.g. "CategoryID"
 *   columns: array of writable column names (excludes idColumn/audit columns)
 *   searchColumns: columns matched with ILIKE when ?q= is passed
 *   filterColumns: columns matched with exact equality when passed as query params
 *   defaultSort: ORDER BY clause (column name)
 *   auditColumns: { createUser, createDate, updateUser, updateDate } - exact column names to stamp,
 *     if this table has them (naming is inconsistent across this legacy schema - omit if the
 *     table has no audit columns at all).
 *   listFilter: optional (query) => SQL condition string (or null) added to the list's WHERE,
 *     for fixed filters driven by a query flag. Must not interpolate user input.
 *   softDelete: true - the table has IsDeleted/DeletedBy/DeletedDate (migration 006): the list
 *     hides deleted rows and DELETE flags the row instead of removing it (restore lives in the
 *     Deleted Records API).
 *   deletePermission / createPermission: UserRole formname required for DELETE / POST.
 *   nullIfBlank: columns where an empty string is saved as NULL (optional number/date
 *     columns, e.g. a sales person's BranchID where blank means every branch).
 *   blankAs: { column: value } saved when that column is sent empty or left out
 *     (e.g. a stock group's SortOrder -> 0).
 *   validate: optional (body) => error message (or null), checked before POST/PUT;
 *     a message is answered 400.
 */
function createCrudRouter(config) {
  const { table, idColumn, columns, searchColumns = [], filterColumns = [], defaultSort, auditColumns, listFilter,
    softDelete = false, deletePermission, createPermission, nullIfBlank = [], blankAs = {}, validate } = config;
  const router = express.Router();
  const pass = (req, res, next) => next();
  const canCreate = createPermission ? requirePermission(createPermission) : pass;
  const canDelete = deletePermission ? requirePermission(deletePermission) : pass;
  const valueOf = (body, c) => {
    const v = body[c];
    if ((v === undefined || v === null || v === "") && c in blankAs) return blankAs[c];
    if (v === undefined) return null;
    return nullIfBlank.includes(c) && v === "" ? null : v;
  };
  const checkBody = (req, res, next) => {
    const message = validate ? validate(req.body || {}) : null;
    return message ? res.status(400).json({ error: message }) : next();
  };

  router.get("/", async (req, res, next) => {
    try {
      const { page, pageSize, offset } = parsePagination(req.query);
      const q = (req.query.q || "").trim();
      const where = [];
      const params = [];

      if (q && searchColumns.length) {
        params.push(`%${q}%`);
        where.push("(" + searchColumns.map((c) => `"${c}" ILIKE $${params.length}`).join(" OR ") + ")");
      }
      for (const col of filterColumns) {
        if (req.query[col] !== undefined && req.query[col] !== "") {
          params.push(req.query[col]);
          where.push(`"${col}" = $${params.length}`);
        }
      }

      if (softDelete) where.push(`NOT "IsDeleted"`);
      const extra = listFilter ? listFilter(req.query) : null;
      if (extra) where.push(`(${extra})`);

      const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
      const countResult = await pool.query(`SELECT COUNT(*) FROM ${table} ${whereSql}`, params);
      const total = parseInt(countResult.rows[0].count, 10);

      const dataParams = [...params, pageSize, offset];
      const { rows } = await pool.query(
        `SELECT * FROM ${table} ${whereSql} ORDER BY "${defaultSort}" LIMIT $${dataParams.length - 1} OFFSET $${dataParams.length}`,
        dataParams
      );

      res.json({ data: rows, page, pageSize, total, totalPages: Math.ceil(total / pageSize) || 1 });
    } catch (err) {
      next(err);
    }
  });

  router.get("/:id", async (req, res, next) => {
    try {
      const { rows } = await pool.query(`SELECT * FROM ${table} WHERE "${idColumn}" = $1`, [req.params.id]);
      if (rows.length === 0) return res.status(404).json({ error: "Not found" });
      res.json(rows[0]);
    } catch (err) {
      next(err);
    }
  });

  router.post("/", canCreate, checkBody, async (req, res, next) => {
    try {
      const body = req.body;
      const cols = [...columns];
      const values = columns.map((c) => valueOf(body, c));
      if (auditColumns) {
        const now = localNow();
        cols.push(auditColumns.createUser, auditColumns.createDate, auditColumns.updateUser, auditColumns.updateDate);
        values.push(sessionUser(req), now, sessionUser(req), now);
      }
      const placeholders = cols.map((_, i) => `$${i + 1}`).join(", ");
      const colList = cols.map((c) => `"${c}"`).join(", ");
      const { rows } = await pool.query(
        `INSERT INTO ${table} (${colList}) VALUES (${placeholders}) RETURNING "${idColumn}"`,
        values
      );
      res.status(201).json({ [idColumn]: rows[0][idColumn] });
    } catch (err) {
      next(err);
    }
  });

  router.put("/:id", checkBody, async (req, res, next) => {
    try {
      const body = req.body;
      const cols = [...columns];
      const values = columns.map((c) => valueOf(body, c));
      if (auditColumns) {
        cols.push(auditColumns.updateUser, auditColumns.updateDate);
        values.push(sessionUser(req), localNow());
      }
      const setClause = cols.map((c, i) => `"${c}" = $${i + 1}`).join(", ");
      values.push(req.params.id);
      const { rowCount } = await pool.query(
        `UPDATE ${table} SET ${setClause} WHERE "${idColumn}" = $${values.length}`,
        values
      );
      if (rowCount === 0) return res.status(404).json({ error: "Not found" });
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  router.delete("/:id", canDelete, async (req, res, next) => {
    try {
      const { rowCount } = softDelete
        ? await pool.query(
            `UPDATE ${table} SET "IsDeleted" = true, "DeletedBy" = $2, "DeletedDate" = ${SQL_NOW}
              WHERE "${idColumn}" = $1 AND NOT "IsDeleted"`,
            [req.params.id, sessionUser(req)])
        : await pool.query(`DELETE FROM ${table} WHERE "${idColumn}" = $1`, [req.params.id]);
      if (rowCount === 0) return res.status(404).json({ error: "Not found" });
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  return router;
}

module.exports = { createCrudRouter };
