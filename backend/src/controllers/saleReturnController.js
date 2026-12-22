const pool = require("../db/pool");
const { SQL_NOW, localNow } = require("../lib/localTime");
const { changeStockBalance, itemErrors } = require("../lib/stockBalance");
const { sessionUser, flagRows, unflag, RestoreError } = require("../lib/softDelete");
const { parsePagination } = require("../lib/pagination");

// SaleReturn has no code generator of its own - it reuses the original
// sale's SaleCode for its Payment row (tablename SALERETURN), matching
// legacy SaleReturn.cs exactly.

async function list(req, res, next) {
  try {
    const { page, pageSize, offset } = parsePagination(req.query);
    const q = (req.query.q || "").trim();
    const branchId = req.query.branchId;
    const params = [];
    let where = "1=1";
    if (branchId) {
      params.push(branchId);
      where += ` AND h."BranchID" = $${params.length}`;
    }
    if (q) {
      params.push(`%${q}%`);
      where += ` AND (h."SaleCode" ILIKE $${params.length} OR p."PatientName" ILIKE $${params.length})`;
    }
    if (req.query.fromDate) {
      params.push(req.query.fromDate);
      where += ` AND h."ReturnDate"::date >= $${params.length}`;
    }
    if (req.query.toDate) {
      params.push(req.query.toDate);
      where += ` AND h."ReturnDate"::date <= $${params.length}`;
    }

    const countRes = await pool.query(
      `SELECT COUNT(*) FROM "SaleReturnHDR" h
       LEFT JOIN "PatientMaster" p ON h."PatientID" = p."PatientID"
       WHERE ${where}`,
      params
    );
    const total = parseInt(countRes.rows[0].count, 10);

    const dataParams = [...params, pageSize, offset];
    const { rows } = await pool.query(
      `SELECT h."SaleReturnHDRID", h."SaleCode", h."ReturnDate", h."PatientID", p."PatientName",
              h."PrevAmount", h."PrevLeftover", h."ReturnAmount", h."ReturnBalance", h."Note", h."BranchID"
       FROM "SaleReturnHDR" h
       LEFT JOIN "PatientMaster" p ON h."PatientID" = p."PatientID"
       WHERE ${where}
       ORDER BY h."SaleReturnHDRID" DESC
       LIMIT $${dataParams.length - 1} OFFSET $${dataParams.length}`,
      dataParams
    );
    res.json({ data: rows, page, pageSize, total, totalPages: Math.ceil(total / pageSize) || 1 });
  } catch (err) {
    next(err);
  }
}

async function getById(req, res, next) {
  try {
    const { rows } = await pool.query(
      `SELECT h.*, p."PatientName" FROM "SaleReturnHDR" h
       LEFT JOIN "PatientMaster" p ON h."PatientID" = p."PatientID"
       WHERE h."SaleReturnHDRID" = $1`,
      [req.params.id]
    );
    if (rows.length === 0) return res.status(404).json({ error: "Not found" });

    const detailRes = await pool.query(
      `SELECT d.*, st."StockName", st."StockCode" AS "StockItemCode" FROM "SaleReturnDtl" d
       LEFT JOIN "StockMaster" st ON st."StockID" = d."StockID"
       WHERE d."SaleReturnHdrID" = $1`,
      [req.params.id]
    );
    res.json({ ...rows[0], items: detailRes.rows });
  } catch (err) {
    next(err);
  }
}

function validate(body) {
  const errors = [];
  if (!body.saleId) errors.push("A sale must be selected");
  if (!Array.isArray(body.items) || body.items.length === 0) errors.push("At least one item is required");
  errors.push(...itemErrors(body.items));
  return errors;
}

// Each stock item can only be returned up to what this sale sold, minus what
// earlier returns of the same sale already gave back - otherwise a repeat or
// oversized return would add stock that never came back.
async function returnQtyError(client, saleId, saleCode, items) {
  const soldRes = await client.query(
    `SELECT d."StockCode"::int AS "StockID", SUM(d."Qty") AS "Qty", MAX(st."StockCode") AS "Code"
     FROM "SaleDtl" d LEFT JOIN "StockMaster" st ON st."StockID" = d."StockCode"::int
     WHERE d."SaleHDRID" = $1 GROUP BY 1`,
    [saleId]
  );
  const returnedRes = await client.query(
    `SELECT d."StockID", SUM(d."Qty") AS "Qty" FROM "SaleReturnDtl" d
     JOIN "SaleReturnHDR" h ON h."SaleReturnHDRID" = d."SaleReturnHdrID"
     WHERE h."SaleCode" = $1 GROUP BY 1`,
    [saleCode]
  );
  const sold = new Map(soldRes.rows.map((r) => [Number(r.StockID), r]));
  const returned = new Map(returnedRes.rows.map((r) => [Number(r.StockID), Number(r.Qty)]));
  const requested = new Map();
  for (const it of items) requested.set(Number(it.stockId), (requested.get(Number(it.stockId)) || 0) + Number(it.qty));

  for (const [stockId, qty] of requested) {
    const line = sold.get(stockId);
    if (!line) return "An item being returned is not part of this sale.";
    const left = Number(line.Qty) - (returned.get(stockId) || 0);
    if (qty > left) return `${line.Code}: only ${Math.max(left, 0)} left to return from this sale.`;
  }
  return null;
}

