import { useEffect, useState } from "react";
import { api } from "../api/client";
import PaginationBar from "../components/PaginationBar";
import SearchableSelect from "../components/SearchableSelect";
import MessageBox from "../components/MessageBox";
import { can } from "../lib/authStorage";
import "./StockPage.css";

// Everything the shop deletes is kept (soft delete). This screen lists the
// deleted records of one kind - who deleted them and when - and restores
// them. Restoring a kind of record needs that kind's delete permission.
// Restoring a voucher re-applies its stock movement.

const day = (v) => (v ? String(v).slice(0, 10) : "");
const dateTime = (v) => (v ? String(v).slice(0, 16).replace("T", " ") : "");
const money = (v) => (v === null || v === undefined || v === "" ? "" : Number(v).toLocaleString());

export default function DeletedRecordsPage() {
  const [types, setTypes] = useState([]);
  const [type, setType] = useState("sale");
  const [rows, setRows] = useState([]);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [box, setBox] = useState(null);

  async function load() {
    setLoading(true);
    try {
      const result = await api.listDeletedRecords({ type, page, pageSize });
      setTypes(result.types || []);
      setRows(result.data || []);
      setTotalPages(result.totalPages || 1);
      setTotal(result.total || 0);
    } catch (err) {
      setBox({ title: "Error", message: err.message });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [type, page, pageSize]);

  useEffect(() => {
    setPage(1);
  }, [type, pageSize]);

  const current = types.find((t) => t.key === type);
  const canRestore = current ? can(current.permission) : false;
  const isVoucher = ["sale", "purchase", "return", "salereturn", "transfer", "expense"].includes(type);

  function askRestore(row) {
    setBox({
      title: "Restore",
      message: `Restore ${current?.label.toLowerCase() || "record"} "${row.title}"?${isVoucher && type !== "expense" ? "\nIts stock movement will be applied again." : ""}`,
      buttons: [
        { label: "Restore", primary: true, onClick: () => doRestore(row) },
        { label: "Cancel", onClick: () => setBox(null) },
      ],
    });
  }

  async function doRestore(row) {
    setBox(null);
    try {
      await api.restoreDeletedRecord(type, row.id);
      setBox({ title: "Restored", message: `"${row.title}" has been restored.` });
      load();
    } catch (err) {
      setBox({ title: "Can't restore", message: err.message });
    }
  }

  return (
    <div className="stock-page">
      <div className="stock-list" style={{ flex: 1 }}>
        <div className="filter-row">
          <div style={{ minWidth: 240 }}>
            <SearchableSelect
              value={type}
              onChange={(v) => v && setType(v)}
              options={(types.length ? types : [{ key: "sale", label: "Sale" }]).map((t) => ({ value: t.key, label: t.label }))}
              isClearable={false}
            />
          </div>
        </div>
        <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th>Record</th>
              <th>Details</th>
              {isVoucher && <th>Date</th>}
              {isVoucher && <th>Amount</th>}
              <th>Deleted By</th>
              <th>Deleted On</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td>{r.title}</td>
                <td>{r.detail || ""}</td>
                {isVoucher && <td>{day(r.date)}</td>}
                {isVoucher && <td style={{ textAlign: "right" }}>{money(r.amount)}</td>}
                <td>{r.deletedBy || ""}</td>
                <td>{dateTime(r.deletedDate)}</td>
                <td>
                  {canRestore && (
                    <button className="btn-secondary" style={{ padding: "4px 10px", borderRadius: 6, cursor: "pointer" }} onClick={() => askRestore(r)}>
                      Restore
                    </button>
                  )}
                </td>
              </tr>
            ))}
            {rows.length === 0 && !loading && (
              <tr><td colSpan={7} className="muted">Nothing deleted here.</td></tr>
            )}
          </tbody>
        </table>
        </div>
        {loading && <div className="muted">Loading...</div>}
        <PaginationBar
          page={page}
          totalPages={totalPages}
          total={total}
          pageSize={pageSize}
          onPageChange={setPage}
          onPageSizeChange={setPageSize}
        />
      </div>
      {box && <MessageBox {...box} onClose={() => setBox(null)} />}
    </div>
  );
}
