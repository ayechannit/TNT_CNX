import { useEffect, useRef, useState } from "react";
import { revealOnSmallScreen } from "../lib/revealOnSmallScreen";
import { api } from "../api/client";
import SearchableSelect from "../components/SearchableSelect";
import MessageBox from "../components/MessageBox";
import { todayStr } from "../lib/today";
import "./StockPage.css";
import "./JournalPage.css";

// Journals (Phase 7): entries the vouchers don't cover, e.g. the owner's
// capital, a loan, a correction. Debits must equal credits. A posted
// journal is never edited or deleted: Reverse it and post a new one.
const emptyLine = () => ({ accountId: "", branchId: "", debit: "", credit: "", memo: "" });
const emptyForm = () => ({ date: todayStr(), memo: "", lines: [emptyLine(), emptyLine()] });
const money = (v) => Number(v || 0).toLocaleString(undefined, { maximumFractionDigits: 2 });
const day = (v) => (v ? String(v).slice(0, 10) : "");

export default function JournalPage() {
  const [journals, setJournals] = useState([]);
  const [accounts, setAccounts] = useState([]);
  const [branches, setBranches] = useState([]);
  const [selected, setSelected] = useState(null);
  const [form, setForm] = useState(null);
  const [reverseDate, setReverseDate] = useState(todayStr());
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [box, setBox] = useState(null);
  const formRef = useRef(null);

  async function load() {
    try {
      setJournals((await api.listJournals()).data || []);
    } catch (e) {
      setError(e.message);
    }
  }
  useEffect(() => {
    api.listJournals().then((r) => setJournals(r.data || [])).catch((e) => setError(e.message));
    api.listGlAccountOptions().then(setAccounts).catch(() => setAccounts([]));
    api.listEntity("branches", { pageSize: 200 }).then((r) => setBranches(r.data || [])).catch(() => setBranches([]));
  }, []);

  const accountName = (id) => {
    const a = accounts.find((x) => String(x.AccountID) === String(id));
    return a ? `${a.Code} ${a.Name}` : "";
  };
  const branchName = (id) => branches.find((b) => String(b.id) === String(id))?.branchname || "";
  const accountOptions = accounts.filter((a) => a.IsActive).map((a) => ({ value: a.AccountID, label: `${a.Code} ${a.Name}` }));
  const branchOptions = [{ value: "", label: "No branch" }, ...branches.map((b) => ({ value: b.id, label: b.branchname }))];
  const controlKeys = new Set(["AR", "AP", "INVENTORY"]);

  function startNew() {
    setSelected(null);
    setForm(emptyForm());
    setError("");
    revealOnSmallScreen(formRef.current);
  }
  function pick(j) {
    if (form) return;
    setSelected(j);
    setError("");
    setReverseDate(todayStr());
    revealOnSmallScreen(formRef.current);
  }
  function setLine(i, key, value) {
    setForm((f) => {
      const lines = f.lines.map((l, k) => (k === i ? { ...l, [key]: value } : l));
      // A line is a debit or a credit: typing one clears the other.
      if (key === "debit" && value !== "") lines[i].credit = "";
      if (key === "credit" && value !== "") lines[i].debit = "";
      return { ...f, lines };
    });
  }
  const totalDr = form ? form.lines.reduce((s, l) => s + Number(l.debit || 0), 0) : 0;
  const totalCr = form ? form.lines.reduce((s, l) => s + Number(l.credit || 0), 0) : 0;
  const usesControl = form && form.lines.some((l) => controlKeys.has(accounts.find((a) => String(a.AccountID) === String(l.accountId))?.SystemKey));

  async function post() {
    setError("");
    setBusy(true);
    try {
      const lines = form.lines.filter((l) => l.accountId).map((l) => ({
        accountId: Number(l.accountId), branchId: l.branchId === "" ? null : Number(l.branchId),
        debit: Number(l.debit || 0), credit: Number(l.credit || 0), memo: l.memo,
      }));
      const r = await api.postJournal({ date: form.date, memo: form.memo, lines });
      setForm(null);
      setBox({ title: "Posted", message: `Journal ${r.journalNo} posted.` });
      await load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function reverse() {
    setError("");
    setBusy(true);
    try {
      const r = await api.reverseJournal(selected.JournalID, reverseDate);
      setSelected(null);
      setBox({ title: "Reversed", message: `Reversal ${r.journalNo} posted.` });
      await load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  const total = (j) => (j.lines || []).reduce((s, l) => s + Number(l.Debit || 0), 0);

  return (
    <div className="stock-page journal-page">
      <div className="stock-list">
        <div className="filter-row">
          <button className="btn-primary" onClick={startNew} disabled={Boolean(form)}>New journal</button>
        </div>
        <div className="table-scroll">
          <table>
            <thead><tr><th>No</th><th>Date</th><th>Memo</th><th className="num">Amount</th></tr></thead>
            <tbody>
              {journals.map((j) => (
                <tr key={j.JournalID} className={selected?.JournalID === j.JournalID ? "selected" : ""} onClick={() => pick(j)}>
                  <td>{j.JournalNo}</td><td>{day(j.JournalDate)}</td>
                  <td>{j.Memo}{j.ReversedBy ? " (reversed)" : ""}</td>
                  <td className="num">{money(total(j))}</td>
                </tr>
              ))}
              {journals.length === 0 && <tr><td colSpan={4} className="muted">No journals yet. Sales, purchases, expenses and payments go into the books by themselves; use a journal only for anything else.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>

      <div className="stock-form journal-form" ref={formRef}>
        {error && <div className="error">{error}</div>}
        {form && (
          <>
            <h3>New journal</h3>
            <label>Date</label>
            <input type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />
            <label>Memo</label>
            <input value={form.memo} onChange={(e) => setForm({ ...form, memo: e.target.value })} placeholder="e.g. Owner put in capital" />
            <div className="journal-lines">
              {form.lines.map((l, i) => (
                <div className="journal-line" key={i}>
                  <div className="journal-line-account">
                    <SearchableSelect value={l.accountId} onChange={(v) => setLine(i, "accountId", v)} options={accountOptions} placeholder="Account" />
                  </div>
                  <div className="journal-line-branch">
                    <SearchableSelect value={l.branchId} onChange={(v) => setLine(i, "branchId", v ?? "")} options={branchOptions} placeholder="Branch" />
                  </div>
                  <input className="num" type="number" min="0" step="0.01" placeholder="Debit" value={l.debit} onChange={(e) => setLine(i, "debit", e.target.value)} />
                  <input className="num" type="number" min="0" step="0.01" placeholder="Credit" value={l.credit} onChange={(e) => setLine(i, "credit", e.target.value)} />
                  <input className="journal-line-memo" placeholder="Line note" value={l.memo} onChange={(e) => setLine(i, "memo", e.target.value)} />
                  <button className="btn-secondary" aria-label="Remove line" disabled={form.lines.length <= 2}
                    onClick={() => setForm({ ...form, lines: form.lines.filter((_, k) => k !== i) })}>✕</button>
                </div>
              ))}
            </div>
            <button className="btn-secondary" onClick={() => setForm({ ...form, lines: [...form.lines, emptyLine()] })}>Add line</button>
            <div className={`journal-totals ${totalDr === totalCr && totalDr > 0 ? "ok" : "off"}`}>
              Debits {money(totalDr)} · Credits {money(totalCr)}
              {totalDr !== totalCr && <> · Difference {money(Math.abs(totalDr - totalCr))}</>}
            </div>
            {usesControl && <p className="muted">Note: Receivable, Payable and Inventory are kept by the vouchers. Change them by journal only to correct the books.</p>}
            <div className="button-row">
              <button className="btn-primary" onClick={post} disabled={busy || totalDr !== totalCr || totalDr <= 0}>{busy ? "Posting…" : "Post journal"}</button>
              <button className="btn-secondary" onClick={() => { setForm(null); setError(""); }} disabled={busy}>Cancel</button>
            </div>
          </>
        )}
        {!form && selected && (
          <>
            <h3>{selected.JournalNo} · {day(selected.JournalDate)}</h3>
            {selected.Memo && <p>{selected.Memo}</p>}
            <div className="table-scroll">
              <table>
                <thead><tr><th>Account</th><th>Branch</th><th className="num">Debit</th><th className="num">Credit</th></tr></thead>
                <tbody>
                  {(selected.lines || []).map((l) => (
                    <tr key={l.LineID}>
                      <td>{accountName(l.AccountID)}{l.Memo ? <div className="muted">{l.Memo}</div> : null}</td>
                      <td>{branchName(l.BranchID)}</td>
                      <td className="num">{Number(l.Debit) ? money(l.Debit) : ""}</td>
                      <td className="num">{Number(l.Credit) ? money(l.Credit) : ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="muted">By {selected.CreateUser} on {String(selected.CreateDate || "").slice(0, 16).replace("T", " ")}</p>
            {selected.Kind === "MANUAL" && !selected.ReversedBy && (
              <>
                <label>Reverse on</label>
                <input type="date" value={reverseDate} onChange={(e) => setReverseDate(e.target.value)} />
                <div className="button-row">
                  <button className="btn-danger" onClick={reverse} disabled={busy}>Reverse this journal</button>
                </div>
              </>
            )}
            {selected.ReversedBy && <p className="muted">Reversed by JV-{selected.ReversedBy}.</p>}
            {selected.Kind === "REVERSAL" && <p className="muted">This reverses JV-{selected.ReversalOf}.</p>}
          </>
        )}
        {!form && !selected && <p className="muted">Choose a journal to see its lines, or press New journal.</p>}
      </div>
      {box && <MessageBox {...box} onClose={() => setBox(null)} />}
    </div>
  );
}
