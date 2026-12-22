import { useEffect, useRef, useState } from "react";
import { revealOnSmallScreen } from "../lib/revealOnSmallScreen";
import { api } from "../api/client";
import PaginationBar from "../components/PaginationBar";
import SearchBox from "../components/SearchBox";
import PhoneCallLink from "../components/PhoneCallLink";
import AsyncSearchableSelect from "../components/AsyncSearchableSelect";
import PrescriptionFields from "../components/PrescriptionFields";
import { emptyPrescription, prescriptionFrom } from "../lib/prescription";
import MessageBox from "../components/MessageBox";
import DuplicateWarning from "../components/DuplicateWarning";
import { can } from "../lib/authStorage";
import "./StockPage.css";

const emptyForm = {
  PatientID: null,
  PatientName: "",
  Age: "",
  PhoneNo: "",
  memberID: "",
  isMember: false,
  // Eye power (migration 008), loaded separately when a row is picked.
  prescription: emptyPrescription,
  prescriptionLoaded: false,
};

function generateMemberId() {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  let out = "";
  for (let i = 0; i < 8; i++) out += chars[Math.floor(Math.random() * chars.length)];
  return out;
}

export default function CustomerPage() {
  const [items, setItems] = useState([]);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [form, setForm] = useState(emptyForm);
  const [mode, setMode] = useState("view");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [box, setBox] = useState(null);
  const [duplicates, setDuplicates] = useState(null);
  const [duplicate, setDuplicate] = useState(null); // record chosen to merge in

  async function load() {
    setLoading(true);
    try {
      const result = await api.listEntity("customers", { q: search, page, pageSize });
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
  }, [search, page, pageSize]);

  useEffect(() => {
    setPage(1);
  }, [search, pageSize]);

  function startNew() {
    setForm(emptyForm);
    setMode("add");
    setError("");
    setDuplicate(null);
  }

  const formRef = useRef(null);

  function selectRow(row) {
    revealOnSmallScreen(formRef.current);
    if (mode !== "view") return;
    // The saved eye power lives in its own table; ignore the answer if
    // another row was picked meanwhile.
    api.getCustomerPrescription(row.PatientID)
      .then((rx) => setForm((f) => (f.PatientID === row.PatientID ? { ...f, prescription: prescriptionFrom(rx), prescriptionLoaded: true } : f)))
      .catch((err) => setError(err.message));
    setForm({
      PatientID: row.PatientID,
      PatientName: row.PatientName,
      Age: row.Age,
      PhoneNo: row.PhoneNo,
      memberID: row.memberID || "",
      isMember: !!row.memberID,
      prescription: emptyPrescription,
      prescriptionLoaded: false,
    });
    setDuplicate(null);
  }

  function startEdit() {
    if (!form.PatientID) return;
    setMode("edit");
    setError("");
  }

  function cancel() {
    setForm(emptyForm);
    setMode("view");
    setError("");
    setDuplicate(null);
  }

  function toggleMember(checked) {
    setForm((f) => ({
      ...f,
      isMember: checked,
      // Keep the existing memberID around while unchecked, so re-checking
      // restores it instead of generating a new one. Only generate fresh
      // when there was never one to begin with.
      memberID: checked && !f.memberID ? generateMemberId() : f.memberID,
    }));
  }

  // Warn (don't block) when another customer already has this phone number.
  async function save() {
    setError("");
    if (form.PhoneNo) {
      try {
        const { matches } = await api.findCustomerDuplicates({
          phone: form.PhoneNo,
          excludeId: mode === "edit" ? form.PatientID : undefined,
        });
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
      const body = {
        PatientName: form.PatientName,
        Age: form.Age,
        PhoneNo: form.PhoneNo,
        memberID: form.isMember ? form.memberID : null,
        // Left out (the server keeps the saved power) if it hadn't finished
        // loading - sending the empty form would erase it.
        prescription: mode === "add" || form.prescriptionLoaded ? form.prescription : undefined,
      };
      if (mode === "add") {
        await api.createEntity("customers", body);
      } else if (mode === "edit") {
        await api.updateEntity("customers", form.PatientID, body);
      }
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
    if (!form.PatientID) return;
    setBox({
      title: "Delete customer",
      message: `Delete "${form.PatientName}"?\nTheir old sales stay as they are. The customer can be restored from the Deleted Records screen.`,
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
      await api.deleteEntity("customers", form.PatientID);
      setForm(emptyForm);
      load();
    } catch (err) {
      setBox({ title: "Can't delete", message: err.message });
    } finally {
      setSaving(false);
    }
  }

  // "Combine duplicate record": moves the duplicate's sales and sale returns
  // onto this customer, then deletes the duplicate (restorable from Deleted
  // Records; its sales stay here).
  function askMerge() {
    if (!form.PatientID || !duplicate) return;
    setBox({
      title: "Combine duplicate record",
      message: `Move all sales and sale returns of "${duplicate.raw.PatientName}" onto "${form.PatientName}" and delete "${duplicate.raw.PatientName}"?\nThe deleted record can be restored from Deleted Records, but its sales stay on "${form.PatientName}".`,
      buttons: [
        { label: "Combine", danger: true, onClick: doMerge },
        { label: "Cancel", onClick: () => setBox(null) },
      ],
    });
  }

  async function doMerge() {
    setBox(null);
    setError("");
    setSaving(true);
    try {
      const r = await api.mergeCustomer(form.PatientID, duplicate.value);
      setBox({ title: "Combined", message: `${r.salesMoved} sale(s) and ${r.returnsMoved} sale return(s) moved onto "${form.PatientName}".` });
      setDuplicate(null);
      load();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  function loadDuplicateOptions(q) {
    return api.listEntity("customers", { q, pageSize: 20 }).then((r) =>
      r.data
        .filter((c) => c.PatientID !== form.PatientID)
        .map((c) => ({ value: c.PatientID, label: [c.PatientName, c.PhoneNo, c.memberID && `Member ${c.memberID}`].filter(Boolean).join(" - "), raw: c }))
    );
  }

  const readOnly = mode === "view";

  return (
    <div className="stock-page">
      <div className="stock-list">
        <div className="filter-row">
          <SearchBox
            placeholder="Search by name, phone, or member ID..."
            value={search}
            onChange={setSearch}
          />
        </div>
        <table>
          <thead>
            <tr>
              <th>Name</th>
              <th>Age</th>
              <th>Phone</th>
              <th>Member ID</th>
            </tr>
          </thead>
          <tbody>
            {items.map((row) => (
              <tr
                key={row.PatientID}
                className={form.PatientID === row.PatientID ? "selected" : ""}
                onClick={() => selectRow(row)}
              >
                <td>{row.PatientName}</td>
                <td>{row.Age}</td>
                <td>{row.PhoneNo ? <PhoneCallLink phone={row.PhoneNo} /> : <span className="muted">-</span>}</td>
                <td>{row.memberID || <span className="muted">not a member</span>}</td>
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
          {can("CreateCustomer") && <button className="btn-secondary" onClick={startNew} disabled={mode !== "view"}>New</button>}
          <button className="btn-secondary" onClick={startEdit} disabled={mode !== "view" || !form.PatientID}>Edit</button>
          <button className="btn-primary" onClick={save} disabled={mode === "view" || saving}>{saving ? "Saving..." : "Save"}</button>
          <button className="btn-secondary" onClick={cancel} disabled={mode === "view"}>Cancel</button>
          {can("DeleteCustomer") && (
            <button className="btn-danger" onClick={askDelete} disabled={mode !== "view" || !form.PatientID || saving}>Delete</button>
          )}
        </div>

        {error && <div className="error">{error}</div>}

        <label>Customer Name</label>
        <input disabled={readOnly} value={form.PatientName}
          onChange={(e) => setForm({ ...form, PatientName: e.target.value })} />

        <label>Age</label>
        <input disabled={readOnly} value={form.Age}
          onChange={(e) => setForm({ ...form, Age: e.target.value })} />

        <label>Phone No</label>
        <input disabled={readOnly} value={form.PhoneNo}
          onChange={(e) => setForm({ ...form, PhoneNo: e.target.value })} />

        <div className="member-toggle">
          <label className="switch">
            <input type="checkbox" disabled={readOnly} checked={form.isMember}
              onChange={(e) => toggleMember(e.target.checked)} />
            <span className="switch-slider" />
          </label>
          <span className="member-toggle-label">Member</span>
          {form.isMember && <span className="member-id-badge">{form.memberID}</span>}
        </div>

        <label>Eye Power</label>
        <PrescriptionFields value={form.prescription} disabled={readOnly}
          onChange={(rx) => setForm((f) => ({ ...f, prescription: rx }))} />

        {mode === "view" && form.PatientID && can("DeleteCustomer") && (
          <div className="combine-patient">
            <label>Combine duplicate record into this customer</label>
            <AsyncSearchableSelect
              placeholder="Find the duplicate to combine in..."
              selected={duplicate}
              onChange={setDuplicate}
              loadOptions={loadDuplicateOptions}
            />
            <button className="btn-secondary combine-btn" disabled={!duplicate || saving} onClick={askMerge}>
              Combine into {form.PatientName || "this customer"}
            </button>
          </div>
        )}
      </div>
      {box && <MessageBox {...box} onClose={() => setBox(null)} />}
      {duplicates && (
        <DuplicateWarning
          title="Possible duplicate customer"
          intro={`These customers already have the phone number ${form.PhoneNo}:`}
          matches={duplicates}
          describe={(m) => [m.PatientName, m.PhoneNo, m.memberID && `Member ${m.memberID}`].filter(Boolean).join(" · ")}
          onSaveAnyway={doSave}
          onCancel={() => setDuplicates(null)}
        />
      )}
    </div>
  );
}
