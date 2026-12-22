// Eye-power fields shared by the Sale screen (stored on the sale's OpticSale
// row) and the customer forms (stored in PatientPrescription). ADD is one
// value for both eyes.
export const emptyPrescription = {
  sphereod: "", sphereos: "",
  cylinderod: "", cylinderos: "",
  axisod: "", axisos: "",
  prismod: "", prismos: "",
  pdmm: "",
  addpower: "",
};

export const PRESCRIPTION_FIELDS = Object.keys(emptyPrescription);

// Fills every prescription field from a saved record (nulls become "").
export function prescriptionFrom(record) {
  const out = { ...emptyPrescription };
  if (record) for (const f of PRESCRIPTION_FIELDS) out[f] = record[f] || "";
  return out;
}

export function hasPrescription(value) {
  return PRESCRIPTION_FIELDS.some((f) => String(value?.[f] || "").trim() !== "");
}
