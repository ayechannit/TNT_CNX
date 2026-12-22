import { Fragment, useEffect, useMemo, useState } from "react";
import { api } from "../api/client";
import SearchableSelect from "../components/SearchableSelect";
import AsyncSearchableSelect from "../components/AsyncSearchableSelect";
import { printReportTable, printStatementReport } from "../lib/printReport";
import { isNumericType, formatValue, formatSum, formatSignedSum, sumFields, groupRowsBy } from "../lib/reportFormat";
import { todayStr } from "../lib/today";
import { buildXlsx, downloadBlob } from "../lib/xlsxWriter";
import "./StockPage.css";
import "./UserRolePage.css";
import "./SalePage.css";
import "./ReportsPage.css";

// Dates and branch the user picked stay picked when another report is
// chosen (the shop compares one period across many reports), until the user
// changes them; kept for the browser tab's session.
const STICKY_KEY = "reports.sticky";
const STICKY_TYPES = new Set(["date", "branch"]);
function readSticky() {
  try { return JSON.parse(sessionStorage.getItem(STICKY_KEY)) || {}; } catch { return {}; }
}
function writeSticky(values) {
  try { sessionStorage.setItem(STICKY_KEY, JSON.stringify(values)); } catch { /* private mode: keep in memory only */ }
}

function monthStartStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;
}

// Friendlier names for the filter boxes than the raw parameter names.
// Reports whose columns are not fixed (e.g. one per branch): a column whose
// values are all numbers is shown as a number (1,234,000.00, right aligned).
function guessColumns(rows) {
  if (!rows || rows.length === 0) return [];
  return Object.keys(rows[0]).map((c) => {
    const vals = rows.map((r) => r[c]).filter((v) => v !== null && v !== undefined);
    return vals.length > 0 && vals.every((v) => typeof v === "number") ? { field: c, header: c, type: "number" } : { field: c, header: c };
  });
}

const PARAM_LABELS = {
  branchId: "Branch", glAccountId: "Ledger account", fiscalYear: "Fiscal year starting in", customerId: "Customer", categoryId: "Category", supplierId: "Supplier", stockId: "Stock",
  salesPersonId: "Sales Person", groupId: "Group",
  promotionCode: "Promotion Code", top: "How many (top)", cashierUserId: "Cashier", search: "Search",
  asOfDate: "As of Date", accountId: "Account", stockCode: "Stock Code", reportType: "Report Type", filterBranchId: "Other Branch",
};

