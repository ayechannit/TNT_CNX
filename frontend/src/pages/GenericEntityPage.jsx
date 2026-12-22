import React, { useEffect, useRef, useState } from "react";
import { revealOnSmallScreen } from "../lib/revealOnSmallScreen";
import { api } from "../api/client";
import PaginationBar from "../components/PaginationBar";
import SearchableSelect from "../components/SearchableSelect";
import SearchBox from "../components/SearchBox";
import PasswordInput from "../components/PasswordInput";
import MessageBox from "../components/MessageBox";
import DuplicateWarning from "../components/DuplicateWarning";
import { can } from "../lib/authStorage";
import "./StockPage.css";

/**
 * Generic list + create/edit form for simple master-data tables
 * (Category, Supplier, Branch, Expense Type, Users). Customer has its own
 * page since it needs custom Member/memberID logic.
 *
 * config:
 *   entityPath: API path segment, e.g. "categories"
 *   idField: primary key field name, e.g. "CategoryID"
 *   title: page heading
 *   columns: [{ key, label, format? }] shown in the list table (format(value, row) -> text)
 *   fields: [{ key, label, type }] shown in the form (type: text | number | select)
 *     select fields need `options: [{value,label}]` or `optionsKey` to look up from state
 *   deletePermission: UserRole formname that shows the Delete button (soft delete;
 *     restorable from the Deleted Records screen)
 *   createPermission: UserRole formname needed for the New button (omit = screen access is enough)
 *   duplicateCheck: { find(form, editingId) -> Promise<matches[]>, describe(match) -> string, title }
 *     - optional "possible duplicate" warning before saving (Save anyway / Cancel)
 */
export default function GenericEntityPage({ entityPath, idField, title, columns, fields, deletePermission, createPermission, duplicateCheck }) {
  const [items, setItems] = useState([]);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [form, setForm] = useState({});
  const [mode, setMode] = useState("view");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [box, setBox] = useState(null);
  const [duplicates, setDuplicates] = useState(null);
  const canCreate = !createPermission || can(createPermission);
  const canDelete = Boolean(deletePermission) && can(deletePermission);

  async function load() {
    setLoading(true);
    try {
      const result = await api.listEntity(entityPath, { q: search, page, pageSize });
      setItems(result.data);
      setTotalPages(result.totalPages);
      setTotal(result.total);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    const t = setTimeout(load, 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search, page, pageSize, entityPath]);

  useEffect(() => {
    setPage(1);
    setForm({});
    setMode("view");
    setError("");
  }, [entityPath]);

  useEffect(() => {
    setPage(1);
  }, [search, pageSize]);

  function startNew() {
    setForm({});
    setMode("add");
    setError("");
  }

  const formRef = useRef(null);

  function selectRow(row) {
    revealOnSmallScreen(formRef.current);
    if (mode !== "view") return;
    setForm({ ...row });
  }

  function startEdit() {
    if (form[idField] === undefined) return;
    setMode("edit");
    setError("");
  }

  function cancel() {
    setForm({});
    setMode("view");
    setError("");
  }

  async function save() {
    setError("");
    if (duplicateCheck) {
      try {
        const matches = await duplicateCheck.find(form, mode === "edit" ? form[idField] : undefined);
        if (matches.length) { setDuplicates(matches); return; }
      } catch (err) {
        setError(err.message);
        return;
      }
    }
    await doSave();
  }

  async function doSave() {
    setDuplicates(null);
    setError("");
    setSaving(true);
    try {
      if (mode === "add") {
        await api.createEntity(entityPath, form);
      } else if (mode === "edit") {
        await api.updateEntity(entityPath, form[idField], form);
      }
      setForm({});
      setMode("view");
      load();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  function askDelete() {
    if (form[idField] === undefined) return;
    const name = form[columns[0].key] ?? "";
    setBox({
      title: "Delete",
      message: `Delete "${name}"?\nIt can be restored later from the Deleted Records screen.`,
      buttons: [
        { label: "Delete", danger: true, onClick: doDelete },
        { label: "Cancel", onClick: () => setBox(null) },
      ],
    });
  }

  async function doDelete() {
    setBox(null);
    setSaving(true);
    try {
      await api.deleteEntity(entityPath, form[idField]);
      setForm({});
      load();
    } catch (err) {
      setBox({ title: "Can't delete", message: err.message });
    } finally {
      setSaving(false);
    }
  }

  const readOnly = mode === "view";

  return (
    <div className="stock-page">
      <div className="stock-list">
        <div className="filter-row">
          <SearchBox
            placeholder={`Search ${title.toLowerCase()}...`}
            value={search}
            onChange={setSearch}
          />
        </div>
        <table>
          <thead>
            <tr>{columns.map((c) => <th key={c.key}>{c.label}</th>)}</tr>
          </thead>
          <tbody>
            {items.map((row) => (
              <tr
                key={row[idField]}
                className={form[idField] === row[idField] ? "selected" : ""}
                onClick={() => selectRow(row)}
              >
                {columns.map((c) => <td key={c.key}>{c.format ? c.format(row[c.key], row) : String(row[c.key] ?? "")}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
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

      <div className="stock-form" ref={formRef}>
        <div className="button-row">
          {canCreate && <button className="btn-secondary" onClick={startNew} disabled={mode !== "view"}>New</button>}
          <button className="btn-secondary" onClick={startEdit} disabled={mode !== "view" || form[idField] === undefined}>Edit</button>
          <button className="btn-primary" onClick={save} disabled={mode === "view" || saving}>{saving ? "Saving..." : "Save"}</button>
          <button className="btn-secondary" onClick={cancel} disabled={mode === "view"}>Cancel</button>
          {canDelete && (
            <button className="btn-danger" onClick={askDelete} disabled={mode !== "view" || form[idField] === undefined || saving}>Delete</button>
          )}
        </div>

        {error && <div className="error">{error}</div>}

        {fields.map((f) => (
          <React.Fragment key={f.key}>
            <label>{f.label}</label>
            {f.type === "select" ? (
              <SearchableSelect
                isDisabled={readOnly}
                value={form[f.key] ?? ""}
                onChange={(v) => setForm({ ...form, [f.key]: v })}
                options={f.options || []}
              />
            ) : f.type === "password" ? (
              <PasswordInput
                disabled={readOnly}
                value={form[f.key] ?? ""}
                onChange={(e) => setForm({ ...form, [f.key]: e.target.value })}
              />
            ) : (
              <input
                disabled={readOnly}
                type={f.type || "text"}
                value={form[f.key] ?? ""}
                onChange={(e) => setForm({ ...form, [f.key]: e.target.value })}
              />
            )}
          </React.Fragment>
        ))}
      </div>
      {box && <MessageBox {...box} onClose={() => setBox(null)} />}
      {duplicates && (
        <DuplicateWarning
          title={duplicateCheck.title}
          intro="These look like the same record:"
          matches={duplicates}
          describe={duplicateCheck.describe}
          onSaveAnyway={doSave}
          onCancel={() => setDuplicates(null)}
        />
      )}
    </div>
  );
}
