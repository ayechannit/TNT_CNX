import { useEffect, useState } from "react";
import { api } from "../api/client";
import SearchableSelect from "../components/SearchableSelect";
import MessageBox from "../components/MessageBox";
import "./StockPage.css";
import "./JournalPage.css";

// Opening Balances (migration 013): the day the official books start and what the
// shop had and owed on that day. Every voucher before the start date is
// left out of the books; this one entry stands in for them. Whatever does
// not balance goes to Opening Balance Equity.
const money = (v) => Number(v || 0).toLocaleString(undefined, { maximumFractionDigits: 2 });
const day = (v) => (v ? String(v).slice(0, 10) : "");
const emptyLine = () => ({ accountId: "", branchId: "", debit: "", credit: "" });
const BS_TYPES = new Set(["ASSET", "LIABILITY", "EQUITY"]);
// The saved lines, less the balancing Opening Balance Equity line (it is worked out again on save).
function toLines(r, accounts) {
  const oe = new Set(accounts.filter((a) => a.SystemKey === "OPENING_EQUITY").map((a) => String(a.AccountID)));
  return r.lines.filter((l) => !oe.has(String(l.accountId))).map((l) => ({
    accountId: l.accountId, branchId: l.branchId ?? "", debit: l.debit || "", credit: l.credit || "",
  }));
}

export default function OpeningBalancePage() {
  const [accounts, setAccounts] = useState([]);
  const [branches, setBranches] = useState([]);
  const [saved, setSaved] = useState(null);
  const [date, setDate] = useState("");
  const [lines, setLines] = useState([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [box, setBox] = useState(null);

  function show(r, acc = accounts) {
    setSaved(r);
    setDate(day(r.booksStartDate));
    setLines(toLines(r, acc));
  }

  useEffect(() => {
    Promise.all([api.listGlAccountOptions(), api.getOpeningBalances()])
      .then(([acc, r]) => {
        setAccounts(acc);
        show(r, acc);
      })
      .catch((e) => setError(e.message));
    api.listEntity("branches", { pageSize: 200 }).then((r) => setBranches(r.data || [])).catch(() => setBranches([]));
  }, []);

  const accountOptions = accounts
    .filter((a) => a.IsActive && BS_TYPES.has(a.Type) && a.SystemKey !== "OPENING_EQUITY")
    .map((a) => ({ value: a.AccountID, label: `${a.Code} ${a.Name}` }));
  const branchOptions = [{ value: "", label: "No branch" }, ...branches.map((b) => ({ value: b.id, label: b.branchname }))];
  const totalDr = lines.reduce((s, l) => s + (Number(l.debit) || 0), 0);
  const totalCr = lines.reduce((s, l) => s + (Number(l.credit) || 0), 0);
  const diff = Math.round((totalDr - totalCr) * 100) / 100;
  // A line holds a debit or a credit: typing one clears the other.
  const other = { debit: "credit", credit: "debit" };
  const setLine = (i, k, v) => setLines(lines.map((l, j) => (j !== i ? l : other[k] && v !== "" ? { ...l, [k]: v, [other[k]]: "" } : { ...l, [k]: v })));

  async function fill() {
    setBox(null);
    if (!date) return setError("Choose the day the books start first.");
    setError("");
    setBusy(true);
    try {
      const r = await api.suggestOpeningBalances(date);
      setLines(r.data.map((x) => ({ accountId: x.accountId, branchId: x.branchId ?? "", debit: Number(x.debit) || "", credit: Number(x.credit) || "" })));
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  function askFill() {
    if (lines.length === 0) return fill();
    setBox({
      title: "Replace the lines?",
      message: "The lines below will be replaced by the system's balances on the day before the start date.",
      buttons: [{ label: "Replace", primary: true, onClick: fill }, { label: "Cancel", onClick: () => setBox(null) }],
    });
  }

  async function save() {
    setError("");
    setBusy(true);
    try {
      const r = await api.saveOpeningBalances({ date, lines });
      show(await api.getOpeningBalances());
      setBox({
        title: "Saved",
        message: `The books now start on ${date}.` + (Number(r.difference) ? ` The difference of ${money(Math.abs(r.difference))} went to Opening Balance Equity.` : ""),
      });
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setBox(null);
    setError("");
    setBusy(true);
    try {
      await api.clearOpeningBalances();
      show(await api.getOpeningBalances());
      setBox({ title: "Removed", message: "The opening balances are removed. The books run from the first voucher again." });
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  function askRemove() {
    setBox({
      title: "Remove the opening balances?",
      message: "The books will run from the very first voucher again, as before.",
      buttons: [{ label: "Remove", danger: true, onClick: remove }, { label: "Cancel", onClick: () => setBox(null) }],
    });
  }

  return (
    <div className="stock-page journal-page opening-page">
      <div className="stock-form journal-form">
        <h3>Opening Balances</h3>
        {error && <div className="error">{error}</div>}
        <p className="muted">
          {saved?.booksStartDate
            ? <>The books start on <b>{day(saved.booksStartDate)}</b> ({saved.journalNo}). Vouchers before that day are not in the books.</>
            : <>No start date yet: the books run from the very first voucher.</>}
        </p>
        <label>Books start on</label>
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        <button className="btn-secondary" onClick={askFill} disabled={busy || !date}>Fill from the system</button>
        <p className="muted">Fills in each account's balance on the day before, from the vouchers. Then change the figures to the accountant's.</p>
        <div className="journal-totals">
          Debits {money(totalDr)} · Credits {money(totalCr)}
          {diff !== 0 && <div className="muted">Difference {money(Math.abs(diff))} goes to Opening Balance Equity.</div>}
        </div>
        <div className="button-row">
          <button className="btn-primary" onClick={save} disabled={busy || !date}>{busy ? "Saving…" : "Save opening balances"}</button>
          {saved?.booksStartDate && <button className="btn-danger" onClick={askRemove} disabled={busy}>Remove</button>}
        </div>
      </div>

      <div className="stock-list">
        <h3>Balances on the start date</h3>
        <p className="muted">Cash and bank, stock value, what customers owe, what the shop owes suppliers, equipment, loans and the owner's capital.</p>
        <div className="journal-lines">
          {lines.map((l, i) => (
            <div className="journal-line" key={i}>
              <div className="journal-line-account">
                <SearchableSelect value={l.accountId} onChange={(v) => setLine(i, "accountId", v ?? "")} options={accountOptions} placeholder="Account" />
              </div>
              <div className="journal-line-branch">
                <SearchableSelect value={l.branchId} onChange={(v) => setLine(i, "branchId", v ?? "")} options={branchOptions} placeholder="Branch" />
              </div>
              <input className="num" type="number" min="0" step="0.01" placeholder="Debit" aria-label="Debit" value={l.debit} onChange={(e) => setLine(i, "debit", e.target.value)} />
              <input className="num" type="number" min="0" step="0.01" placeholder="Credit" aria-label="Credit" value={l.credit} onChange={(e) => setLine(i, "credit", e.target.value)} />
              <button className="btn-secondary" aria-label="Remove line" onClick={() => setLines(lines.filter((_, k) => k !== i))}>✕</button>
            </div>
          ))}
          {lines.length === 0 && <p className="muted">No lines. Choose the start date and press Fill from the system, or add lines yourself.</p>}
        </div>
        <button className="btn-secondary" onClick={() => setLines([...lines, emptyLine()])}>Add line</button>
      </div>
      {box && <MessageBox {...box} onClose={() => setBox(null)} />}
    </div>
  );
}