// Does a row match every word typed in "Search in results"? Looks at what
// is shown in each column.
function rowMatches(row, columns, words) {
  if (words.length === 0) return true;
  const text = columns.map((c) => String(formatValue(c, row) ?? "")).join(" ").toLowerCase();
  return words.every((w) => text.includes(w));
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
  const [accounts, setAccounts] = useState([]);
  const [glAccounts, setGlAccounts] = useState([]);
  const [categories, setCategories] = useState([]);
  const [groups, setGroups] = useState([]);
  const [salesPersons, setSalesPersons] = useState([]);
  const [sticky, setSticky] = useState(readSticky);
  const [pickedCustomer, setPickedCustomer] = useState(null);
  const [pickedStock, setPickedStock] = useState(null);
  const [resultSearch, setResultSearch] = useState("");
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
    api.listMoneyAccountOptions().then(setAccounts).catch(() => {});
    api.listGlAccountOptions().then(setGlAccounts).catch(() => {});
    api.getCategories().then((data) => setCategories(data)).catch(() => {});
    api.listEntity("stock-groups", { pageSize: 1000 }).then((r) => setGroups(r.data)).catch(() => {});
    api.listEntity("sales-persons", { pageSize: 1000 }).then((r) => setSalesPersons(r.data)).catch(() => {});
  }, []);

  const categoryList = useMemo(() => [...new Set(reports.map((r) => r.category))], [reports]);
  const reportsInCategory = useMemo(() => reports.filter((r) => r.category === category), [reports, category]);
  const activeReport = useMemo(() => reports.find((r) => r.key === reportKey), [reports, reportKey]);

  useEffect(() => {
    if (!activeReport) return;
    const defaults = {};
    activeReport.params.forEach((p) => {
      const kept = STICKY_TYPES.has(p.type) ? sticky[p.name] : undefined;
      // A date / branch already picked on another report is kept (a blank
      // branch only where the report allows all branches).
      if (kept !== undefined && (kept !== "" || !p.required)) defaults[p.name] = kept;
      // An explicit default wins (accounting reports default to all branches).
      else if (p.default !== undefined) defaults[p.name] = p.default;
      else if (p.type === "year") defaults[p.name] = String(new Date().getFullYear());
      else if (p.type === "date" && p.name.toLowerCase().includes("from")) defaults[p.name] = monthStartStr();
      else if (p.type === "date") defaults[p.name] = todayStr();
      else if (p.type === "branch" && branches.length > 0) defaults[p.name] = branches[0].id;
      else if (p.type === "select" && p.required && p.options?.length > 0) defaults[p.name] = p.options[0];
      else defaults[p.name] = "";
    });
    setParams(defaults);
    setRows(null);
    setError("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reportKey, branches.length]);

  function setParam(name, value) {
    setParams((prev) => ({ ...prev, [name]: value }));
    const p = activeReport?.params.find((x) => x.name === name);
    if (p && STICKY_TYPES.has(p.type)) {
      setSticky((prev) => {
        const next = { ...prev, [name]: value ?? "" };
        writeSticky(next);
        return next;
      });
    }
  }

  // Sales By Product narrows step by step: Group -> its categories -> stock.
  const hasGroupParam = activeReport?.params.some((p) => p.type === "group");
  const categoriesShown = hasGroupParam && params.groupId
    ? categories.filter((c) => String(c.GroupID) === String(params.groupId))
    : categories;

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
      setResultSearch("");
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
    if (PARAM_LABELS[name]) return PARAM_LABELS[name];
    return name.replace(/([A-Z])/g, " $1").replace(/^./, (s) => s.toUpperCase());
  }

  function paramDisplayValue(p) {
    const value = params[p.name];
    if (value === "" || value === null || value === undefined) {
      if (p.type === "branch") return "All branches";
      if (p.type === "customer") return "All customers";
      if (p.type === "category") return "All categories";
      if (p.type === "group") return "All groups";
      if (p.type === "salesperson") return "All sales persons";
      if (p.type === "stock") return "All stock";
      if (p.type === "supplier") return "All suppliers";
      if (p.type === "account") return "All accounts";
      if (p.type === "select") return "All";
      return "";
    }
    if (p.type === "stock") return pickedStock?.label || value;
    if (p.type === "branch") return branches.find((b) => String(b.id) === String(value))?.branchname || value;
    if (p.type === "supplier") return suppliers.find((s) => String(s.SupplierID) === String(value))?.SupplierName || value;
    if (p.type === "account") return accounts.find((a) => String(a.AccountID) === String(value))?.Name || value;
    if (p.type === "category") return categories.find((c) => String(c.CategoryID) === String(value))?.CategoryName || value;
    if (p.type === "group") return groups.find((g) => String(g.GroupID) === String(value))?.GroupName || value;
    if (p.type === "salesperson") return salesPersons.find((sp) => String(sp.SalesPersonID) === String(value))?.Name || value;
    if (p.type === "customer") return pickedCustomer?.label || value;
    return value;
  }

  function printReport() {
    if (!activeReport || !rows) return;
    const print = activeReport.print;
    const filters = reportFilters();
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
      columns: print?.columns || guessColumns(rows),
      group: print?.group,
      totals: print?.totals,
      rows: shownRows,
    });
  }

  function reportFilters() {
    const list = activeReport.params.map((p) => ({ label: paramLabel(p.name), value: paramDisplayValue(p) }));
    if (resultSearch.trim()) list.push({ label: "Search in results", value: resultSearch.trim() });
    return list;
  }

  // Excel (.xlsx): the rows shown on screen (after "Search in results"),
  // with the report's own headings, real numbers, and the totals row.
  function exportExcel() {
    if (!activeReport || !rows) return;
    const print = activeReport.print;
    const filters = [{ label: "Printed", value: todayStr() }, ...reportFilters()];
    let columns, data, totals = null;
    if (print?.statement) {
      columns = [{ header: "Item" }, { header: "Amount", numeric: true }];
      data = print.statement.lines.map((line) => (line.section ? [line.section, null] : [line.label, Number(rows[0]?.[line.field]) || 0]));
    } else {
      const groupField = print?.group?.field;
      const cols = [...displayColumns];
      if (groupField && !cols.some((c) => c.field === groupField)) cols.unshift({ field: groupField, header: groupField });
      columns = cols.map((c) => ({ header: c.header, numeric: isNumericType(c), whole: c.type === "int" }));
      data = shownRows.map((r) => cols.map((c) => (isNumericType(c) ? r[c.field] : formatValue(c, r))));
      if (print?.totals?.length > 0 && shownRows.length > 0) {
        const sums = sumFields(shownRows, print.totals);
        totals = cols.map((c) => (c.field in sums ? Number(sums[c.field]) : null));
        const labelAt = totals.findIndex((v) => v === null);
        if (labelAt !== -1) totals[labelAt] = "Total";
      }
    }
    const blob = buildXlsx({
      sheetName: activeReport.label, title: activeReport.label, subtitle: "The New Trend",
      filters, columns, rows: data, totals,
    });
    downloadBlob(blob, `${activeReport.key}_${todayStr()}.xlsx`);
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
          placeholder={p.required ? "Choose a branch" : "All branches"}
        />
      );
    }
    if (p.type === "supplier") {
      return (
        <SearchableSelect
          value={value}
          onChange={(v) => setParam(p.name, v)}
          options={suppliers.map((s) => ({ value: s.SupplierID, label: s.SupplierName }))}
          placeholder={p.required ? "Choose a supplier" : "All suppliers"}
        />
      );
    }
    if (p.type === "account") {
      return (
        <SearchableSelect
          value={value}
          onChange={(v) => setParam(p.name, v)}
          options={accounts.map((a) => ({ value: a.AccountID, label: a.Name }))}
          placeholder="All accounts"
        />
      );
    }
    if (p.type === "glaccount") {
      return (
        <SearchableSelect
          value={value}
          onChange={(v) => setParam(p.name, v)}
          options={glAccounts.map((a) => ({ value: a.AccountID, label: `${a.Code} ${a.Name}` }))}
          placeholder="All accounts"
        />
      );
    }
    if (p.type === "year") {
      return <input className="reports-input" type="number" min="2000" max="2100" value={value} onChange={(e) => setParam(p.name, e.target.value)} />;
    }
    if (p.type === "category") {
      return (
        <SearchableSelect
          value={value}
          onChange={(v) => { setParam(p.name, v); if (hasGroupParam) { setParam("stockId", ""); setPickedStock(null); } }}
          options={categoriesShown.map((c) => ({ value: c.CategoryID, label: c.CategoryName }))}
          placeholder="All categories"
        />
      );
    }
    if (p.type === "group") {
      return (
        <SearchableSelect
          value={value}
          onChange={(v) => { setParam(p.name, v); setParam("categoryId", ""); setParam("stockId", ""); setPickedStock(null); }}
          options={groups.map((g) => ({ value: g.GroupID, label: g.GroupName }))}
          placeholder="All groups"
        />
      );
    }
    if (p.type === "salesperson") {
      return (
        <SearchableSelect
          value={value}
          onChange={(v) => setParam(p.name, v)}
          options={salesPersons.map((sp) => ({ value: sp.SalesPersonID, label: sp.Status === "inactive" ? `${sp.Name} (inactive)` : sp.Name }))}
          placeholder="All sales persons"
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
    if (p.type === "customer") {
      return (
        <AsyncSearchableSelect
          placeholder={p.required ? "Search a customer by name, phone, or member ID..." : "All customers (or search one)..."}
          selected={pickedCustomer && String(pickedCustomer.value) === String(value) ? pickedCustomer : null}
          onChange={(opt) => { setPickedCustomer(opt); setParam(p.name, opt ? opt.value : ""); }}
          loadOptions={(q) => api.listEntity("customers", { q, pageSize: 20 }).then((r) =>
            r.data.map((c) => ({ value: c.PatientID, label: [c.PatientName, c.PhoneNo, c.memberID].filter(Boolean).join(" · ") })))}
        />
      );
    }
    if (p.type === "number") {
      return <input className="reports-input" type="number" min="1" value={value} onChange={(e) => setParam(p.name, e.target.value)} />;
    }
    if (p.type === "stock") {
      return (
        <AsyncSearchableSelect
          key={`${params.groupId || ""}-${params.categoryId || ""}`}
          placeholder={p.required ? "Search an item by code, name or barcode..." : "All stock (or search one)..."}
          selected={pickedStock && String(pickedStock.value) === String(value) ? pickedStock : null}
          onChange={(opt) => { setPickedStock(opt); setParam(p.name, opt ? opt.value : ""); }}
          loadOptions={(q) => {
            // Only items in the chosen category, or in the chosen group's categories.
            const inGroup = new Set(categoriesShown.map((c) => String(c.CategoryID)));
            return api.searchStock({ q, pageSize: 50, categoryId: params.categoryId || undefined }).then((r) =>
              r.data
                .filter((st) => !(hasGroupParam && params.groupId) || inGroup.has(String(st.CategoryID)))
                .map((st) => ({ value: st.StockID, label: `${st.StockCode} - ${st.StockName}` })));
          }}
        />
      );
    }
    return <input className="reports-input" value={value} onChange={(e) => setParam(p.name, e.target.value)} />;
  }

  const printCfg = activeReport?.print;
  const displayColumns = printCfg?.columns && printCfg.columns.length > 0 ? printCfg.columns : guessColumns(rows);
  const searchWords = resultSearch.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const shownRows = !rows ? [] : printCfg?.statement ? rows
    : rows.filter((r) => rowMatches(r, printCfg?.group ? [...displayColumns, { field: printCfg.group.field }] : displayColumns, searchWords));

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
                    <button className="btn-secondary reports-export-btn" onClick={exportExcel}>Export Excel</button>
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
              <div className="reports-results-meta">
                {!printCfg?.statement && rows.length > 0 && (
                  <input className="reports-input reports-result-search" placeholder="Search in results..."
                    value={resultSearch} onChange={(e) => setResultSearch(e.target.value)} />
                )}
                <span>
                  {searchWords.length > 0 ? `${shownRows.length} of ${rows.length} rows` : `${rows.length} row${rows.length === 1 ? "" : "s"}`}
                </span>
              </div>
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
                      {shownRows.length === 0 && (
                        <tr><td colSpan={Math.max(displayColumns.length, 1)} className="muted">{rows.length === 0 ? "No data for the selected filters." : "No rows match the search."}</td></tr>
                      )}
                      {shownRows.length > 0 && printCfg?.group ? (
                        groupRowsBy(shownRows, printCfg.group.field).map((g, gi) => (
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
                        shownRows.map((r, i) => (
                          <tr key={i}>
                            {displayColumns.map((c) => <td key={c.field} className={isNumericType(c) ? "num" : ""}>{formatValue(c, r)}</td>)}
                          </tr>
                        ))
                      )}
                      {shownRows.length > 0 && printCfg?.totals?.length > 0 && (
                        <TotalRow columns={displayColumns} label="Total" sums={sumFields(shownRows, printCfg.totals)} rowClass="grand-total-row" />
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
