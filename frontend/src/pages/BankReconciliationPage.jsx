import { useCallback, useEffect, useState } from "react";
import { api } from "../api/client";
import SearchableSelect from "../components/SearchableSelect";
import MessageBox from "../components/MessageBox";
import { todayStr } from "../lib/today";
import "./StockPage.css";
import "./JournalPage.css";

// Bank Reconciliation (migration 013): tick each line of the bank's book that is also
// on the bank statement. When the ticked lines add up to the statement's
// closing balance, Finish: those lines are done and leave the list. What
// stays unticked is money the bank has not shown yet (or a mistake).
// Amounts: money into the account +, out of it -.
const money = (v) => Number(v || 0).toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 });
const day = (v) => (v ? String(v).slice(0, 10) : "");
const round2 = (v) => Math.round(v * 100) / 100;

export default function BankReconciliationPage() {
  const [accounts, setAccounts] = useState([]);
  const [accountId, setAccountId] = useState("");
  const [to, setTo] = useState(todayStr());
  const [statement, setStatement] = useState("");
  const [data, setData] = useState(null);
  const [lines, setLines] = useState([]);
  const [history, setHistory] = useState([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [box, setBox] = useState(null);

  useEffect(() => {
    api.listMoneyAccountOptions()
      .then((a) => {
        setAccounts(a);
        const bank = a.find((x) => x.Kind === "BANK") || a[0];
        if (bank) setAccountId(bank.AccountID);
      })
      .catch((e) => setError(e.message));
  }, []);

  const load = useCallback(async () => {
    if (!accountId || !to) return;
    setError("");
    try {
      const [r, h] = await Promise.all([api.getBankRecon(accountId, to), api.listBankRecons(accountId)]);
      setData(r);
      setLines(r.lines);
      setHistory(h.data || []);
    } catch (e) {
      setError(e.message);
    }
  }, [accountId, to]);
  useEffect(() => {
    let live = true;
    if (accountId && to) {
      Promise.all([api.getBankRecon(accountId, to), api.listBankRecons(accountId)])
        .then(([r, h]) => {
          if (!live) return;
          setError("");
          setData(r);
          setLines(r.lines);
          setHistory(h.data || []);
        })
        .catch((e) => live && setError(e.message));
    }
    return () => { live = false; };
  }, [accountId, to]);

  // Ticked total: what the server counted, moved by the ticks made since.
  const tickedAtLoad = data ? data.lines.filter((l) => l.cleared).reduce((s, l) => s + Number(l.amount), 0) : 0;
  const tickedNow = lines.filter((l) => l.cleared).reduce((s, l) => s + Number(l.amount), 0);
  const cleared = data ? round2(Number(data.clearedBalance) - tickedAtLoad + tickedNow) : 0;
  const stmt = statement === "" ? null : Number(statement);
  const diff = stmt === null ? null : round2(stmt - cleared);

  async function tick(keys, on) {
    setLines((ls) => ls.map((l) => (keys.includes(l.key) ? { ...l, cleared: on } : l)));
    try {
      await api.setBankCleared(accountId, keys, on);
    } catch (e) {
      setError(e.message);
      load();
    }
  }

  async function finish() {
    setError("");
    setBusy(true);
    try {
      await api.finishBankRecon({ accountId, statementDate: to, statementBalance: stmt });
      setBox({ title: "Reconciled", message: `The account agrees with the statement of ${to}. The ticked lines are done.` });
      setStatement("");
      await load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function undo() {
    setBox(null);
    setBusy(true);
    try {
      await api.undoBankRecon(accountId);
      await load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  function askUndo() {
    const last = history[0];
    setBox({
      title: "Undo the last reconciliation?",
      message: `The reconciliation of ${day(last?.StatementDate)} is undone. Its lines come back to the list, still ticked.`,
      buttons: [{ label: "Undo", danger: true, onClick: undo }, { label: "Cancel", onClick: () => setBox(null) }],
    });
  }

  const accountOptions = accounts.map((a) => ({ value: a.AccountID, label: a.Name }));
  const unticked = lines.filter((l) => !l.cleared).map((l) => l.key);

  return (
    <div className="stock-page journal-page recon-page">
      <div className="stock-form journal-form">
        <h3>Bank Reconciliation</h3>
        {error && <div className="error">{error}</div>}
        <label>Bank or cash account</label>
        <SearchableSelect value={accountId} onChange={(v) => setAccountId(v ?? "")} options={accountOptions} placeholder="Account" isClearable={false} />
        <label>Statement date</label>
        <input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        <label>Closing balance on the statement</label>
        <input className="num" type="number" step="0.01" value={statement} onChange={(e) => setStatement(e.target.value)} placeholder="e.g. 125,000" />
        {data && (
          <div className="recon-summary">
            <span>Balance in the books</span><span className="num">{money(data.bookBalance)}</span>
            <span>Ticked lines</span><span className="num">{money(cleared)}</span>
            {diff !== null && (
              <>
                <span>Difference</span>
                <span className={`num ${diff === 0 ? "ok" : "off"}`}>{diff === 0 ? "0 (matches)" : money(diff)}</span>
              </>
            )}
          </div>
        )}
        <div className="button-row">
          <button className="btn-primary" onClick={finish} disabled={busy || diff !== 0}>Finish</button>
          {history.length > 0 && <button className="btn-secondary" onClick={askUndo} disabled={busy}>Undo last</button>}
        </div>
        <p className="muted">Tick each line that is on the statement. Finish works when the ticked lines add up to the statement's closing balance.</p>
        {history.length > 0 && (
          <>
            <h4>Finished</h4>
            <table>
              <thead><tr><th>Statement date</th><th className="num">Balance</th></tr></thead>
              <tbody>
                {history.slice(0, 12).map((h) => (
                  <tr key={h.ReconID}><td>{day(h.StatementDate)}</td><td className="num">{money(h.StatementBalance)}</td></tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </div>

      <div className="stock-list">
        <div className="filter-row">
          <button className="btn-secondary" onClick={() => tick(unticked, true)} disabled={unticked.length === 0}>Tick all</button>
          <span className="muted">{lines.length} lines up to {to}, {unticked.length} not ticked</span>
        </div>
        <div className="table-scroll">
          <table>
            <thead>
              <tr><th className="tick">✓</th><th>Date</th><th>What</th><th className="recon-ref">Ref</th><th className="num">Amount</th></tr>
            </thead>
            <tbody>
              {lines.map((l) => (
                <tr key={l.key} className={l.cleared ? "cleared" : ""}>
                  <td className="tick">
                    <input type="checkbox" aria-label={`Tick ${l.source} ${day(l.date)}`} checked={l.cleared} onChange={(e) => tick([l.key], e.target.checked)} />
                  </td>
                  <td>{day(l.date)}</td>
                  <td>{l.source}{l.memo ? <div className="muted">{l.memo}</div> : null}</td>
                  <td className="recon-ref">{l.ref}</td>
                  <td className={`num ${Number(l.amount) > 0 ? "in" : ""}`}>{Number(l.amount) > 0 ? "+" : ""}{money(l.amount)}</td>
                </tr>
              ))}
              {lines.length === 0 && <tr><td colSpan={5} className="muted">Nothing to tick up to this date.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
      {box && <MessageBox {...box} onClose={() => setBox(null)} />}
    </div>
  );
}
