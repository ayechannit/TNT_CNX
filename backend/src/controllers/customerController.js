const pool = require("../db/pool");
const { SQL_NOW } = require("../lib/localTime");
const { sessionUser } = require("../lib/softDelete");
const { FIELDS, savePrescription, HISTORY_SQL } = require("../lib/prescription");

// Customer create/edit save the customer row and their eye power
// ("PatientPrescription", migration 008) in one transaction. Body: the
// PatientMaster columns plus an optional `prescription` object
// (sphereod..prismos, pdmm, addpower). Leaving `prescription` out keeps any
// saved one; an all-empty one removes it. List/get/delete stay generic
// (routes/customer.js).

const COLUMNS = ["PatientName", "Age", "PhoneNo", "memberID"];
const valuesOf = (body) => COLUMNS.map((c) => (body[c] === undefined ? null : body[c]));

async function create(req, res, next) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query(
      `INSERT INTO "PatientMaster" ("PatientName","Age","PhoneNo","memberID") VALUES ($1,$2,$3,$4) RETURNING "PatientID"`,
      valuesOf(req.body)
    );
    const id = rows[0].PatientID;
    await savePrescription(client, id, req.body.prescription, sessionUser(req));
    await client.query("COMMIT");
    res.status(201).json({ PatientID: id });
  } catch (err) {
    await client.query("ROLLBACK");
    next(err);
  } finally {
    client.release();
  }
}

async function update(req, res, next) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rowCount } = await client.query(
      `UPDATE "PatientMaster" SET "PatientName" = $1, "Age" = $2, "PhoneNo" = $3, "memberID" = $4
        WHERE "PatientID" = $5 AND NOT "IsDeleted"`,
      [...valuesOf(req.body), req.params.id]
    );
    if (rowCount === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Not found" });
    }
    await savePrescription(client, req.params.id, req.body.prescription, sessionUser(req));
    await client.query("COMMIT");
    res.json({ ok: true });
  } catch (err) {
    await client.query("ROLLBACK");
    next(err);
  } finally {
    client.release();
  }
}

// GET /:id/prescription - the customer's saved eye power, or null.
async function getPrescription(req, res, next) {
  try {
    const { rows } = await pool.query(
      `SELECT ${FIELDS.join(", ")} FROM "PatientPrescription" WHERE patientid = $1`, [req.params.id]);
    res.json(rows[0] || null);
  } catch (err) {
    next(err);
  }
}

// GET /:id/power-history - shown on the Sale screen when a customer is
// chosen. Same query as the Patient Prescription report, so both agree.
async function getPowerHistory(req, res, next) {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: "Invalid customer id" });
    const { rows } = await pool.query(HISTORY_SQL, [id]);
    res.json({ rows });
  } catch (err) {
    next(err);
  }
}

// POST /:id/merge/:duplicateId - "Combine duplicate record" (legacy
// CombinePatient; MDY 0007/0015/0016). Moves the duplicate's sales and sale
// returns - deleted ones too, so a later restore shows the right customer -
// onto the kept customer, keeps the kept customer's own eye power (taking the
// duplicate's only if there is none), then deletes the duplicate (restorable
// from Deleted Records; its sales stay on the kept customer).
async function merge(req, res, next) {
  const keepId = Number(req.params.id);
  const dupId = Number(req.params.duplicateId);
  if (!keepId || !dupId) return res.status(400).json({ error: "Invalid customer id" });
  if (keepId === dupId) return res.status(400).json({ error: "Cannot merge a customer into itself" });

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const found = await client.query(
      `SELECT "PatientID" FROM "PatientMaster" WHERE "PatientID" = ANY($1::int[]) AND NOT "IsDeleted" FOR UPDATE`,
      [[keepId, dupId]]
    );
    const ids = new Set(found.rows.map((r) => r.PatientID));
    if (!ids.has(keepId) || !ids.has(dupId)) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: ids.has(keepId) ? "Duplicate customer not found" : "Customer to keep not found" });
    }

    const sales = await client.query(`UPDATE "SaleHdr_all" SET "PatientID" = $1 WHERE "PatientID" = $2`, [keepId, dupId]);
    const returns = await client.query(`UPDATE "SaleReturnHDR_all" SET "PatientID" = $1 WHERE "PatientID" = $2`, [keepId, dupId]);

    const keepRx = await client.query(`SELECT 1 FROM "PatientPrescription" WHERE patientid = $1`, [keepId]);
    if (keepRx.rows.length) {
      await client.query(`DELETE FROM "PatientPrescription" WHERE patientid = $1`, [dupId]);
    } else {
      await client.query(`UPDATE "PatientPrescription" SET patientid = $1 WHERE patientid = $2`, [keepId, dupId]);
    }

    await client.query(
      `UPDATE "PatientMaster" SET "IsDeleted" = true, "DeletedBy" = $2, "DeletedDate" = ${SQL_NOW} WHERE "PatientID" = $1`,
      [dupId, `${sessionUser(req)} (merge)`]
    );
    await client.query("COMMIT");
    res.json({ ok: true, salesMoved: sales.rowCount, returnsMoved: returns.rowCount });
  } catch (err) {
    await client.query("ROLLBACK");
    next(err);
  } finally {
    client.release();
  }
}

module.exports = { create, update, getPrescription, getPowerHistory, merge };