// The returned value first cancels what the customer still owes on the sale;
// only the rest is paid back in cash (MDY 0029). Example: sale 2,000, paid
// 1,500 (owes 500), returns 1,000 -> debt cancelled 500, cash back 500,
// owes 0. The old Windows-app rule paid back the returned value PLUS the
// unpaid balance and left the debt in place.
function splitReturn(returnAmount, owed) {
  const debtCancelled = Math.min(Math.max(Number(owed) || 0, 0), returnAmount);
  return { debtCancelled, cashBack: returnAmount - debtCancelled };
}

// "ReturnBalance" holds the cash paid back, so what a return cancelled of the
// debt is ReturnAmount - ReturnBalance (0 for returns made with the old rule,
// where ReturnBalance >= ReturnAmount).
function debtCancelledBy(hdr) {
  return Math.max((Number(hdr.ReturnAmount) || 0) - (Number(hdr.ReturnBalance) || 0), 0);
}

// Returns items from an existing paid/leftover sale: increments stock back,
// lowers the sale's unpaid balance first and pays back only the rest as a
// SALERETURN payment under the ORIGINAL sale code, and sets the sale's
// Status to RETURN (the legacy quirk: even for a partial-item return).
async function create(req, res, next) {
  const body = req.body;
  const errors = validate(body);
  if (errors.length) return res.status(400).json({ errors });

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const saleRes = await client.query(
      `SELECT "SaleCode","PatientID","TotalAmount","LeftOver","BranchID" FROM "SaleHdr" WHERE "SaleID" = $1 FOR UPDATE`,
      [body.saleId]
    );
    if (saleRes.rows.length === 0) { await client.query("ROLLBACK"); return res.status(404).json({ error: "Sale not found" }); }
    const sale = saleRes.rows[0];

    const qtyError = await returnQtyError(client, body.saleId, sale.SaleCode, body.items);
    if (qtyError) { await client.query("ROLLBACK"); return res.status(400).json({ errors: [qtyError] }); }

    const user = body.user || "web";
    const returnDate = localNow();
    const returnAmount = body.items.reduce((sum, it) => sum + Number(it.qty) * Number(it.price), 0);
    const prevLeftover = Number(sale.LeftOver) || 0;
    const { debtCancelled, cashBack: returnBalance } = splitReturn(returnAmount, prevLeftover);

    const hdrRes = await client.query(
      `INSERT INTO "SaleReturnHDR"
        ("SaleCode","ReturnDate","PatientID","PrevAmount","PrevLeftover","ReturnAmount","ReturnBalance","Note",
         "CreateUser","CreateDate","UpdateUser","UpdateDate","BranchID")
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,${SQL_NOW},$9,${SQL_NOW},$10)
       RETURNING "SaleReturnHDRID"`,
      [sale.SaleCode, returnDate, sale.PatientID, sale.TotalAmount, prevLeftover, returnAmount, returnBalance,
        body.note || null, user, sale.BranchID]
    );
    const saleReturnId = hdrRes.rows[0].SaleReturnHDRID;

    for (const item of body.items) {
      const amount = Number(item.qty) * Number(item.price);
      await client.query(
        `INSERT INTO "SaleReturnDtl"
          ("SaleReturnHdrID","StockID","Qty","Price","Amount","CreateUser","CreateDate","UpdateUser","UpdateDate")
         VALUES ($1,$2,$3,$4,$5,$6,${SQL_NOW},$6,${SQL_NOW})`,
        [saleReturnId, item.stockId, item.qty, item.price, amount, user]
      );
      await changeStockBalance(client, item.stockId, sale.BranchID, item.qty);
    }

    await client.query(
      `UPDATE "SaleHdr" SET "Status" = 'RETURN', "LeftOver" = COALESCE("LeftOver", 0) - $2 WHERE "SaleID" = $1`,
      [body.saleId, debtCancelled]
    );

    // A return that only cancelled debt pays nothing back: no refund row.
    if (returnBalance > 0) {
      await client.query(
        `INSERT INTO "Payment" (code, paymentdate, paidamount, tablename, createuser, createdate, branchid)
         VALUES ($1, ${SQL_NOW}, $2, 'SALERETURN', $3, ${SQL_NOW}, $4)`,
        [sale.SaleCode, returnBalance, user, sale.BranchID]
      );
    }

    await client.query("COMMIT");
    res.status(201).json({ saleReturnId, saleCode: sale.SaleCode, returnAmount, debtCancelled, returnBalance });
  } catch (err) {
    await client.query("ROLLBACK");
    next(err);
  } finally {
    client.release();
  }
}

