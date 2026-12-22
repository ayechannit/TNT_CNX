const pool = require("../db/pool");
const { SQL_NOW, localToday } = require("../lib/localTime");
const { sessionUser, RestoreError } = require("../lib/softDelete");
const { PromotionError, checkPromotion, promotionItems } = require("../lib/promotion");

// Promotions screen (migration 010; MDY's save_promotion / check_promotion,
// done in JS). List and delete are the generic soft-delete CRUD
// (routes/promotion.js).

function sendError(res, err, next) {
  if (err instanceof PromotionError) return res.status(err.status).json({ error: err.message });
  return next(err);
}

// GET /api/promotions/check?code=&branchId=&date= - the Sale screen's Apply.
async function check(req, res, next) {
  try {
    const branchId = Number(req.query.branchId);
    if (!branchId) throw new PromotionError("Choose the branch first.");
    res.json(await checkPromotion(pool, req.query.code, branchId, req.query.date || localToday()));
  } catch (err) {
    sendError(res, err, next);
  }
}

// GET /:id - the promotion with its branch ids and items (with stock names).
async function getById(req, res, next) {
  try {
    const { rows } = await pool.query(
      `SELECT * FROM "Promotion" WHERE "PromotionID" = $1 AND NOT "IsDeleted"`, [req.params.id]);
    if (rows.length === 0) return res.status(404).json({ error: "Not found" });
    const branches = await pool.query(`SELECT "BranchID" FROM "PromotionBranch" WHERE "PromotionID" = $1`, [req.params.id]);
    const items = await pool.query(
      `SELECT i."StockID", i."DiscountType", i."DiscountValue", s."StockCode", s."StockName", s.sellprice
         FROM "PromotionItem" i LEFT JOIN "StockMaster" s ON s."StockID" = i."StockID"
        WHERE i."PromotionID" = $1 ORDER BY s."StockName"`,
      [req.params.id]
    );
    res.json({
      ...rows[0],
      branchIds: branches.rows.map((b) => b.BranchID),
      items: items.rows.map((i) => ({
        stockId: i.StockID, type: i.DiscountType, value: Number(i.DiscountValue),
        StockCode: i.StockCode, StockName: i.StockName, sellprice: i.sellprice,
      })),
    });
  } catch (err) {
    next(err);
  }
}

// Checks a promotion payload: {code, name, fromDate, toDate, note,
// branchIds: [..], items: [{stockId, type, value}]}. Returns the cleaned
// values or throws PromotionError.
function validate(body) {
  const code = String(body.code || "").trim().toUpperCase();
  const name = String(body.name || "").trim();
  const fromDate = body.fromDate || "";
  const toDate = body.toDate || "";
  const branchIds = [...new Set((body.branchIds || []).map(Number).filter(Boolean))];
  const items = Array.isArray(body.items) ? body.items : [];
  if (!code || !name) throw new PromotionError("Code and name are required.");
  if (!fromDate || !toDate || toDate < fromDate) throw new PromotionError("Enter a From date and a To date on or after it.");
  if (branchIds.length === 0) throw new PromotionError("Choose at least one branch.");
  if (items.length === 0) throw new PromotionError("Add at least one item.");
  const byStock = new Map();
  for (const it of items) {
    const value = Number(it.value);
    if (!["PERCENT", "AMOUNT"].includes(it.type) || !(value > 0) || (it.type === "PERCENT" && value > 100)) {
      throw new PromotionError("Each item needs a discount above 0 (a percent can be at most 100).");
    }
    if (!byStock.has(Number(it.stockId))) byStock.set(Number(it.stockId), { stockId: Number(it.stockId), type: it.type, value });
  }
  return { code, name, fromDate, toDate, note: body.note || null, branchIds, items: [...byStock.values()] };
}

async function save(req, res, next, id) {
  let p;
  try {
    p = validate(req.body);
  } catch (err) {
    return sendError(res, err, next);
  }
  const user = sessionUser(req);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const taken = await client.query(
      `SELECT 1 FROM "Promotion" WHERE lower("Code") = lower($1) AND NOT "IsDeleted" AND "PromotionID" IS DISTINCT FROM $2`,
      [p.code, id]
    );
    if (taken.rows.length) throw new PromotionError(`Promotion code ${p.code} is already used.`);

    let promotionId = id;
    if (id === null) {
      const r = await client.query(
        `INSERT INTO "Promotion" ("Code","Name","FromDate","ToDate","Note","CreateUser","CreateDate","UpdateUser","UpdateDate")
         VALUES ($1,$2,$3,$4,$5,$6,${SQL_NOW},$6,${SQL_NOW}) RETURNING "PromotionID"`,
        [p.code, p.name, p.fromDate, p.toDate, p.note, user]
      );
      promotionId = r.rows[0].PromotionID;
    } else {
      const r = await client.query(
        `UPDATE "Promotion" SET "Code" = $1, "Name" = $2, "FromDate" = $3, "ToDate" = $4, "Note" = $5,
                "UpdateUser" = $6, "UpdateDate" = ${SQL_NOW}
          WHERE "PromotionID" = $7 AND NOT "IsDeleted"`,
        [p.code, p.name, p.fromDate, p.toDate, p.note, user, id]
      );
      if (r.rowCount === 0) throw new PromotionError("Promotion not found", 404);
      await client.query(`DELETE FROM "PromotionBranch" WHERE "PromotionID" = $1`, [id]);
      await client.query(`DELETE FROM "PromotionItem" WHERE "PromotionID" = $1`, [id]);
    }

    for (const b of p.branchIds) {
      await client.query(`INSERT INTO "PromotionBranch" ("PromotionID","BranchID") VALUES ($1,$2)`, [promotionId, b]);
    }
    for (const it of p.items) {
      await client.query(
        `INSERT INTO "PromotionItem" ("PromotionID","StockID","DiscountType","DiscountValue") VALUES ($1,$2,$3,$4)`,
        [promotionId, it.stockId, it.type, it.value]
      );
    }
    await client.query("COMMIT");
    res.status(id === null ? 201 : 200).json({ PromotionID: promotionId });
  } catch (err) {
    await client.query("ROLLBACK");
    sendError(res, err, next);
  } finally {
    client.release();
  }
}

const create = (req, res, next) => save(req, res, next, null);
const update = (req, res, next) => save(req, res, next, Number(req.params.id));

// Restore from Deleted Records: refused while another live promotion uses
// the same code (codes are unique among live promotions).
async function restore(client, id) {
  const { rows } = await client.query(
    `SELECT "Code" FROM "Promotion" WHERE "PromotionID" = $1 AND "IsDeleted" FOR UPDATE`, [id]);
  if (rows.length === 0) throw new RestoreError("Deleted promotion not found", 404);
  const clash = await client.query(
    `SELECT 1 FROM "Promotion" WHERE lower("Code") = lower($1) AND NOT "IsDeleted"`, [rows[0].Code]);
  if (clash.rows.length) {
    throw new RestoreError(`Another promotion now uses the code ${rows[0].Code}. Change or delete it first.`);
  }
  await client.query(
    `UPDATE "Promotion" SET "IsDeleted" = false, "DeletedBy" = NULL, "DeletedDate" = NULL WHERE "PromotionID" = $1`, [id]);
}

module.exports = { check, getById, create, update, restore, promotionItems };
