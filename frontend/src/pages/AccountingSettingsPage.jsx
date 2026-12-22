import { useEffect, useState } from "react";
import { api } from "../api/client";
import MessageBox from "../components/MessageBox";
import "./StockPage.css";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

// Accounting Settings (Phase 7): fiscal year, income tax rate, lock date.
export default function AccountingSettingsPage() {
  const [form, setForm] = useState(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [box, setBox] = useState(null);

  useEffect(() => {
    api.getAccountingSettings()
      .then((s) => setForm({ FiscalYearStartMonth: s.FiscalYearStartMonth, IncomeTaxRate: s.IncomeTaxRate, LockDate: s.LockDate ? String(s.LockDate).slice(0, 10) : "", LockAllVouchers: s.LockAllVouchers !== false }))
      .catch((e) => setError(e.message));
  }, []);

  async function save() {
    setError("");
    setSaving(true);
    try {
      await api.saveAccountingSettings(form);
      setBox({ title: "Saved", message: "Accounting settings saved." });
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  }

  if (!form) return <div className="stock-page">{error ? <div className="error">{error}</div> : <div className="page-loading">Loading…</div>}</div>;
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  return (
    <div className="stock-page accounting-settings">
      <div className="stock-form">
        <h3>Accounting Settings</h3>
        {error && <div className="error">{error}</div>}
        <label>Fiscal year starts in</label>
        <select value={form.FiscalYearStartMonth} onChange={set("FiscalYearStartMonth")}>
          {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
        </select>
        <label>Income tax rate (%)</label>
        <input type="number" min="0" max="100" step="0.01" value={form.IncomeTaxRate} onChange={set("IncomeTaxRate")} />
        <label>Lock the books up to (blank = not locked)</label>
        <input type="date" value={form.LockDate} onChange={set("LockDate")} />
        <label className="checkbox-label">
          <input type="checkbox" checked={form.LockAllVouchers} onChange={(e) => setForm({ ...form, LockAllVouchers: e.target.checked })} />
          {" "}Also lock sales, purchases, returns, expenses, payments, transfers and stock counts
        </label>
        <p className="muted">
          Nothing dated on or before the lock date can be added, changed or deleted: journals and fixed assets always,
          the other vouchers when the box is ticked. A customer paying an old bill today still works. Lock a month once the accountant has checked it.
        </p>
        <div className="button-row">
          <button className="btn-primary" onClick={save} disabled={saving}>{saving ? "Saving…" : "Save"}</button>
        </div>
      </div>
      {box && <MessageBox {...box} onClose={() => setBox(null)} />}
    </div>
  );
}
