import { Fragment, useEffect, useMemo, useState } from "react";
import { api } from "../api/client";
import SearchableSelect from "../components/SearchableSelect";
import AsyncSearchableSelect from "../components/AsyncSearchableSelect";
import { printReportTable, printStatementReport } from "../lib/printReport";
import { isNumericType, formatValue, formatSum, formatSignedSum, sumFields, groupRowsBy } from "../lib/reportFormat";
import { todayStr } from "../lib/today";
import "./StockPage.css";
import "./UserRolePage.css";
import "./SalePage.css";
import "./ReportsPage.css";

function monthStartStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;
}

function TotalRow({ columns, label, sums, rowClass }) {
  const totalFields = Object.keys(sums);
  const firstIdx = columns.findIndex((c) => totalFields.includes(c.field));
  const labelColspan = firstIdx === -1 ? columns.length : firstIdx;
  return (
    <tr className={rowClass}>
      <td colSpan={labelColspan} className="total-label">{label}</td>
      {columns.slice(labelColspan).map((c) => (
        <td key={c.field} className={totalFields.includes(c.field) ? "num" : ""}>
          {totalFields.includes(c.field) ? formatSum(sums[c.field], c.type) : ""}
        </td>
      ))}
    </tr>
  );
}

export default function ReportsPage() {
  const [reports, setReports] = useState([]);
  const [category, setCategory] = useState("");
  const [reportKey, setReportKey] = useState("");
  const [branches, setBranches] = useState([]);
  const [suppliers, setSuppliers] = useState([]);
  const [categories, setCategories] = useState([]);
  const [salesPersons, setSalesPersons] = useState([]);
  // Chosen customer per "customer" filter: { value, label } (searched as you type).
  const [customerPicks, setCustomerPicks] = useState({});
  const [params, setParams] = useState({});
  const [rows, setRows] = useState(null);
  const [truncated, setTruncated] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    api.listReports().then((data) => {
      setReports(data);
      if (data.length > 0) {
        setCategory(data[0].category);
        setReportKey(data[0].key);
      }
    }).catch((e) => setError(e.message));
    api.listEntity("branches", { pageSize: 1000 }).then((r) => setBranches(r.data)).catch(() => {});
    api.listEntity("suppliers", { pageSize: 1000 }).then((r) => setSuppliers(r.data)).catch(() => {});
    api.getCategories().then((data) => setCategories(data)).catch(() => {});
    api.listEntity("sales-persons", { pageSize: 1000 }).then((r) => setSalesPersons(r.data)).catch(() => {});
  }, []);

  const categoryList = useMemo(() => [...new Set(reports.map((r) => r.category))], [reports]);
  const reportsInCategory = useMemo(() => reports.filter((r) => r.category === category), [reports, category]);
  const activeReport = useMemo(() => reports.find((r) => r.key === reportKey), [reports, reportKey]);

  useEffect(() => {
    if (!activeReport) return;
    const defaults = {};
    activeReport.params.forEach((p) => {
      if (p.type === "date" && p.name.toLowerCase().includes("from")) defaults[p.name] = monthStartStr();
      else if (p.type === "date") defaults[p.name] = todayStr();
      else if (p.type === "branch" && branches.length > 0) defaults[p.name] = branches[0].id;
      else if (p.type === "select" && p.required && p.options?.length > 0) defaults[p.name] = p.options[0];
      else defaults[p.name] = "";
    });
    setParams(defaults);
    setCustomerPicks({});
    setRows(null);
    setError("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reportKey, branches.length]);

  function setParam(name, value) {
    setParams((prev) => ({ ...prev, [name]: value }));
  }

  async function runReport() {
    setError("");
    setLoading(true);
    try {
      for (const p of activeReport.params) {
        if (p.required && !params[p.name] && params[p.name] !== 0) {
          throw new Error(`${paramLabel(p.name)} is required`);
        }
      }
      const result = await api.runReport(activeReport.key, params);
      setRows(result.data);
      setTruncated(!!result.truncated);
    } catch (err) {
      setError(err.message);
      setRows(null);
      setTruncated(false);
    } finally {
      setLoading(false);
    }
  }

  function paramLabel(name) {
    return name.replace(/([A-Z])/g, " $1").replace(/^./, (s) => s.toUpperCase());
  }

  function paramDisplayValue(p) {
    const value = params[p.name];
    if (value === "" || value === null || value === undefined) return "";
    if (p.type === "branch") return branches.find((b) => String(b.id) === String(value))?.branchname || value;
    if (p.type === "supplier") return suppliers.find((s) => String(s.SupplierID) === String(value))?.SupplierName || value;
    if (p.type === "category") return categories.find((c) => String(c.CategoryID) === String(value))?.CategoryName || value;
    if (p.type === "salesPerson") return salesPersons.find((sp) => String(sp.SalesPersonID) === String(value))?.Name || value;
    if (p.type === "customer") return customerPicks[p.name]?.label || value;
    return value;
  }

  function printReport() {
    if (!activeReport || !rows) return;
    const print = activeReport.print;
    const filters = activeReport.params.map((p) => ({ label: paramLabel(p.name), value: paramDisplayValue(p) }));
    if (print?.statement) {
      printStatementReport({
        title: activeReport.label,
        orientation: print.orientation || "portrait",
        filters,
        lines: print.statement.lines,
        row: rows[0],
      });
      return;
    }
    printReportTable({
      title: activeReport.label,
      orientation: print?.orientation || "portrait",
      filters,
      columns: print?.columns || rawColumns.map((c) => ({ field: c, header: c })),
      group: print?.group,
      totals: print?.totals,
      rows,
    });
  }

  function exportCsv() {
    if (!rows || rows.length === 0) return;
    const columns = Object.keys(rows[0]);
    const escape = (v) => {
      const s = v === null || v === undefined ? "" : String(v);
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const lines = [columns.join(","), ...rows.map((r) => columns.map((c) => escape(r[c])).join(","))];
    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${activeReport.key}_${todayStr()}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  function renderParamInput(p) {
    const value = params[p.name] ?? "";
    if (p.type === "date") {
      return <input className="reports-input" type="date" value={value} onChange={(e) => setParam(p.name, e.target.value)} />;
    }
    if (p.type === "branch") {
      return (
        <SearchableSelect
          value={value}
          onChange={(v) => setParam(p.name, v)}
          options={branches.map((b) => ({ value: b.id, label: b.branchname }))}
          isClearable={!p.required}
        />
      );
    }
    if (p.type === "supplier") {
      return (
        <SearchableSelect
          value={value}
          onChange={(v) => setParam(p.name, v)}
          options={suppliers.map((s) => ({ value: s.SupplierID, label: s.SupplierName }))}
          placeholder="All suppliers"
        />
      );
    }
    if (p.type === "category") {
      return (
        <SearchableSelect
          value={value}
          onChange={(v) => setParam(p.name, v)}
          options={categories.map((c) => ({ value: c.CategoryID, label: c.CategoryName }))}
          placeholder="All categories"
        />
      );
    }
    if (p.type === "select") {
      return (
        <select className="reports-select" value={value} onChange={(e) => setParam(p.name, e.target.value)}>
          {!p.required && <option value="">All</option>}
          {p.options.map((o) => <option key={o} value={o}>{o}</option>)}
        </select>
      );
    }
    if (p.type === "salesPerson") {
      return (
        <SearchableSelect
          value={value}
          onChange={(v) => setParam(p.name, v)}
          options={salesPersons.map((sp) => ({ value: sp.SalesPersonID, label: sp.Status === "inactive" ? `${sp.Name} (inactive)` : sp.Name }))}
          placeholder="All sales persons"
        />
      );
    }
    if (p.type === "customer") {
      return (
        <AsyncSearchableSelect
          placeholder="Search a customer by name, phone, or member ID..."
          selected={customerPicks[p.name] || null}
          onChange={(opt) => { setCustomerPicks((c) => ({ ...c, [p.name]: opt })); setParam(p.name, opt ? opt.value : ""); }}
          loadOptions={(q) => api.listEntity("customers", { q, pageSize: 20 }).then((r) =>
            r.data.map((c) => ({ value: c.PatientID, label: [c.PatientName, c.PhoneNo, c.memberID && `Member ${c.memberID}`].filter(Boolean).join(" - ") })))}
        />
      );
    }
    if (p.type === "stock") {
      return <input className="reports-input" type="number" placeholder="Stock ID" value={value} onChange={(e) => setParam(p.name, e.target.value)} />;
    }
    return <input className="reports-input" value={value} onChange={(e) => setParam(p.name, e.target.value)} />;
  }

  const rawColumns = rows && rows.length > 0 ? Object.keys(rows[0]) : [];
  const printCfg = activeReport?.print;
  const displayColumns = printCfg?.columns && printCfg.columns.length > 0 ? printCfg.columns : rawColumns.map((c) => ({ field: c, header: c }));

  return (
    <div className="sale-page reports-page">
      <div className="reports-layout">
        <div className="reports-sidebar">
          <h3>Categories</h3>
          {categoryList.map((c) => (
            <button
              key={c}
              className={`reports-category-btn ${c === category ? "active" : ""}`}
              onClick={() => { setCategory(c); const first = reports.find((r) => r.category === c); if (first) setReportKey(first.key); }}
            >
              {c}
            </button>
          ))}
        </div>

        <div className="reports-main">
          <div className="reports-controls">
            <div className="reports-picker">
              <label className="reports-picker-label">Report</label>
              <SearchableSelect
                value={reportKey}
                onChange={setReportKey}
                options={reportsInCategory.map((r) => ({ value: r.key, label: r.label }))}
                isClearable={false}
              />
            </div>

            {activeReport && (
              <div className="reports-filters">
                {activeReport.params.map((p) => (
                  <div className="sale-field" key={p.name}>
                    <label>{paramLabel(p.name)}{p.required ? " *" : ""}</label>
                    {renderParamInput(p)}
                  </div>
                ))}
                <button className="btn-primary reports-run-btn" onClick={runReport} disabled={loading}>
                  {loading ? "Running..." : "Run Report"}
                </button>
                {rows && rows.length > 0 && (
                  <>
                    <button className="btn-secondary reports-export-btn" onClick={exportCsv}>Export CSV</button>
                    <button className="btn-secondary reports-export-btn" onClick={printReport}>Print (A4)</button>
                  </>
                )}
              </div>
            )}
          </div>

          {error && <div className="error">{error}</div>}

          {rows && (
            <div className="reports-results">
              <div className="reports-report-head">
                <div className="reports-report-company">The New Trend</div>
                <div className="reports-report-title">{activeReport.label}</div>
              </div>
              <div className="reports-results-meta">{rows.length} row{rows.length === 1 ? "" : "s"}</div>
              {truncated && (
                <div className="error">
                  Showing the first {rows.length.toLocaleString()} rows only - there may be more. Narrow the date range or filters to see the rest.
                </div>
              )}
              {printCfg?.statement ? (
                <div className="reports-statement">
                  {printCfg.statement.lines.map((line, i) =>
                    line.section ? (
                      <div className="reports-statement-section" key={i}>{line.section}</div>
                    ) : (
                      <div className={`reports-statement-line ${line.bold ? "bold" : ""} ${line.big ? "big" : ""}`} key={i}>
                        <span>{line.label}</span>
                        <span className="reports-statement-value">{formatSignedSum(Number(rows[0]?.[line.field]) || 0)}</span>
                      </div>
                    )
                  )}
                </div>
              ) : (
                <div className="reports-table-wrap">
                  <table>
                    <thead>
                      <tr>{displayColumns.map((c) => <th key={c.field} className={isNumericType(c) ? "num" : ""}>{c.header}</th>)}</tr>
                    </thead>
                    <tbody>
                      {rows.length === 0 && (
                        <tr><td colSpan={Math.max(displayColumns.length, 1)} className="muted">No data for the selected filters.</td></tr>
                      )}
                      {rows.length > 0 && printCfg?.group ? (
                        groupRowsBy(rows, printCfg.group.field).map((g, gi) => (
                          <Fragment key={gi}>
                            <tr className="group-header"><td colSpan={displayColumns.length}>{g.value ?? ""}</td></tr>
                            {g.rows.map((r, ri) => (
                              <tr key={ri}>
                                {displayColumns.map((c) => <td key={c.field} className={isNumericType(c) ? "num" : ""}>{formatValue(c, r)}</td>)}
                              </tr>
                            ))}
                            {printCfg.group.subtotalColumns?.length > 0 && (
                              <TotalRow columns={displayColumns} label={printCfg.group.subtotalLabel || "Subtotal"} sums={sumFields(g.rows, printCfg.group.subtotalColumns)} rowClass="subtotal-row" />
                            )}
                          </Fragment>
                        ))
                      ) : (
                        rows.map((r, i) => (
                          <tr key={i}>
                            {displayColumns.map((c) => <td key={c.field} className={isNumericType(c) ? "num" : ""}>{formatValue(c, r)}</td>)}
                          </tr>
                        ))
                      )}
                      {rows.length > 0 && printCfg?.totals?.length > 0 && (
                        <TotalRow columns={displayColumns} label="Total" sums={sumFields(rows, printCfg.totals)} rowClass="grand-total-row" />
                      )}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
