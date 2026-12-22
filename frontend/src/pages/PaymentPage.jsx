import { useEffect, useState } from "react";
import { api } from "../api/client";
import SearchableSelect from "../components/SearchableSelect";
import SearchBox from "../components/SearchBox";
import PaginationBar from "../components/PaginationBar";
import LoadingOverlay from "../components/LoadingOverlay";
import "./StockPage.css";
import "./SalePage.css";

// Every value Payment.tablename is actually written with - see the
// INSERT INTO "Payment" calls in the backend controllers. Read-only ledger:
// Payment rows are always a side effect of a Sale/Purchase/Return/Transfer
// action, never created/edited/deleted directly.
const TABLENAME_OPTIONS = [
  { value: "", label: "All types" },
  { value: "SALE", label: "Sale" },
  { value: "SALEDEBIT", label: "Sale Debit (Leftover)" },
  { value: "DEBITPAID", label: "Debit Paid (Sale)" },
  { value: "SALERETURN", label: "Sale Return" },
  { value: "PURCHASE", label: "Purchase" },
  { value: "CREDITPAID", label: "Credit Paid (Purchase)" },
  { value: "RETURN", label: "Purchase Return" },
  { value: "DAMAGE", label: "Damage" },
  { value: "TRANSFEROUT", label: "Transfer Out" },
  { value: "TRANSFERIN", label: "Transfer In" },
];

export default function PaymentPage() {
  const [branches, setBranches] = useState([]);
  const [branchId, setBranchId] = useState("");
  const [tablename, setTablename] = useState("");
  const [search, setSearch] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");

  const [rows, setRows] = useState([]);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    api.listEntity("branches", { pageSize: 1000 }).then((r) => setBranches(r.data)).catch(() => {});
  }, []);

  function load() {
    setLoading(true);
    api.listPayments({ q: search, tablename, branchid: branchId, fromDate, toDate, page, pageSize })
      .then((r) => {
        setRows(r.data);
        setTotalPages(r.totalPages);
        setTotal(r.total);
      })
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }

  useEffect(() => {
    const t = setTimeout(load, 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search, tablename, branchId, fromDate, toDate, page, pageSize]);

  useEffect(() => { setPage(1); }, [search, tablename, branchId, fromDate, toDate, pageSize]);

  return (
    <div className="sale-page">
      <div className="sale-history">
        <h3>Payments</h3>

        <div className="sale-list-filters">
          <SearchBox placeholder="Search by voucher code..." value={search} onChange={setSearch} />
          <div className="sale-field" style={{ minWidth: 180 }}>
            <SearchableSelect
              value={tablename}
              onChange={setTablename}
              options={TABLENAME_OPTIONS}
              isClearable={false}
            />
          </div>
          <div className="sale-field" style={{ minWidth: 160 }}>
            <SearchableSelect
              placeholder="All branches"
              value={branchId}
              onChange={setBranchId}
              options={branches.map((b) => ({ value: b.id, label: b.branchname }))}
            />
          </div>
          <label className="date-filter-label">
            From
            <input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
          </label>
          <label className="date-filter-label">
            To
            <input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} />
          </label>
          {(fromDate || toDate) && (
            <button className="btn-secondary sale-action-btn" onClick={() => { setFromDate(""); setToDate(""); }}>
              Clear Dates
            </button>
          )}
        </div>

        {error && <div className="error">{error}</div>}

        <div className="history-table-wrap">
          <LoadingOverlay show={loading} />
          <table>
            <thead>
              <tr>
                <th>Date</th>
                <th>Voucher</th>
                <th>Type</th>
                <th>Amount</th>
                <th>Account</th>
                <th>By</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((p) => (
                <tr key={p.paymentid}>
                  <td>{p.paymentdate ? String(p.paymentdate).slice(0, 10) : ""}</td>
                  <td>{p.code}</td>
                  <td>{TABLENAME_OPTIONS.find((o) => o.value === p.tablename)?.label || p.tablename}</td>
                  <td className="num">{Number(p.paidamount).toLocaleString()}</td>
                  <td>{p.AccountName || ""}</td>
                  <td>{p.createuser}</td>
                </tr>
              ))}
              {rows.length === 0 && !loading && (
                <tr><td colSpan={6} className="muted">No payments found.</td></tr>
              )}
            </tbody>
          </table>
        </div>

        <PaginationBar
          page={page}
          totalPages={totalPages}
          total={total}
          pageSize={pageSize}
          onPageChange={setPage}
          onPageSizeChange={setPageSize}
        />
      </div>
    </div>
  );
}
