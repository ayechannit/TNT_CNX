const pool = require("../db/pool");
const { SQL_NOW, localToday } = require("../lib/localTime");
const { changeStockBalance, itemErrors } = require("../lib/stockBalance");
const { parsePagination } = require("../lib/pagination");
const { sessionUser, flagRows, unflag, RestoreError } = require("../lib/softDelete");
const { setPaymentAccount, paymentAccountOf } = require("../lib/moneyAccount");
const { PromotionError, applyPromotion, lineDiscount, promotionItems } = require("../lib/promotion");

// Replicates Gen_NewSaleId: BranchNo + "_S" + YYYYMMDD + 4-digit sequence,
// where the sequence is a running count of tracking rows in SaleNumberGenerator
// for that branch/date (same approach the legacy stored procedure uses).
async function generateSaleCode(client, branchId, date) {
  const branchRes = await client.query(`SELECT branchno FROM "Branch" WHERE id = $1`, [branchId]);
  const branchNo = branchRes.rows[0]?.branchno || "BR";

  // Serialize code generation for this branch+date so two concurrent saves
  // can't both read the same COUNT and mint the same code. The lock is held
  // until this transaction ends (COMMIT or ROLLBACK). Because the tracking-row
  // INSERT below is part of the same transaction, a rollback also removes it,
  // so a failed save frees its number instead of leaving a gap.
  await client.query(`SELECT pg_advisory_xact_lock(hashtext($1)::bigint)`, [`salecode:${branchId}:${date}`]);

  await client.query(
    `INSERT INTO "SaleNumberGenerator" ("CreatedDate", "BranchId") VALUES ($1, $2)`,
    [date, branchId]
  );
  const seqRes = await client.query(
    `SELECT COUNT(*) FROM "SaleNumberGenerator" WHERE "BranchId" = $1 AND "CreatedDate" = $2`,
    [branchId, date]
  );
  const seq = parseInt(seqRes.rows[0].count, 10);
  const yyyymmdd = date.replace(/-/g, "");
  const seqPadded = String(seq).padStart(4, "0").slice(-4);
  return `${branchNo}_S${yyyymmdd}${seqPadded}`;
}

// Editing or deleting a sale puts its sold quantity back into stock. If items
// were already returned through Sale Return, that stock was put back once
// already - so the sale must stay as it is until the return is deleted.
async function hasSaleReturn(client, saleCode) {
  const { rows } = await client.query(`SELECT 1 FROM "SaleReturnHDR" WHERE "SaleCode" = $1 LIMIT 1`, [saleCode]);
  return rows.length > 0;
}

