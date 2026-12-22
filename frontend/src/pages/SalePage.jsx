import { useEffect, useState } from "react";
import { api } from "../api/client";
import { can } from "../lib/authStorage";
import SearchableSelect from "../components/SearchableSelect";
import AsyncSearchableSelect from "../components/AsyncSearchableSelect";
import ItemFinder from "../components/ItemFinder";
import PowerHistory from "../components/PowerHistory";
import PrescriptionFields from "../components/PrescriptionFields";
import { emptyPrescription, prescriptionFrom, hasPrescription } from "../lib/prescription";
import PaginationBar from "../components/PaginationBar";
import { printSaleVoucher } from "../lib/printVoucher";
import SaleDetailModal from "../components/SaleDetailModal";
import AddCustomerModal from "../components/AddCustomerModal";
import PhoneCallLink from "../components/PhoneCallLink";
import RowActionsMenu from "../components/RowActionsMenu";
import LoadingOverlay from "../components/LoadingOverlay";
import AccountSelect from "../components/AccountSelect";
import MarkPaidModal from "../components/MarkPaidModal";
import { EyeIcon, EditIcon, PrinterIcon, CheckCircleIcon, UndoIcon, TruckIcon, TrashIcon } from "../components/icons";
import { todayStr } from "../lib/today";
import { stockLabel } from "../lib/stockLabel";
import { MEMBER_DISCOUNT_PERCENT, memberDiscount, effectiveMemberId } from "../lib/memberDiscount";
import "./StockPage.css";
import "./UserRolePage.css";
import "../components/SearchBox.css";
import "./SalePage.css";

function toDatetimeLocal(value) {
  if (!value) return "";
  // "2026-02-05 14:30:00" -> "2026-02-05T14:30"
  return value.replace(" ", "T").slice(0, 16);
}

const emptyOptic = {
  memberid: "",
  deliverydate: "",
  ...emptyPrescription,
  deliver: false,
};

// Same maths as the server's lineDiscount (lib/promotion.js): a percent of
// the line in whole baht, or a fixed amount per unit, never more than the
// line. The server works it out again on save; this is the preview.
function promoLineDiscount(rule, qty, price) {
  const line = Number(qty) * Number(price);
  if (!rule) return 0;
  const off = rule.type === "PERCENT" ? Math.round((line * Number(rule.value)) / 100) : Number(rule.value) * Number(qty);
  return Math.max(0, Math.min(line, off));
}

