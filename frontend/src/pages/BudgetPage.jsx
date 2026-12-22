import { useEffect, useState } from "react";
import { api } from "../api/client";
import MessageBox from "../components/MessageBox";
import "./StockPage.css";
import "./JournalPage.css";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const zero = () => Array(12).fill("");

// Budgets (Phase 7): a monthly amount per income / expense account for a
// calendar year, for the whole shop or one branch. Compared with the books
// in the Budget vs Actual report.
export default function BudgetPage() {
  const [year, setYear] = useState(new Date().getFullYear());
  const [branchId, setBranchId] = useState("");
  const [branches, setBranches] = useState([]);
  const [accounts, setAccounts] = useState([]);
  const [grid, setGrid] = useState({});
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [box, setBox] = useState(null);

  useEffect(() => {
    api.listEntity("branches", { pageSize: 200 }).then((r) => setBranches(r.data || [])).catch(() => setBranches([]));
    api.listGlAccountOptions()
      .then((a) => setAccounts(a.filter((x) => x.IsActive && ["INCOME", "COST_OF_SALES", "EXPENSE"].includes(x.Type))))
      .catch((e) => setError(e.message));
  }, []);

  useEffect(() => {
    if (!(Number(year) > 1999)) return;
    api.getBudget(year, branchId)
      .then((r) => setError("") || setGrid(Object.fromEntries((r.data || []).map((x) => [x.accountId, x.months.map((m) => (m ? String(m) : ""))]))))
      .catch((e) => setError(e.message));
  }, [year, branchId]);

  const row = (id) => grid[id] || zero();
  function setCell(id, m, v) {
    setGrid((g) => ({ ...g, [id]: row(id).map((x, k) => (k === m ? v : x)) }));
  }
  function fillAcross(id) {
    const first = row(id)[0];
    setGrid((g) => ({ ...g, [id]: Array(12).fill(first) }));
  }
  const yearTotal = (id) => row(id).reduce((s, v) => s + Number(v || 0), 0);

  async function save() {
    setError("");
    setSaving(true);
    try {
      await api.saveBudget({ year: Number(year), branchId: branchId || null, rows: accounts.map((a) => ({ accountId: a.AccountID, months: row(a.AccountID).map((v) => Number(v || 0)) })) });
      setBox({ title: "Saved", message: `Budget for ${year} saved.` });
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="stock-page budget-page">
      <div className="stock-list" style={{ flex: 1 }}>
        <div className="filter-row">
          <label>Year <input type="number" value={year} onChange={(e) => setYear(e.target.value)} style={{ width: 90 }} /></label>
          <label>Branch{" "}
            <select value={branchId} onChange={(e) => setBranchId(e.target.value)}>
              <option value="">Whole shop</option>
              {branches.map((b) => <option key={b.id} value={b.id}>{b.branchname}</option>)}
            </select>
          </label>
          <button className="btn-primary" onClick={save} disabled={saving}>{saving ? "Saving…" : "Save budget"}</button>
        </div>
        {error && <div className="error">{error}</div>}
        <p className="muted">Type the first month and press »» to copy it to every month.</p>
        <div className="table-scroll">
          <table className="budget-grid">
            <thead><tr><th>Account</th>{MONTHS.map((m) => <th key={m} className="num">{m}</th>)}<th className="num">Year</th></tr></thead>
            <tbody>
              {accounts.map((a) => (
                <tr key={a.AccountID}>
                  <td>{a.Code} {a.Name} <button className="btn-secondary" title="Copy January to every month" onClick={() => fillAcross(a.AccountID)}>»»</button></td>
                  {MONTHS.map((m, k) => (
                    <td key={m}><input type="number" min="0" value={row(a.AccountID)[k]} onChange={(e) => setCell(a.AccountID, k, e.target.value)} aria-label={`${a.Name} ${m}`} /></td>
                  ))}
                  <td className="num">{yearTotal(a.AccountID).toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      {box && <MessageBox {...box} onClose={() => setBox(null)} />}
    </div>
  );
}
