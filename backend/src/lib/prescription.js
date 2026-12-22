const { SQL_NOW } = require("./localTime");

// Customer eye power (migration 008; MDY 0015 / 0032).

const FIELDS = ["sphereod", "sphereos", "cylinderod", "cylinderos", "axisod", "axisos", "prismod", "prismos", "pdmm", "addpower"];

const clean = (v) => {
  const s = v === null || v === undefined ? "" : String(v).trim();
  return s === "" ? null : s;
};

// Saves a customer's prescription inside the caller's transaction.
// rx undefined/null = leave any saved one alone; an all-empty rx removes it.
async function savePrescription(client, patientId, rx, user) {
  if (rx === undefined || rx === null) return;
  const values = FIELDS.map((f) => clean(rx[f]));
  if (values.every((v) => v === null)) {
    await client.query(`DELETE FROM "PatientPrescription" WHERE patientid = $1`, [patientId]);
    return;
  }
  const cols = FIELDS.join(", ");
  const params = FIELDS.map((_, i) => `$${i + 2}`).join(", ");
  const updates = FIELDS.map((f) => `${f} = EXCLUDED.${f}`).join(", ");
  await client.query(
    `INSERT INTO "PatientPrescription" (patientid, ${cols}, createuser, createdate, updateuser, updatedate)
     VALUES ($1, ${params}, $${FIELDS.length + 2}, ${SQL_NOW}, $${FIELDS.length + 2}, ${SQL_NOW})
     ON CONFLICT (patientid) DO UPDATE SET ${updates}, updateuser = EXCLUDED.updateuser, updatedate = EXCLUDED.updatedate`,
    [patientId, ...values, user]
  );
}

// A customer's eye power over time, newest first: the power saved on the
// customer ("Registration") and every one of their sales (a sale without
// power says so, so no sale seems to be missing). The customer's other
// records with the same name and phone count as the same person - old data
// has many duplicates. $1 = PatientID. Used by the Sale screen's power
// history and the Patient Prescription report.
const HISTORY_SQL = `
  WITH me AS (
    SELECT lower(btrim("PatientName")) AS n, regexp_replace(COALESCE("PhoneNo", ''), '\\D', '', 'g') AS ph
      FROM "PatientMaster" WHERE "PatientID" = $1
  ), ids AS (
    SELECT $1::int AS id
    UNION
    SELECT pm."PatientID" FROM "PatientMaster" pm, me
     WHERE me.ph <> '' AND lower(btrim(pm."PatientName")) = me.n
       AND regexp_replace(COALESCE(pm."PhoneNo", ''), '\\D', '', 'g') = me.ph
  )
  SELECT "Date", "Source", "SphereOD", "SphereOS", "CylinderOD", "CylinderOS", "AxisOD", "AxisOS",
         "PrismOD", "PrismOS", "PD", "AddPower"
    FROM (
      SELECT COALESCE(pp.updatedate, pp.createdate) AS sort, 0 AS sort2,
             to_char(COALESCE(pp.updatedate, pp.createdate)::date, 'YYYY-MM-DD') AS "Date", 'Registration' AS "Source",
             pp.sphereod AS "SphereOD", pp.sphereos AS "SphereOS", pp.cylinderod AS "CylinderOD", pp.cylinderos AS "CylinderOS",
             pp.axisod AS "AxisOD", pp.axisos AS "AxisOS", pp.prismod AS "PrismOD", pp.prismos AS "PrismOS",
             pp.pdmm AS "PD", pp.addpower AS "AddPower"
        FROM "PatientPrescription" pp WHERE pp.patientid IN (SELECT id FROM ids)
      UNION ALL
      SELECT h."SaleDate"::timestamp, h."SaleID", to_char(h."SaleDate"::date, 'YYYY-MM-DD'),
             'Sale ' || btrim(h."SaleCode") ||
               CASE WHEN concat_ws('', o.sphereod, o.sphereos, o.cylinderod, o.cylinderos, o.axisod, o.axisos,
                                   o.prismod, o.prismos, o.pdmm, o.addpower) = '' THEN ' (no power entered)' ELSE '' END,
             o.sphereod, o.sphereos, o.cylinderod, o.cylinderos, o.axisod, o.axisos, o.prismod, o.prismos, o.pdmm, o.addpower
        FROM "SaleHdr" h LEFT JOIN "OpticSale" o ON o.salehdrid = h."SaleID"
       WHERE h."PatientID" IN (SELECT id FROM ids)
    ) t
   ORDER BY sort DESC, sort2 DESC`;

module.exports = { FIELDS, savePrescription, HISTORY_SQL };