export default function SalePage() {
  const [branches, setBranches] = useState([]);
  const [selectedCustomer, setSelectedCustomer] = useState(null);
  const [branchId, setBranchId] = useState("");
  const [saleDate, setSaleDate] = useState(() => todayStr());
  const [patientId, setPatientId] = useState("");
  // Who sold it (migration 009): printed as "Sold By" and used by the Sales
  // By Sales Person report. Required once the branch has an active one.
  const [salesPersons, setSalesPersons] = useState([]);
  const [salesPersonId, setSalesPersonId] = useState("");
  const [items, setItems] = useState([]);
  const [discount, setDiscount] = useState(0);
  // Promotion code (migration 010). promo = { code, items: [{stockId, type,
  // value}] } once applied; while applied the discount comes from it and no
  // member discount is used.
  const [promoCode, setPromoCode] = useState("");
  const [promo, setPromo] = useState(null);
  const [promoError, setPromoError] = useState("");
  const [promoBusy, setPromoBusy] = useState(false);
  const [tax, setTax] = useState(0);
  const [paid, setPaid] = useState(0);
  // Where the money paid went (blank = the branch's cash drawer).
  const [accountId, setAccountId] = useState("");
  const [payingSale, setPayingSale] = useState(null);
  const [note, setNote] = useState("");
  const [optic, setOptic] = useState(emptyOptic);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  const [editingSaleId, setEditingSaleId] = useState(null);
  const [editingSaleCode, setEditingSaleCode] = useState("");
  const [viewingSale, setViewingSale] = useState(null);
  const [customerSearchText, setCustomerSearchText] = useState("");
  const [showAddCustomer, setShowAddCustomer] = useState(false);

  // Member discount (no OTP in CNX): a member customer gets
  // MEMBER_DISCOUNT_PERCENT off automatically; a non-member can use a chosen
  // member's card. The amount follows the subtotal until the cashier types
  // a discount themselves (discountTyped), then it stays as typed.
  const [chosenMember, setChosenMember] = useState(null); // {value,label,raw}
  const [savedMemberId, setSavedMemberId] = useState(""); // member card on the sale being edited
  const [discountTyped, setDiscountTyped] = useState(false);

  const [history, setHistory] = useState([]);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [historySearch, setHistorySearch] = useState("");
  const [historyView, setHistoryView] = useState("paid"); // paid | unpaid | order
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [historyError, setHistoryError] = useState("");
  const [historyLoading, setHistoryLoading] = useState(false);
  const [counts, setCounts] = useState({ paid: null, unpaid: null, order: null });

  useEffect(() => {
    api.listEntity("branches", { pageSize: 1000 }).then((r) => {
      setBranches(r.data);
      if (r.data.length > 0) setBranchId(r.data[0].id);
    }).catch((e) => setError(e.message));
    api.listEntity("sales-persons", { pageSize: 1000 }).then((r) => setSalesPersons(r.data)).catch(() => setSalesPersons([]));
  }, []);

  // Active sales persons of this branch (blank branch = every branch); the
  // one already on a sale being edited stays listed even if not.
  const salesPersonOptions = salesPersons
    .filter((sp) => String(sp.SalesPersonID) === String(salesPersonId)
      || (sp.Status !== "inactive" && (!sp.BranchID || String(sp.BranchID) === String(branchId))))
    .map((sp) => ({ value: sp.SalesPersonID, label: sp.Name }));

  // Customers are searched from the server as the user types rather than
  // preloaded in full - the list can grow far larger than is reasonable to
  // fetch and filter client-side (unlike branches, which stay small).
  function loadCustomerOptions(q) {
    return api.listEntity("customers", { q, pageSize: 20 }).then((r) =>
      r.data.map((c) => ({
        value: c.PatientID,
        label: `${c.PatientName}${c.memberID ? " (Member)" : ""}`,
        raw: c,
      }))
    );
  }

  // Only customers with a member ID can lend their card to a non-member.
  function loadMemberOptions(q) {
    return api.listEntity("customers", { q, pageSize: 20, membersOnly: 1 }).then((r) =>
      r.data.map((c) => ({
        value: c.PatientID,
        label: [c.PatientName, c.PhoneNo, `Member: ${c.memberID}`].filter(Boolean).join(" - "),
        raw: c,
      }))
    );
  }

  function loadHistory(viewOverride) {
    const view = viewOverride || historyView;
    setHistoryLoading(true);
    api.listSales({ q: historySearch, page, pageSize, view, fromDate, toDate }).then((r) => {
      setHistory(r.data);
      setTotalPages(r.totalPages);
      setTotal(r.total);
      setCounts((c) => ({ ...c, [view]: r.total }));
    }).catch((e) => setHistoryError(e.message)).finally(() => setHistoryLoading(false));
  }

  // loadHistory only fills in the count for whichever tab is currently
  // active, so the other two tabs' counts stayed blank until the user
  // clicked into them. Fetch all three (pageSize: 1 - only the total is
  // needed) whenever a filter that affects counts changes.
  function loadCounts() {
    ["paid", "unpaid", "order"].forEach((view) => {
      api.listSales({ q: historySearch, page: 1, pageSize: 1, view, fromDate, toDate })
        .then((r) => setCounts((c) => ({ ...c, [view]: r.total })))
        .catch(() => {});
    });
  }

  useEffect(() => {
    const t = setTimeout(loadHistory, 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [historySearch, page, pageSize, historyView, fromDate, toDate]);

  useEffect(() => {
    const t = setTimeout(loadCounts, 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [historySearch, fromDate, toDate]);

  useEffect(() => { setPage(1); }, [historyView, fromDate, toDate, historySearch, pageSize]);

  async function handleMarkPaid(sale, payAccountId) {
    setPayingSale(null);
    setHistoryError("");
    try {
      await api.markSalePaid(sale.SaleID, payAccountId);
      loadHistory();
    } catch (err) {
      setHistoryError(err.message);
    }
  }

  async function handleUndoPaid(saleId) {
    if (!window.confirm("Are you sure you want to unpaid this voucher?")) return;
    setHistoryError("");
    try {
      await api.undoSalePaid(saleId);
      loadHistory();
    } catch (err) {
      setHistoryError(err.message);
    }
  }

  async function handleDeliver(saleId) {
    if (!window.confirm("Are you sure you want to mark this order as delivered?")) return;
    setHistoryError("");
    try {
      await api.markSaleDelivered(saleId);
      loadHistory();
    } catch (err) {
      setHistoryError(err.message);
    }
  }

  async function handleDeleteSale(saleId) {
    if (!window.confirm("Are you sure you want to delete this voucher? Its stock is put back. It can be restored from the Deleted Records screen.")) return;
    setHistoryError("");
    try {
      await api.deleteSale(saleId);
      loadHistory();
    } catch (err) {
      setHistoryError(err.message);
    }
  }

  async function handlePrint(saleId) {
    try {
      const sale = await api.getSale(saleId);
      printSaleVoucher(sale);
    } catch (err) {
      setHistoryError(err.message);
    }
  }

  async function handleView(saleId) {
    setHistoryError("");
    try {
      const sale = await api.getSale(saleId);
      setViewingSale(sale);
    } catch (err) {
      setHistoryError(err.message);
    }
  }

  async function handleEdit(saleId) {
    setError("");
    setMessage("");
    try {
      const sale = await api.getSale(saleId);
      setEditingSaleId(sale.SaleID);
      setEditingSaleCode(sale.SaleCode);
      setBranchId(sale.BranchID);
      setSaleDate((sale.SaleDate || "").slice(0, 10));
      setPatientId(sale.PatientID);
      api.getEntity("customers", sale.PatientID).then(setSelectedCustomer).catch(() => {});
      setDiscount(Number(sale.Discount) || 0);
      // Keep the saved discount as it is; don't recompute it on edit.
      setDiscountTyped(true);
      setChosenMember(null);
      setSavedMemberId(sale.optic?.memberid || "");
      setPromoError("");
      if (sale.PromotionCode) {
        setPromoCode(sale.PromotionCode);
        setPromo({ code: sale.PromotionCode, items: sale.promotionItems || [] });
      } else {
        setPromoCode("");
        setPromo(null);
      }
      setSalesPersonId(sale.SalesPersonID || "");
      setTax(Number(sale.Tax) || 0);
      setPaid(Number(sale.Paid) || 0);
      setAccountId(sale.accountId || "");
      setNote(sale.Note || "");
      setItems(
        sale.items.map((d) => ({
          stockId: Number(d.StockCode),
          stockName: d.StockName,
          stockCode: d.StockItemCode,
          qty: Number(d.Qty),
          price: Number(d.Price),
        }))
      );
      if (sale.optic) {
        setOptic({
          memberid: sale.optic.memberid || "",
          deliverydate: toDatetimeLocal(sale.optic.deliverydate),
          ...prescriptionFrom(sale.optic),
          deliver: sale.optic.status === "deliver",
        });
      } else {
        setOptic(emptyOptic);
      }
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (err) {
      setError(err.message);
    }
  }

  function handleCustomerCreated(customer) {
    changeCustomer({ value: customer.PatientID, raw: customer });
    setShowAddCustomer(false);
  }

  function addItem(stock) {
    setItems((prev) => {
      const existing = prev.find((i) => i.stockId === stock.StockID);
      if (existing) {
        return prev.map((i) => i.stockId === stock.StockID ? { ...i, qty: i.qty + 1 } : i);
      }
      return [...prev, {
        stockId: stock.StockID,
        stockName: stock.StockName,
        stockCode: stock.StockCode,
        qty: 1,
        price: Number(stock.sellprice) || 0,
      }];
    });
  }

  function updateItem(stockId, field, value) {
    setItems((prev) => prev.map((i) => i.stockId === stockId ? { ...i, [field]: value } : i));
  }

  function removeItem(stockId) {
    setItems((prev) => prev.filter((i) => i.stockId !== stockId));
  }

  function toggleDeliver(checked) {
    setOptic((o) => ({ ...o, deliver: checked, deliverydate: checked ? o.deliverydate : "" }));
  }

  const itemsTotal = items.reduce((sum, i) => sum + Number(i.qty) * Number(i.price), 0);
  const isSelfMember = !!selectedCustomer?.memberID;
  // A promotion and a member discount never go together: no member card is
  // recorded while a promotion is applied.
  const memberId = promo ? "" : effectiveMemberId(selectedCustomer, chosenMember?.raw, savedMemberId);

  useEffect(() => {
    if (discountTyped) return;
    setDiscount(memberId ? memberDiscount(itemsTotal) : 0);
  }, [memberId, itemsTotal, discountTyped]);

  function changeCustomer(opt) {
    setPatientId(opt ? opt.value : "");
    setSelectedCustomer(opt ? opt.raw : null);
    // A different customer: their own membership (or none) decides again.
    setChosenMember(null);
    setSavedMemberId("");
    setDiscountTyped(false);
  }

  function changeChosenMember(opt) {
    setChosenMember(opt);
    setSavedMemberId("");
    setDiscountTyped(false);
  }
  const promoDiscount = promo
    ? items.reduce((sum, i) => sum + promoLineDiscount(promo.items.find((r) => Number(r.stockId) === Number(i.stockId)), i.qty, i.price), 0)
    : 0;
  const effectiveDiscount = promo ? promoDiscount : Number(discount || 0);
  const totalAmount = itemsTotal - effectiveDiscount + Number(tax || 0);
  const leftover = totalAmount - Number(paid || 0);

  async function applyPromo() {
    const code = promoCode.trim();
    if (!code) return;
    if (!branchId) { setPromoError("Choose the branch first."); return; }
    setPromoBusy(true);
    setPromoError("");
    try {
      const r = await api.checkPromotion({ code, branchId, date: saleDate });
      setChosenMember(null);
      setSavedMemberId("");
      setPromo({ code: r.promotion.Code, items: r.items });
      setPromoCode(r.promotion.Code);
    } catch (err) {
      setPromoError(err.message);
    } finally {
      setPromoBusy(false);
    }
  }

  function removePromo() {
    setPromo(null);
    setPromoCode("");
    setPromoError("");
    // Back to the automatic member discount (if any).
    setDiscountTyped(false);
  }

  function resetForm() {
    setSaleDate(todayStr());
    setPatientId("");
    setSalesPersonId("");
    setSelectedCustomer(null);
    setItems([]);
    setDiscount(0);
    setPromo(null);
    setPromoCode("");
    setPromoError("");
    setDiscountTyped(false);
    setChosenMember(null);
    setSavedMemberId("");
    setTax(0);
    setPaid(0);
    setAccountId("");
    setNote("");
    setOptic(emptyOptic);
    setEditingSaleId(null);
    setEditingSaleCode("");
  }

  async function save() {
    setError("");
    setMessage("");
    if (!patientId) { setError("Please select a customer."); return; }
    if (!salesPersonId && salesPersonOptions.length > 0) { setError("Please choose the Sales Person."); return; }
    if (items.length === 0) { setError("Add at least one item."); return; }
    if (optic.deliver && !optic.deliverydate) { setError("Please fill in the Delivery Date, or uncheck \"To be delivered\"."); return; }
    if (promoCode.trim() && !promo) { setError("Press Apply for the promotion code, or clear it."); return; }

    setSaving(true);
    try {
      const body = {
        branchId,
        saleDate,
        patientId,
        salesPersonId: salesPersonId || null,
        discount: effectiveDiscount,
        promotionCode: promo ? promo.code : "",
        tax: Number(tax) || 0,
        paid: Number(paid) || 0,
        accountId: accountId || undefined,
        note,
        items: items.map((i) => ({ stockId: i.stockId, qty: Number(i.qty), price: Number(i.price) })),
        // Any power field counts (it used to be Sphere only, which dropped a
        // sale's Cylinder/Axis/Prism/PD/ADD when no Sphere was entered).
        optic: memberId || optic.deliverydate || hasPrescription(optic)
          ? { ...optic, memberid: memberId } : null,
      };
      const result = editingSaleId
        ? await api.updateSale(editingSaleId, body)
        : await api.createSale(body);
      setMessage(`Sale ${result.saleCode} ${editingSaleId ? "updated" : "saved"} - Total ${result.totalAmount.toLocaleString()}, ${result.status}.`);
      resetForm();

      // Jump the history list to the filter matching what was just saved:
      // a fully paid sale (PAID) -> "Paid" tab, one with a balance (LEFTOVER)
      // -> "Unpaid" tab, so the new voucher is visible in the active filter.
      const savedView = result.status === "PAID" ? "paid" : "unpaid";
      setPage(1);
      setHistoryView(savedView);
      loadHistory(savedView);
      loadCounts();

      // Open the print dialog for the voucher that was just saved.
      handlePrint(result.saleId);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="sale-page">
      <div className="sale-top-row">
        <div className="sale-field">
          <label>Branch</label>
          <SearchableSelect
            value={branchId}
            onChange={setBranchId}
            options={branches.map((b) => ({ value: b.id, label: b.branchname }))}
            isClearable={false}
          />
        </div>
        <div className="sale-field">
          <label>Sale Date</label>
          <input type="date" className="sale-date-input" value={saleDate}
            onChange={(e) => setSaleDate(e.target.value)} />
        </div>
        {(salesPersonOptions.length > 0 || salesPersonId) && (
          <div className="sale-field">
            <label>Sales Person <span className="required-mark">*</span></label>
            <SearchableSelect
              value={salesPersonId}
              onChange={setSalesPersonId}
              options={salesPersonOptions}
              placeholder="Choose..."
            />
          </div>
        )}
        <div className="sale-field sale-field-wide">
          <label>Customer</label>
          <div className="customer-field-row">
            <AsyncSearchableSelect
              placeholder="Search a customer by name, phone, or member ID..."
              selected={selectedCustomer ? { value: selectedCustomer.PatientID, label: `${selectedCustomer.PatientName}${selectedCustomer.memberID ? " (Member)" : ""}` } : null}
              onChange={changeCustomer}
              onInputChange={setCustomerSearchText}
              noOptionsMessage={() => "No customer found - use \"+ New\" to add one"}
              loadOptions={loadCustomerOptions}
            />
            {can("CreateCustomer") && (
              <button type="button" className="btn-secondary customer-add-btn" onClick={() => setShowAddCustomer(true)}>
                + New
              </button>
            )}
          </div>
          {selectedCustomer && (selectedCustomer.PhoneNo || selectedCustomer.Age) && (
            <div className="customer-phone-row">
              <PhoneCallLink phone={selectedCustomer.PhoneNo} />
              {selectedCustomer.Age && <span className="customer-age">Age: {selectedCustomer.Age}</span>}
            </div>
          )}
        </div>
      </div>

      {payingSale && (
        <MarkPaidModal voucher={payingSale.SaleCode} branchId={payingSale.BranchID} moneyIn
          onConfirm={(acc) => handleMarkPaid(payingSale, acc)} onCancel={() => setPayingSale(null)} />
      )}
      {showAddCustomer && (
        <AddCustomerModal
          initialName={customerSearchText}
          onClose={() => setShowAddCustomer(false)}
          onCreated={handleCustomerCreated}
        />
      )}

      {editingSaleId && (
        <div className="editing-banner">
          Editing sale <strong>{editingSaleCode}</strong>
          <button className="btn-secondary editing-cancel-btn" onClick={resetForm}>Cancel Edit</button>
        </div>
      )}

      <ItemFinder onSelect={addItem} placeholder="Scan barcode or search item to add..." />

      {error && <div className="error">{error}</div>}
      {message && <div className="role-success">{message}</div>}

      <table className="sale-cart">
        <thead>
          <tr>
            <th>Item</th>
            <th>Qty</th>
            <th>Price</th>
            <th>Amount</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {items.map((i) => (
            <tr key={i.stockId}>
              <td>{stockLabel(i.stockCode, i.stockName)}</td>
              <td>
                <input type="number" className="cart-qty" value={i.qty}
                  onChange={(e) => updateItem(i.stockId, "qty", e.target.value)} />
              </td>
              <td>
                <input type="number" className="cart-price" value={i.price}
                  onChange={(e) => updateItem(i.stockId, "price", e.target.value)} />
              </td>
              <td className="num">{(i.qty * i.price).toLocaleString()}</td>
              <td>
                <button className="cart-remove" onClick={() => removeItem(i.stockId)}>&#10005;</button>
              </td>
            </tr>
          ))}
          {items.length === 0 && (
            <tr><td colSpan={5} className="muted">No items added yet.</td></tr>
          )}
        </tbody>
      </table>

      <div className="sale-bottom">
        <div className="sale-optic role-group">
          <h3>Optic Details (optional)</h3>
          <div className="delivery-row">
            <label className="checkbox-label optic-deliver">
              <input type="checkbox" checked={optic.deliver} onChange={(e) => toggleDeliver(e.target.checked)} />
              To be delivered
            </label>
            <label className="optic-delivery-date">
              <span className="field-label-text">
                Delivery Date{optic.deliver && <span className="required-mark"> *</span>}
              </span>
              <input type="datetime-local" disabled={!optic.deliver} value={optic.deliverydate}
                onChange={(e) => setOptic({ ...optic, deliverydate: e.target.value })} />
            </label>
          </div>

          <div className="member-discount-panel">
            {promo ? (
              <span className="muted">Promotion {promo.code} is applied - a member discount can't be used with it.</span>
            ) : !selectedCustomer ? (
              <span className="muted">Select a customer to see member discount options.</span>
            ) : isSelfMember ? (
              <span className="member-self-label">This customer is a member.</span>
            ) : (
              <div className="member-choose-row">
                <span className="field-label-text">Not a member - use another member's discount instead:</span>
                <AsyncSearchableSelect
                  placeholder="Search a member by name, phone, or member ID..."
                  selected={chosenMember}
                  onChange={changeChosenMember}
                  loadOptions={loadMemberOptions}
                />
              </div>
            )}
            {memberId && (
              <div className="member-applied-row">
                <span className="member-id-pill">Member ID: {memberId}</span>
                <span className="member-discount-note">
                  {discountTyped ? "Discount entered by hand" : `${MEMBER_DISCOUNT_PERCENT}% member discount applied`}
                </span>
                {!isSelfMember && (savedMemberId || chosenMember) && (
                  <button type="button" className="btn-secondary" onClick={() => changeChosenMember(null)}>Remove</button>
                )}
              </div>
            )}
          </div>

          {/* The customer's earlier power (registration + past sales); "Use" copies a line in. */}
          <PowerHistory key={patientId || "none"} customerId={patientId} onUse={(p) => setOptic({ ...optic, ...p })} />

          <PrescriptionFields value={optic} onChange={setOptic} />
        </div>

        <div className="sale-summary role-group">
          <h3>Payment Info</h3>

          <div className="summary-field">
            <label>Note</label>
            <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optional note..." />
          </div>

          <div className="summary-rows">
            <div className="summary-row">
              <span className="summary-label">Subtotal</span>
              <span className="summary-value">{itemsTotal.toLocaleString()}</span>
            </div>
            <div className="summary-field promo-field">
              <label>Promotion Code</label>
              <div className="promo-row">
                <input value={promoCode} disabled={!!promo} placeholder="Type a code..."
                  onChange={(e) => { setPromoCode(e.target.value.toUpperCase()); setPromoError(""); }}
                  onKeyDown={(e) => { if (e.key === "Enter") applyPromo(); }} />
                {promo ? (
                  <button type="button" className="btn-secondary" onClick={removePromo}>Remove</button>
                ) : (
                  <button type="button" className="btn-secondary" onClick={applyPromo} disabled={promoBusy || !promoCode.trim()}>
                    {promoBusy ? "Checking..." : "Apply"}
                  </button>
                )}
              </div>
              {promoError && <div className="error">{promoError}</div>}
            </div>
            <div className="summary-row">
              <span className="summary-label">Discount{promo ? ` (${promo.code})` : ""}</span>
              <input type="number" className="summary-input" value={promo ? promoDiscount : discount} disabled={!!promo}
                onChange={(e) => { setDiscount(e.target.value); setDiscountTyped(true); }} />
            </div>
            <div className="summary-row">
              <span className="summary-label">Tax</span>
              <input type="number" className="summary-input" value={tax} onChange={(e) => setTax(e.target.value)} />
            </div>
            <div className="summary-divider" />
            <div className="summary-row total-row">
              <span className="summary-label">Total</span>
              <span className="summary-value">{totalAmount.toLocaleString()}</span>
            </div>
            <div className="summary-row">
              <span className="summary-label">Paid</span>
              <input type="number" className="summary-input" value={paid} onChange={(e) => setPaid(e.target.value)} />
            </div>
            <div className="summary-row">
              <span className="summary-label">Paid To</span>
              <AccountSelect value={accountId} onChange={setAccountId} branchId={branchId} />
            </div>
            <div className="summary-row leftover-row">
              <span className="summary-label">Leftover</span>
              <span className="summary-value">{leftover.toLocaleString()}</span>
            </div>
          </div>

          <button className="btn-primary sale-save" onClick={save} disabled={saving}>
            {saving ? "Saving..." : editingSaleId ? "Update Sale" : "Save Sale"}
          </button>
        </div>
      </div>

      <div className="sale-history">
        <h3>Sale List</h3>

        <div className="sale-list-tabs">
          <button className={historyView === "paid" ? "active" : ""} onClick={() => setHistoryView("paid")}>
            Paid{counts.paid !== null ? ` (${counts.paid})` : ""}
          </button>
          <button className={historyView === "unpaid" ? "active" : ""} onClick={() => setHistoryView("unpaid")}>
            Unpaid{counts.unpaid !== null ? ` (${counts.unpaid})` : ""}
          </button>
          <button className={historyView === "order" ? "active" : ""} onClick={() => setHistoryView("order")}>
            To Deliver{counts.order !== null ? ` (${counts.order})` : ""}
          </button>
        </div>

        <div className="sale-list-filters">
          <input className="search-box-input sale-history-search" placeholder="Search sale code or customer..."
            value={historySearch} onChange={(e) => setHistorySearch(e.target.value)} />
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

        {historyError && <div className="error">{historyError}</div>}

        <div className="history-table-wrap">
          <LoadingOverlay show={historyLoading} />
        <table>
          <thead>
            <tr>
              <th>Sale Code</th>
              <th>Date</th>
              <th>Customer</th>
              <th>Total</th>
              <th>Paid</th>
              <th>Leftover</th>
              {historyView === "order" && <th>Delivery Date</th>}
              <th>Status</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {history.map((h) => (
              <tr key={h.SaleID}>
                <td>{h.SaleCode}</td>
                <td>{h.SaleDate ? h.SaleDate.slice(0, 10) : ""}</td>
                <td>{h.PatientName}</td>
                <td className="num">{Number(h.TotalAmount).toLocaleString()}</td>
                <td className="num">{Number(h.Paid).toLocaleString()}</td>
                <td className="num">{Number(h.LeftOver).toLocaleString()}</td>
                {historyView === "order" && <td>{h.deliverydate ? h.deliverydate.slice(0, 16).replace("T", " ") : ""}</td>}
                <td>{h.Status}</td>
                <td className="sale-actions">
                  <RowActionsMenu
                    actions={[
                      { label: "View", icon: <EyeIcon />, onClick: () => handleView(h.SaleID) },
                      ...(can("EditSale") && h.Status !== "RETURN"
                        ? [{ label: "Edit", icon: <EditIcon />, onClick: () => handleEdit(h.SaleID) }]
                        : []),
                      { label: "Print", icon: <PrinterIcon />, onClick: () => handlePrint(h.SaleID) },
                      ...(historyView === "unpaid"
                        ? [{ label: "Mark Paid", icon: <CheckCircleIcon />, onClick: () => setPayingSale(h) }]
                        : []),
                      ...(historyView === "paid"
                        ? [{ label: "Undo Paid", icon: <UndoIcon />, onClick: () => handleUndoPaid(h.SaleID) }]
                        : []),
                      ...(historyView === "order"
                        ? [{ label: "Mark Delivered", icon: <TruckIcon />, onClick: () => handleDeliver(h.SaleID) }]
                        : []),
                      ...(can("DeleteSale") && h.Status !== "RETURN"
                        ? [{ label: "Delete", icon: <TrashIcon />, onClick: () => handleDeleteSale(h.SaleID), danger: true }]
                        : []),
                    ]}
                  />
                </td>
              </tr>
            ))}
            {history.length === 0 && !historyLoading && (
              <tr><td colSpan={9} className="muted">No sales found.</td></tr>
            )}
          </tbody>
        </table>
        </div>
        <PaginationBar page={page} totalPages={totalPages} total={total} pageSize={pageSize}
          onPageChange={setPage} onPageSizeChange={setPageSize} />
      </div>

      {viewingSale && <SaleDetailModal sale={viewingSale} onClose={() => setViewingSale(null)} />}
    </div>
  );
}
