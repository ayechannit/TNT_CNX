import "./PrescriptionFields.css";

// The eye-power inputs (see lib/prescription.js). ADD is one value for both
// eyes and sits on its own row right under the Cylinder row, as the shop asked.
export default function PrescriptionFields({ value, onChange, disabled = false }) {
  const field = (label, key, className) => (
    <label className={className}>
      {label}
      <input disabled={disabled} value={value[key] || ""} onChange={(e) => onChange({ ...value, [key]: e.target.value })} />
    </label>
  );

  return (
    <div className="optic-grid">
      {field("PD (mm)", "pdmm")}

      {field("Sphere OD", "sphereod")}
      {field("Sphere OS", "sphereos")}
      {field("Cylinder OD", "cylinderod")}
      {field("Cylinder OS", "cylinderos")}
      {field("ADD", "addpower", "optic-add")}
      {field("Axis OD", "axisod")}
      {field("Axis OS", "axisos")}
      {field("Prism OD", "prismod")}
      {field("Prism OS", "prismos")}
    </div>
  );
}