// Deletes a sale return (soft delete, restorable from Deleted Records):
// reverses the stock increase, hides this return's own cash refund and its
// rows, makes the debt it cancelled owed again, and - once no other return
// of the sale is left - sets the sale back to PAID / LEFTOVER.
async function remove(req, res, next) {
  const client = await pool.connect();
  try {
    const { id } = req.params;
    await client.query("BEGIN");

    const hdrRes = await client.query(
      `SELECT "SaleCode","BranchID","ReturnAmount","ReturnBalance","CreateDate" FROM "SaleReturnHDR" WHERE "SaleReturnHDRID" = $1 FOR UPDATE`, [id]);
    if (hdrRes.rows.length === 0) { await client.query("ROLLBACK"); return res.status(404).json({ error: "Sale return not found" }); }
    const hdr = hdrRes.rows[0];

    const detailRes = await client.query(`SELECT "StockID","Qty" FROM "SaleReturnDtl" WHERE "SaleReturnHdrID" = $1`, [id]);
    for (const d of detailRes.rows) {
      await changeStockBalance(client, d.StockID, hdr.BranchID, -d.Qty);
    }

    const user = sessionUser(req);
    const ref = `salereturn:${id}`;
    // All returns of a sale share its code: hide only this return's own
    // refund (same amount, preferably the same timestamp it was saved with).
    if (Number(hdr.ReturnBalance) > 0) {
      const payRes = await client.query(
        `SELECT paymentid FROM "Payment"
          WHERE code = $1 AND tablename = 'SALERETURN' AND paidamount = $2
          ORDER BY (createdate = $3) DESC, paymentid LIMIT 1`,
        [hdr.SaleCode, hdr.ReturnBalance, hdr.CreateDate]
      );
      if (payRes.rows.length) await flagRows(client, "Payment", `paymentid = $3`, [payRes.rows[0].paymentid], user, ref);
    }
    await flagRows(client, "SaleReturnDtl", `"SaleReturnHdrID" = $3`, [id], user, ref);
    await flagRows(client, "SaleReturnHDR", `"SaleReturnHDRID" = $3`, [id], user, ref);

    // The debt this return cancelled is owed again.
    await client.query(
      `UPDATE "SaleHdr" SET "LeftOver" = COALESCE("LeftOver", 0) + $2 WHERE "SaleCode" = $1`,
      [hdr.SaleCode, debtCancelledBy(hdr)]
    );
    const others = await client.query(`SELECT 1 FROM "SaleReturnHDR" WHERE "SaleCode" = $1 LIMIT 1`, [hdr.SaleCode]);
    if (others.rows.length === 0) {
      await client.query(
        `UPDATE "SaleHdr" SET "Status" = CASE WHEN COALESCE("LeftOver", 0) > 0 THEN 'LEFTOVER' ELSE 'PAID' END
          WHERE "SaleCode" = $1`,
        [hdr.SaleCode]
      );
    }

    await client.query("COMMIT");
    res.json({ ok: true });
  } catch (err) {
    await client.query("ROLLBACK");
    next(err);
  } finally {
    client.release();
  }
}

// Restores a deleted sale return inside the caller's transaction. Refused
// when the sale is deleted, when the customer has since paid the debt this
// return cancelled, or when other returns have used up the quantity.
async function restore(client, id) {
  const hdrRes = await client.query(
    `SELECT "SaleCode","BranchID","ReturnAmount","ReturnBalance" FROM "SaleReturnHDR_all"
      WHERE "SaleReturnHDRID" = $1 AND "IsDeleted" FOR UPDATE`, [id]);
  if (hdrRes.rows.length === 0) throw new RestoreError("Deleted sale return not found", 404);
  const hdr = hdrRes.rows[0];
  const debtCut = debtCancelledBy(hdr);

  const saleRes = await client.query(
    `SELECT "SaleID", COALESCE("LeftOver", 0) AS "LeftOver" FROM "SaleHdr" WHERE "SaleCode" = $1 FOR UPDATE`, [hdr.SaleCode]);
  if (saleRes.rows.length === 0) throw new RestoreError(`Sale ${hdr.SaleCode} is deleted. Restore the sale first.`);
  const sale = saleRes.rows[0];
  if (Number(sale.LeftOver) < debtCut) {
    throw new RestoreError(`This return cancelled ${debtCut.toLocaleString()} the customer owed, but the customer has paid it since. Make a new return instead.`);
  }

  const items = (await client.query(
    `SELECT "StockID" AS "stockId", "Qty" AS qty FROM "SaleReturnDtl_all" WHERE "SaleReturnHdrID" = $1 AND "IsDeleted"`, [id])).rows;
  const qtyError = await returnQtyError(client, sale.SaleID, hdr.SaleCode, items);
  if (qtyError) throw new RestoreError(qtyError);

  await unflag(client, `salereturn:${id}`);

  for (const d of items) {
    await changeStockBalance(client, d.stockId, hdr.BranchID, d.qty);
  }
  await client.query(
    `UPDATE "SaleHdr" SET "Status" = 'RETURN', "LeftOver" = COALESCE("LeftOver", 0) - $2 WHERE "SaleID" = $1`,
    [sale.SaleID, debtCut]
  );
}

module.exports = { list, getById, create, remove, restore, splitReturn };