async function list(req, res, next) {
  try {
    const { page, pageSize, offset } = parsePagination(req.query);
    const q = (req.query.q || "").trim();
    const view = req.query.view || "all"; // all | paid | unpaid | order
    const params = [];
    let where = "1=1";
    if (q) {
      params.push(`%${q}%`);
      where += ` AND (h."SaleCode" ILIKE $${params.length} OR p."PatientName" ILIKE $${params.length})`;
    }
    if (view === "paid") where += ` AND h."Status" = 'PAID'`;
    // Unpaid also covers a sale with a return that still has something owed
    // (a return first cancels the debt; whatever is left can be collected).
    if (view === "unpaid") where += ` AND (h."Status" = 'LEFTOVER' OR (h."Status" = 'RETURN' AND COALESCE(h."LeftOver", 0) > 0))`;
    if (req.query.fromDate) {
      params.push(req.query.fromDate);
      where += ` AND h."SaleDate"::date >= $${params.length}`;
    }
    if (req.query.toDate) {
      params.push(req.query.toDate);
      where += ` AND h."SaleDate"::date <= $${params.length}`;
    }

    const opticJoin = view === "order"
      ? `INNER JOIN "OpticSale" os ON os.salehdrid = h."SaleID" AND os.status = 'deliver'`
      : `LEFT JOIN "OpticSale" os ON os.salehdrid = h."SaleID"`;

    const countRes = await pool.query(
      `SELECT COUNT(*) FROM "SaleHdr" h
       LEFT JOIN "PatientMaster" p ON h."PatientID" = p."PatientID"
       ${opticJoin}
       WHERE ${where}`,
      params
    );
    const total = parseInt(countRes.rows[0].count, 10);

    const dataParams = [...params, pageSize, offset];
    const { rows } = await pool.query(
      `SELECT h."SaleID", h."SaleCode", h."SaleDate", h."PatientID", p."PatientName",
              h."Discount", h."Tax", h."TotalAmount", h."Paid", h."LeftOver", h."Status", h."BranchID",
              os.deliverydate, os.status AS optic_status
       FROM "SaleHdr" h
       LEFT JOIN "PatientMaster" p ON h."PatientID" = p."PatientID"
       ${opticJoin}
       WHERE ${where}
       ORDER BY h."SaleID" DESC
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
      `SELECT h.*, p."PatientName", p."Age", p."PhoneNo", p."memberID", sp."Name" AS "SalesPersonName"
       FROM "SaleHdr" h
       LEFT JOIN "PatientMaster" p ON h."PatientID" = p."PatientID"
       LEFT JOIN "SalesPerson" sp ON sp."SalesPersonID" = h."SalesPersonID"
       WHERE h."SaleID" = $1`,
      [req.params.id]
    );
    if (rows.length === 0) return res.status(404).json({ error: "Not found" });

    // ReturnedQty: how much of this stock item earlier sale returns of this
    // sale already gave back (per stock item, used to cap Sale Return).
    const detailRes = await pool.query(
      `SELECT d.*, s."StockName", s."StockCode" AS "StockItemCode",
              COALESCE((SELECT SUM(rd."Qty") FROM "SaleReturnDtl" rd
                JOIN "SaleReturnHDR" rh ON rh."SaleReturnHDRID" = rd."SaleReturnHdrID"
                WHERE rh."SaleCode" = $2 AND rd."StockID" = d."StockCode"::int), 0) AS "ReturnedQty"
       FROM "SaleDtl" d
       LEFT JOIN "StockMaster" s ON s."StockID" = d."StockCode"::int
       WHERE d."SaleHDRID" = $1`,
      [req.params.id, rows[0].SaleCode]
    );
    const opticRes = await pool.query(`SELECT * FROM "OpticSale" WHERE salehdrid = $1`, [req.params.id]);

    // The promotion it was sold under (kept even if the promotion was later
    // deleted), so editing re-applies the same promotion.
    let PromotionCode = null;
    let promotionItemsList = [];
    if (rows[0].PromotionID) {
      const promo = await pool.query(`SELECT "Code" FROM "Promotion" WHERE "PromotionID" = $1`, [rows[0].PromotionID]);
      PromotionCode = promo.rows[0]?.Code ?? null;
      promotionItemsList = await promotionItems(pool, rows[0].PromotionID);
    }

    const accountId = await paymentAccountOf(pool, rows[0].SaleCode, "SALE");
    res.json({
      ...rows[0], PromotionCode, promotionItems: promotionItemsList, accountId,
      items: detailRes.rows, optic: opticRes.rows[0] || null,
    });
  } catch (err) {
    next(err);
  }
}

function validate(body) {
  const errors = [];
  if (!body.patientId) errors.push("Customer is required");
  if (!body.branchId) errors.push("Branch is required");
  if (!Array.isArray(body.items) || body.items.length === 0) errors.push("At least one item is required");
  errors.push(...itemErrors(body.items));
  return errors;
}

// A request that can't be saved as sent (answered 400 with its message).
class SaleInputError extends Error {}

// Who sold it (migration 009). A branch with any active sales person must
// name one on each sale; a branch with none yet can still sell (so the
// shop isn't blocked before its list is set up). Returns the id or null;
// throws SaleInputError when it's missing or unknown.
async function salesPersonFor(client, body) {
  const id = body.salesPersonId ? Number(body.salesPersonId) : null;
  if (id) {
    const { rows } = await client.query(
      `SELECT 1 FROM "SalesPerson" WHERE "SalesPersonID" = $1 AND NOT "IsDeleted"`, [id]);
    if (rows.length === 0) throw new SaleInputError("That sales person no longer exists. Choose another.");
    return id;
  }
  const { rows } = await client.query(
    `SELECT 1 FROM "SalesPerson"
      WHERE NOT "IsDeleted" AND COALESCE("Status", 'active') <> 'inactive'
        AND ("BranchID" IS NULL OR "BranchID" = $1) LIMIT 1`,
    [body.branchId]
  );
  if (rows.length) throw new SaleInputError("Please choose the Sales Person.");
  return null;
}

// Works out a sale's money from the request: a promotion (migration 010)
// replaces the typed discount with its own.
function totalsFor(body, promo) {
  const discount = promo ? promo.discount : Number(body.discount) || 0;
  const tax = Number(body.tax) || 0;
  const itemsTotal = body.items.reduce((sum, it) => sum + Number(it.qty) * Number(it.price), 0);
  const totalAmount = itemsTotal - discount + tax;
  const paid = Number(body.paid) || 0;
  const leftover = totalAmount - paid;
  const status = leftover > 0 ? "LEFTOVER" : "PAID";
  return { discount, tax, totalAmount, paid, leftover, status };
}

// Writes a sale's optic row, lines (each with its promotion discount) and
// payments, and takes the items out of stock. Shared by create and update.
async function writeSaleContents(client, { saleId, saleCode, saleDate, body, user, promo, totals }) {
  if (body.optic) {
    const o = body.optic;
    await client.query(
      `INSERT INTO "OpticSale"
        (salehdrid, memberid, deliverydate, sphereod, sphereos, cylinderod, cylinderos,
         axisod, axisos, prismod, prismos, pdmm, addpower, status, createuser, updateuser, branchid,
         createdate, updatedate)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$15,$16,${SQL_NOW},${SQL_NOW})`,
      [saleId, o.memberid || null, o.deliverydate || null, o.sphereod || null, o.sphereos || null,
        o.cylinderod || null, o.cylinderos || null, o.axisod || null, o.axisos || null,
        o.prismod || null, o.prismos || null, o.pdmm || null, o.addpower || null,
        o.deliver ? "deliver" : "finish", user, body.branchId]
    );
  }

  for (const item of body.items) {
    const amount = Number(item.qty) * Number(item.price);
    const rule = promo && promo.rules.get(Number(item.stockId));
    const lineOff = rule ? lineDiscount(rule.type, rule.value, item.price, item.qty) : 0;
    await client.query(
      // CostPrice (migration 011): the item's average purchase price now,
      // kept on the line so profit reports stay right when prices change.
      `INSERT INTO "SaleDtl"
        ("SaleHDRID","StockCode","Qty","Price","Amount","Discount","CostPrice","CreateUser","CreateDate","UpdateUser","UpdateDate")
       VALUES ($1,$2,$3,$4,$5,$6,
               (SELECT round(sum(pd."Amount") / NULLIF(sum(pd."Qty"), 0), 2) FROM "PurchaseDtl" pd
                 WHERE pd."StockCode"::int = $2::varchar::int AND pd."Qty" > 0),
               $7,${SQL_NOW},$7,${SQL_NOW})`,
      [saleId, String(item.stockId), item.qty, item.price, amount, lineOff, user]
    );
    // Don't write item.price back to StockMaster.sellprice: the stock's sell
    // price is set only on the Stock screen, so a discounted or mistyped
    // sale line can't change the default price for later sales.
    await changeStockBalance(client, item.stockId, body.branchId, -item.qty);
  }

  if (totals.paid !== 0) {
    await client.query(
      `INSERT INTO "Payment" (code, paymentdate, paidamount, tablename, createuser, createdate, branchid)
       VALUES ($1,$2,$3,'SALE',$4,${SQL_NOW},$5)`,
      [saleCode, saleDate, totals.paid, user, body.branchId]
    );
  }
  if (totals.leftover > 0) {
    await client.query(
      `INSERT INTO "Payment" (code, paymentdate, paidamount, tablename, createuser, createdate, branchid)
       VALUES ($1,$2,$3,'SALEDEBIT',$4,${SQL_NOW},$5)`,
      [saleCode, saleDate, totals.leftover, user, body.branchId]
    );
  }
  await setPaymentAccount(client, saleCode, body.accountId);
}

async function create(req, res, next) {
  const body = req.body;
  const errors = validate(body);
  if (errors.length) return res.status(400).json({ errors });

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const saleDate = body.saleDate || localToday();
    const user = sessionUser(req);
    const salesPersonId = await salesPersonFor(client, body);
    const promo = await applyPromotion(client, body, saleDate, null);
    const totals = totalsFor(body, promo);

    const saleCode = await generateSaleCode(client, body.branchId, saleDate);

    const hdrRes = await client.query(
      `INSERT INTO "SaleHdr"
        ("SaleCode","SaleDate","PatientID","Discount","Tax","TotalAmount","Paid","LeftOver","Note",
         "Status","CreateUser","CreateDate","UpdateUser","UpdateDate","BranchID","SalesPersonID","PromotionID")
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,${SQL_NOW},$11,${SQL_NOW},$12,$13,$14)
       RETURNING "SaleID"`,
      [saleCode, saleDate, body.patientId, totals.discount, totals.tax, totals.totalAmount, totals.paid, totals.leftover,
        body.note || null, totals.status, user, body.branchId, salesPersonId, promo ? promo.promotionId : null]
    );
    const saleId = hdrRes.rows[0].SaleID;

    await writeSaleContents(client, { saleId, saleCode, saleDate, body, user, promo, totals });

    await client.query("COMMIT");
    const { totalAmount, paid, leftover, status } = totals;
    res.status(201).json({ saleId, saleCode, totalAmount, paid, leftover, status });
  } catch (err) {
    await client.query("ROLLBACK");
    if (err instanceof PromotionError) return res.status(err.status).json({ error: err.message });
    if (err instanceof SaleInputError) return res.status(400).json({ error: err.message });
    next(err);
  } finally {
    client.release();
  }
}

// Settles the leftover on an unpaid (LEFTOVER) sale: marks it PAID and
// records the settlement as a DEBITPAID payment, matching the legacy
// SaleList "Paid" action. A RETURN sale that still has something owed after
// its return can be settled too; it keeps its RETURN status (MDY 0029).
async function markPaid(req, res, next) {
  const client = await pool.connect();
  try {
    const { id } = req.params;
    const user = sessionUser(req);
    await client.query("BEGIN");

    const saleRes = await client.query(`SELECT "SaleCode","LeftOver","TotalAmount","Status","BranchID" FROM "SaleHdr" WHERE "SaleID" = $1 FOR UPDATE`, [id]);
    if (saleRes.rows.length === 0) { await client.query("ROLLBACK"); return res.status(404).json({ error: "Sale not found" }); }
    const sale = saleRes.rows[0];
    const owedAfterReturn = sale.Status === "RETURN" && Number(sale.LeftOver) > 0;
    if (sale.Status !== "LEFTOVER" && !owedAfterReturn) {
      await client.query("ROLLBACK");
      return res.status(400).json({ error: "This sale is not marked Unpaid." });
    }

    await client.query(
      owedAfterReturn
        ? `UPDATE "SaleHdr" SET "Paid" = COALESCE("Paid", 0) + COALESCE("LeftOver", 0), "LeftOver" = 0 WHERE "SaleID" = $1`
        : `UPDATE "SaleHdr" SET "Status" = 'PAID', "Paid" = "TotalAmount", "LeftOver" = 0 WHERE "SaleID" = $1`,
      [id]
    );
    await client.query(
      `INSERT INTO "Payment" (code, paymentdate, paidamount, tablename, createuser, createdate, branchid)
       VALUES ($1, ${SQL_NOW}, $2, 'DEBITPAID', $3, ${SQL_NOW}, $4)`,
      [sale.SaleCode, Math.abs(sale.LeftOver), user, sale.BranchID]
    );
    await setPaymentAccount(client, sale.SaleCode, req.body && req.body.accountId);

    await client.query("COMMIT");
    res.json({ ok: true });
  } catch (err) {
    await client.query("ROLLBACK");
    next(err);
  } finally {
    client.release();
  }
}

// Reverses a markPaid settlement - only possible if it was actually settled
// that way (a DEBITPAID payment row exists for this sale's code).
async function undoPaid(req, res, next) {
  const client = await pool.connect();
  try {
    const { id } = req.params;
    await client.query("BEGIN");

    const saleRes = await client.query(`SELECT "SaleCode","TotalAmount","Status" FROM "SaleHdr" WHERE "SaleID" = $1 FOR UPDATE`, [id]);
    if (saleRes.rows.length === 0) { await client.query("ROLLBACK"); return res.status(404).json({ error: "Sale not found" }); }
    const sale = saleRes.rows[0];
    // Only a PAID sale can go back to Unpaid; a RETURN sale's numbers were
    // changed by its return and must not be reset here.
    if (sale.Status !== "PAID") {
      await client.query("ROLLBACK");
      return res.status(400).json({ error: "Only a Paid voucher can be set back to Unpaid." });
    }

    const debitRes = await client.query(
      `SELECT paidamount FROM "Payment" WHERE code = $1 AND tablename = 'DEBITPAID'`,
      [sale.SaleCode]
    );
    if (debitRes.rows.length === 0) {
      await client.query("ROLLBACK");
      return res.status(400).json({ error: "This voucher cannot be unpaid because it was fully paid in one transaction." });
    }
    const leftover = debitRes.rows[0].paidamount;

    await client.query(
      `UPDATE "SaleHdr" SET "Status" = 'LEFTOVER', "Paid" = "TotalAmount" - $1, "LeftOver" = $1 WHERE "SaleID" = $2`,
      [leftover, id]
    );
    await client.query(`DELETE FROM "Payment" WHERE code = $1 AND tablename = 'DEBITPAID'`, [sale.SaleCode]);

    await client.query("COMMIT");
    res.json({ ok: true });
  } catch (err) {
    await client.query("ROLLBACK");
    next(err);
  } finally {
    client.release();
  }
}

async function markDelivered(req, res, next) {
  try {
    const { rowCount } = await pool.query(
      `UPDATE "OpticSale" SET status = 'finish' WHERE salehdrid = $1`,
      [req.params.id]
    );
    if (rowCount === 0) return res.status(404).json({ error: "No optic order found for this sale" });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
}

// Deletes a sale (soft delete, restorable from Deleted Records): restores
// stock balances, decrements sale counts, and hides the header/detail/
// optic/payment rows - the legacy SaleList "Remove" action, kept.
async function remove(req, res, next) {
  const client = await pool.connect();
  try {
    const { id } = req.params;
    await client.query("BEGIN");

    const saleRes = await client.query(`SELECT "SaleCode","BranchID" FROM "SaleHdr" WHERE "SaleID" = $1 FOR UPDATE`, [id]);
    if (saleRes.rows.length === 0) { await client.query("ROLLBACK"); return res.status(404).json({ error: "Sale not found" }); }
    const sale = saleRes.rows[0];
    if (await hasSaleReturn(client, sale.SaleCode)) {
      await client.query("ROLLBACK");
      return res.status(400).json({ error: "This sale has a sale return. Delete the sale return first." });
    }

    const detailRes = await client.query(`SELECT "StockCode","Qty" FROM "SaleDtl" WHERE "SaleHDRID" = $1`, [id]);
    for (const d of detailRes.rows) {
      await changeStockBalance(client, d.StockCode, sale.BranchID, d.Qty);
      await client.query(`UPDATE "StockMaster" SET "SaleCount" = "SaleCount" - $1 WHERE "StockID" = $2`, [d.Qty, d.StockCode]);
    }

    const user = sessionUser(req);
    const ref = `sale:${id}`;
    await flagRows(client, "Payment", `code = $3`, [sale.SaleCode], user, ref);
    await flagRows(client, "SaleDtl", `"SaleHDRID" = $3`, [id], user, ref);
    await flagRows(client, "OpticSale", `salehdrid = $3`, [id], user, ref);
    await flagRows(client, "SaleHdr", `"SaleID" = $3`, [id], user, ref);

    await client.query("COMMIT");
    res.json({ ok: true });
  } catch (err) {
    await client.query("ROLLBACK");
    next(err);
  } finally {
    client.release();
  }
}

// Edits an existing sale: reverses the old line items' effect on stock,
// replaces the header/detail/optic/payment rows with the new values, and
// re-applies the stock effect for the new items. Keeps the same SaleID and
// SaleCode - only the contents change.
async function update(req, res, next) {
  const body = req.body;
  const errors = validate(body);
  if (errors.length) return res.status(400).json({ errors });

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { id } = req.params;

    const existingRes = await client.query(`SELECT "SaleCode","BranchID" FROM "SaleHdr" WHERE "SaleID" = $1 FOR UPDATE`, [id]);
    if (existingRes.rows.length === 0) { await client.query("ROLLBACK"); return res.status(404).json({ error: "Sale not found" }); }
    const existing = existingRes.rows[0];
    if (await hasSaleReturn(client, existing.SaleCode)) {
      await client.query("ROLLBACK");
      return res.status(400).json({ error: "This sale has a sale return. Delete the sale return first." });
    }

    const saleDate = body.saleDate || localToday();
    const user = sessionUser(req);
    const salesPersonId = await salesPersonFor(client, body);
    // Before the old lines go: keeps the promotion this sale already has.
    const promo = await applyPromotion(client, body, saleDate, id);
    const totals = totalsFor(body, promo);

    const oldItemsRes = await client.query(`SELECT "StockCode","Qty" FROM "SaleDtl" WHERE "SaleHDRID" = $1`, [id]);
    for (const d of oldItemsRes.rows) {
      await changeStockBalance(client, d.StockCode, existing.BranchID, d.Qty);
      await client.query(`UPDATE "StockMaster" SET "SaleCount" = "SaleCount" - $1 WHERE "StockID" = $2`, [d.Qty, d.StockCode]);
    }

    await client.query(`DELETE FROM "SaleDtl" WHERE "SaleHDRID" = $1`, [id]);
    await client.query(`DELETE FROM "OpticSale" WHERE salehdrid = $1`, [id]);
    await client.query(`DELETE FROM "Payment" WHERE code = $1`, [existing.SaleCode]);

    await client.query(
      `UPDATE "SaleHdr" SET
        "SaleDate" = $1, "PatientID" = $2, "Discount" = $3, "Tax" = $4, "TotalAmount" = $5,
        "Paid" = $6, "LeftOver" = $7, "Note" = $8, "Status" = $9, "UpdateUser" = $10, "UpdateDate" = ${SQL_NOW},
        "BranchID" = $11, "SalesPersonID" = $12, "PromotionID" = $13
       WHERE "SaleID" = $14`,
      [saleDate, body.patientId, totals.discount, totals.tax, totals.totalAmount, totals.paid, totals.leftover,
        body.note || null, totals.status, user, body.branchId, salesPersonId, promo ? promo.promotionId : null, id]
    );

    await writeSaleContents(client, { saleId: id, saleCode: existing.SaleCode, saleDate, body, user, promo, totals });

    await client.query("COMMIT");
    const { totalAmount, paid, leftover, status } = totals;
    res.json({ saleId: Number(id), saleCode: existing.SaleCode, totalAmount, paid, leftover, status });
  } catch (err) {
    await client.query("ROLLBACK");
    if (err instanceof PromotionError) return res.status(err.status).json({ error: err.message });
    if (err instanceof SaleInputError) return res.status(400).json({ error: err.message });
    next(err);
  } finally {
    client.release();
  }
}

// Restores a deleted sale (Deleted Records screen), inside the caller's
// transaction: brings back its rows and takes its stock out again.
async function restore(client, id) {
  const saleRes = await client.query(
    `SELECT "BranchID" FROM "SaleHdr_all" WHERE "SaleID" = $1 AND "IsDeleted" FOR UPDATE`, [id]);
  if (saleRes.rows.length === 0) throw new RestoreError("Deleted sale not found", 404);
  const sale = saleRes.rows[0];

  await unflag(client, `sale:${id}`);

  const detailRes = await client.query(`SELECT "StockCode","Qty" FROM "SaleDtl" WHERE "SaleHDRID" = $1`, [id]);
  for (const d of detailRes.rows) {
    await changeStockBalance(client, d.StockCode, sale.BranchID, -d.Qty);
    await client.query(`UPDATE "StockMaster" SET "SaleCount" = "SaleCount" + $1 WHERE "StockID" = $2`, [d.Qty, d.StockCode]);
  }
}

module.exports = { list, getById, create, update, markPaid, undoPaid, markDelivered, remove, restore };
