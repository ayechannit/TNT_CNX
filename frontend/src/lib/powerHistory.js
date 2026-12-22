import { emptyPrescription } from "./prescription.js";

// Report columns (Patient Prescription / power history) -> sale power fields.
const FROM_REPORT = {
  sphereod: "SphereOD", sphereos: "SphereOS",
  cylinderod: "CylinderOD", cylinderos: "CylinderOS",
  axisod: "AxisOD", axisos: "AxisOS",
  prismod: "PrismOD", prismos: "PrismOS",
  pdmm: "PD", addpower: "AddPower",
};

// One power history line as the Sale screen's power fields ("Use" button).
export function prescriptionFromHistory(row) {
  const out = { ...emptyPrescription };
  for (const [field, col] of Object.entries(FROM_REPORT)) {
    const v = row?.[col];
    out[field] = v === null || v === undefined ? "" : String(v);
  }
  return out;
}

// The old program saved the PD box's placeholder text ("... mm") with every
// sale; treat it (and blank/whitespace) as no value.
function cleanValue(v) {
  if (v === null || v === undefined) return "";
  const s = String(v).trim();
  return /^\.*\s*mm$/i.test(s) || /^\.+$/.test(s) ? "" : s;
}

// Power history as shown on the Sale screen: values cleaned, sale numbers
// trimmed, and records with no real power left dropped.
export function cleanHistory(rows) {
  return (rows || [])
    .map((r) => {
      const out = { ...r, Source: String(r.Source || "").trim() };
      for (const col of Object.values(FROM_REPORT)) out[col] = cleanValue(r[col]);
      return out;
    })
    .filter((r) => Object.values(FROM_REPORT).some((col) => r[col] !== ""));
}
