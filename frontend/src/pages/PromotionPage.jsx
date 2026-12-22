import { useEffect, useRef, useState } from "react";
import { revealOnSmallScreen } from "../lib/revealOnSmallScreen";
import { api } from "../api/client";
import PaginationBar from "../components/PaginationBar";
import SearchBox from "../components/SearchBox";
import ItemFinder from "../components/ItemFinder";
import MessageBox from "../components/MessageBox";
import { can } from "../lib/authStorage";
import "./StockPage.css";
import "./SalePage.css";
import "./PromotionPage.css";

// Promotions (migration 010): a code the cashier types on the Sale screen. Each promotion
// runs between two dates at chosen branches and discounts chosen stock
// items, each by a percent or a fixed amount per unit. A sale using a
// promotion gets no member discount.

const emptyForm = { PromotionID: null, code: "", name: "", fromDate: "", toDate: "", note: "", branchIds: [], items: [] };
const day = (v) => (v ? String(v).slice(0, 10) : "");

export default function PromotionPage() {
  const [rows, setRows] = useState([]);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [branches, setBranches] = useState([]);
  const [form, setForm] = useState(emptyForm);
  const [mode, setMode] = useState("view"); // view | add | edit
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [box, setBox] = useState(null);

  async function load() {
    try {
      const r = await api.listEntity("promotions", { q: search, page, pageSize });
      setRows(r.data);
      setTotalPages(r.totalPages);
      setTotal(r.total);
    } catch (err) {
      setError(err.message);
    }
  }

  useEffect(() => {
    const t = setTimeout(load, 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search, page, pageSize]);

  useEffect(() => {
    api.listEntity("branches", { pageSize: 1000 }).then((r) => setBranches(r.data)).catch(() => setBranches([]));
  }, []);

  const formRef = useRef(null);

  async function selectRow(row) {
    revealOnSmallScreen(formRef.current);
    if (mode !== "view") return;
    setError("");
    try {
      const p = await api.getPromotion(row.PromotionID);
      setForm({
        PromotionID: p.PromotionID, code: p.Code, name: p.Name, fromDate: day(p.FromDate), toDate: day(p.ToDate),
        note: p.Note || "", branchIds: p.branchIds, items: p.items,
      });
    } catch (err) {
      setError(err.message);
    }
  }

  function startNew() {
    setForm({ ...emptyForm, branchIds: branches.map((b) => b.id) });
    setMode("add");
    setError("");
  }

  function cancel() {
    setForm(emptyForm);
    setMode("view");
    setError("");
  }

  function toggleBranch(id) {
    setForm((f) => ({ ...f, branchIds: f.branchIds.includes(id) ? f.branchIds.filter((b) => b !== id) : [...f.branchIds, id] }));
  }

  function addItem(stock) {
    if (form.items.some((i) => i.stockId === stock.StockID)) return;
    setForm((f) => ({
      ...f,
      items: [...f.items, { stockId: stock.StockID, StockCode: stock.StockCode, StockName: stock.StockName, sellprice: stock.sellprice, type: "PERCENT", value: "" }],
    }));
  }

  function setItem(stockId, patch) {
    setForm((f) => ({ ...f, items: f.items.map((i) => (i.stockId === stockId ? { ...i, ...patch } : i)) }));
  }

  function removeItem(stockId) {
    setForm((f) => ({ ...f, items: f.items.filter((i) => i.stockId !== stockId) }));
  }

  async function save() {
    setError("");
    setSaving(true);
    try {
      const body = {
        code: form.code, name: form.name, fromDate: form.fromDate, toDate: form.toDate, note: form.note,
        branchIds: form.branchIds,
        items: form.items.map((i) => ({ stockId: i.stockId, type: i.type, value: Number(i.value) })),
      };
      if (mode === "add") await api.createPromotion(body);
      else await api.updatePromotion(form.PromotionID, body);
      setForm(emptyForm);
      setMode("view");
      load();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  function askDelete() {
    setBox({
      title: "Delete promotion",
      message: `Delete promotion ${form.code}?\nSales already made with it keep their discount. It can be restored from Deleted Records.`,
      buttons: [
        { label: "Delete", danger: true, onClick: doDelete },
        { label: "Cancel", onClick: () => setBox(null) },
      ],
    });
  }

  async function doDelete() {
    setBox(null);
    try {
      await api.deleteEntity("promotions", form.PromotionID);
      setForm(emptyForm);
      load();
    } catch (err) {
      setBox({ title: "Can't delete", message: err.message });
    }
  }

  const readOnly = mode === "view";
  const discountText = (i) => {
    const v = Number(i.value) || 0;
    const price = Number(i.sellprice) || 0;
    const off = i.type === "PERCENT" ? Math.round((price * v) / 100) : Math.min(v, price);
    return price ? `${(price - off).toLocaleString()} each after discount` : "";
  };

  return (
    <div className="stock-page">
      <div className="stock-list">
        <div className="filter-row">
          <SearchBox placeholder="Search promotions..." value={search} onChange={(v) => { setSearch(v); setPage(1); }} />
        </div>
        <table>
          <thead>
            <tr><th>Code</th><th>Name</th><th>From</th><th>To</th></tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.PromotionID} className={form.PromotionID === r.PromotionID ? "selected" : ""} onClick={() => selectRow(r)}>
                <td>{r.Code}</td><td>{r.Name}</td><td>{day(r.FromDate)}</td><td>{day(r.ToDate)}</td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={4} className="muted">No promotions yet.</td></tr>}
          </tbody>
        </table>
        <PaginationBar page={page} totalPages={totalPages} total={total} pageSize={pageSize}
          onPageChange={setPage} onPageSizeChange={(n) => { setPageSize(n); setPage(1); }} />
      </div>

      <div className="stock-form promo-form" ref={formRef}>
        <div className="button-row">
          <button className="btn-secondary" onClick={startNew} disabled={mode !== "view"}>New</button>
          <button className="btn-secondary" onClick={() => setMode("edit")} disabled={mode !== "view" || !form.PromotionID}>Edit</button>
          <button className="btn-primary" onClick={save} disabled={readOnly || saving}>{saving ? "Saving..." : "Save"}</button>
          <button className="btn-secondary" onClick={cancel} disabled={readOnly}>Cancel</button>
          {can("DeletePromotion") && (
            <button className="btn-danger" onClick={askDelete} disabled={mode !== "view" || !form.PromotionID}>Delete</button>
          )}
        </div>

        {error && <div className="error">{error}</div>}

        <label>Promotion Code</label>
        <input disabled={readOnly} value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })} placeholder="e.g. NEWYEAR" />
        <label>Name</label>
        <input disabled={readOnly} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        <label>From Date</label>
        <input disabled={readOnly} type="date" value={form.fromDate} onChange={(e) => setForm({ ...form, fromDate: e.target.value })} />
        <label>To Date</label>
        <input disabled={readOnly} type="date" value={form.toDate} onChange={(e) => setForm({ ...form, toDate: e.target.value })} />
        <label>Note</label>
        <input disabled={readOnly} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />

        <label>Branches</label>
        <div>
          {branches.map((b) => (
            <label key={b.id} className="checkbox-label" style={{ marginRight: 14 }}>
              <input type="checkbox" disabled={readOnly} checked={form.branchIds.includes(b.id)} onChange={() => toggleBranch(b.id)} />
              {" "}{b.branchname}
            </label>
          ))}
        </div>

        <label>Items</label>
        {!readOnly && <ItemFinder onSelect={addItem} placeholder="Scan barcode or search item to add..." />}
        {/* One card per item: the name gets its own line (and wraps), so a long
            stock name can never push the discount fields out of sight. */}
        <div className="promo-items">
          {form.items.map((i) => (
            <div className="promo-item" key={i.stockId}>
              <div className="promo-item-name">
                <span className="promo-item-code">{i.StockCode}</span> {i.StockName}
              </div>
              <div className="promo-item-controls">
                <select aria-label={`Discount type for ${i.StockName}`} disabled={readOnly} value={i.type} onChange={(e) => setItem(i.stockId, { type: e.target.value })}>
                  <option value="PERCENT">% off</option>
                  <option value="AMOUNT">Amount off each</option>
                </select>
                <input aria-label={`Discount value for ${i.StockName}`} disabled={readOnly} type="number" min="0" value={i.value} onChange={(e) => setItem(i.stockId, { value: e.target.value })} />
                <span className="promo-item-after">{discountText(i)}</span>
                {!readOnly && <button className="btn-secondary" onClick={() => removeItem(i.stockId)}>Remove</button>}
              </div>
            </div>
          ))}
          {form.items.length === 0 && <p className="muted">No items.</p>}
        </div>
      </div>
      {box && <MessageBox {...box} onClose={() => setBox(null)} />}
    </div>
  );
}
