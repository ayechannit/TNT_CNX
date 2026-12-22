import { useState } from "react";
import { api } from "../api/client";
import DuplicateWarning from "./DuplicateWarning";
import PrescriptionFields from "./PrescriptionFields";
import { emptyPrescription } from "../lib/prescription";
import "./SaleDetailModal.css";

function generateMemberId() {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  let out = "";
  for (let i = 0; i < 8; i++) out += chars[Math.floor(Math.random() * chars.length)];
  return out;
}

/**
 * Quick "new customer" form used from the Sale screen when a search for an
 * existing customer comes up empty. Mirrors CustomerPage's fields, but
 * returns the created customer directly instead of navigating away.
 */
export default function AddCustomerModal({ initialName = "", onClose, onCreated }) {
  const [name, setName] = useState(initialName);
  const [age, setAge] = useState("");
  const [phone, setPhone] = useState("");
  const [isMember, setIsMember] = useState(false);
  const [memberID, setMemberID] = useState("");
  const [prescription, setPrescription] = useState(emptyPrescription);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [duplicates, setDuplicates] = useState(null);

  function toggleMember(checked) {
    setIsMember(checked);
    if (checked && !memberID) setMemberID(generateMemberId());
  }

  async function save() {
    setError("");
    if (!name.trim()) { setError("Please enter the customer's name."); return; }
    // Warn when another customer already has this phone number; staff can
    // pick that customer instead of creating a duplicate.
    if (phone) {
      try {
        const { matches } = await api.findCustomerDuplicates({ phone });
        if (matches.length) { setDuplicates(matches); return; }
      } catch (err) {
        setError(err.message);
        return;
      }
    }
    await doSave();
  }

  async function doSave() {
    setDuplicates(null);
    setSaving(true);
    try {
      const body = {
        PatientName: name.trim(),
        Age: age || null,
        PhoneNo: phone || null,
        memberID: isMember ? memberID : null,
        // Saved with the customer (migration 008); shows in the Sale
        // screen's power history as "Registration".
        prescription,
      };
      const result = await api.createEntity("customers", body);
      onCreated({ PatientID: result.PatientID, PatientName: body.PatientName, PhoneNo: body.PhoneNo, Age: body.Age, memberID: body.memberID });
    } catch (err) {
      setError(err.message);
      setSaving(false);
    }
  }

  return (
    <>
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-box" style={{ width: 560 }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>New Customer</h2>
          <button className="modal-close" onClick={onClose}>&#10005;</button>
        </div>

        {error && <div className="error">{error}</div>}

        <div className="summary-field">
          <label>Customer Name</label>
          <input autoFocus value={name} onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && save()} />
        </div>
        <div className="summary-field">
          <label>Age</label>
          <input value={age} onChange={(e) => setAge(e.target.value)} />
        </div>
        <div className="summary-field">
          <label>Phone No</label>
          <input value={phone} onChange={(e) => setPhone(e.target.value)} />
        </div>

        <div className="member-toggle">
          <label className="switch">
            <input type="checkbox" checked={isMember} onChange={(e) => toggleMember(e.target.checked)} />
            <span className="switch-slider" />
          </label>
          <span className="member-toggle-label">Member</span>
          {isMember && <span className="member-id-badge">{memberID}</span>}
        </div>

        <div className="summary-field">
          <label>Eye Power (optional)</label>
          <PrescriptionFields value={prescription} onChange={setPrescription} />
        </div>

        <div className="button-row">
          <button className="btn-secondary" onClick={onClose}>Cancel</button>
          <button className="btn-primary" onClick={save} disabled={saving}>
            {saving ? "Saving..." : "Save Customer"}
          </button>
        </div>
      </div>
    </div>
      {duplicates && (
        <DuplicateWarning
          title="Possible duplicate customer"
          intro={`These customers already have the phone number ${phone}:`}
          matches={duplicates}
          describe={(m) => [m.PatientName, m.PhoneNo, m.memberID && `Member ${m.memberID}`].filter(Boolean).join(" · ")}
          onUse={(m) => onCreated({ ...m })}
          onSaveAnyway={doSave}
          onCancel={() => setDuplicates(null)}
        />
      )}
    </>
  );
}
