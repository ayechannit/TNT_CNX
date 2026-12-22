import { getToken, clearAuth, getRefreshToken, setTokens, setPermissions } from "../lib/authStorage";
import { createRenewer, tokenExpiresSoon } from "../lib/renewSignIn";
import { beginRequest, endRequest } from "./loadingBus";

const BASE_URL = import.meta.env.VITE_API_URL || "http://localhost:4000/api";

// Coalesce identical concurrent calls (e.g. a "Mark Paid" button double-clicked
// before the first response lands) into a single in-flight request, so a
// double-click can't create duplicate records. Keyed on method+path+body, so
// it never blocks unrelated requests - only an exact repeat while pending.
const inflightRequests = new Map();

// The access token lasts 1 hour. When it has run out, swap the refresh
// token for a new one and repeat the request once, so users stay signed in
// until they press Logout.
const renewSignIn = createRenewer({
  getRefreshToken,
  refresh: async (refreshToken) => {
    const res = await fetch(`${BASE_URL}/auth/refresh`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refreshToken }),
    });
    return { ok: res.ok, body: await res.json().catch(() => ({})) };
  },
  onRenewed: (body) => {
    setTokens(body.token, body.refreshToken);
    if (Array.isArray(body.formNames)) setPermissions(body.formNames);
  },
});

function send(path, options) {
  const token = getToken();
  return fetch(`${BASE_URL}${path}`, {
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    ...options,
  });
}

async function request(path, options = {}) {
  const method = (options.method || "GET").toUpperCase();
  const key = `${method} ${path} ${options.body || ""}`;
  if (inflightRequests.has(key)) {
    return inflightRequests.get(key);
  }

  const promise = (async () => {
    beginRequest();
    try {
      // Expired sign-in: renew first (shared by all calls made now) rather
      // than send a call that will be refused. If renewing fails, the call
      // below still goes out and the 401 handling decides.
      if (path !== "/auth/login" && tokenExpiresSoon(getToken())) await renewSignIn();
      let res = await send(path, options);
      if (res.status === 401 && path !== "/auth/login") {
        const renewed = await renewSignIn();
        if (renewed) {
          res = await send(path, options);
        } else if (renewed === null) {
          // Server unreachable: keep the sign-in, just report this request.
          throw new Error("Cannot reach the server. Check the internet connection and try again.");
        }
        if (res.status === 401) {
          clearAuth();
          window.dispatchEvent(new Event("mpos-auth-expired"));
        }
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const message = (data.errors && data.errors.join(", ")) || data.error || "Request failed";
        throw new Error(message);
      }
      return data;
    } finally {
      endRequest();
    }
  })();

  inflightRequests.set(key, promise);
  try {
    return await promise;
  } finally {
    inflightRequests.delete(key);
  }
}

function toQuery(params) {
  const usp = new URLSearchParams();
  Object.entries(params || {}).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== "") usp.set(k, v);
  });
  const s = usp.toString();
  return s ? `?${s}` : "";
}

export const api = {
  login: (username, password) => request("/auth/login", { method: "POST", body: JSON.stringify({ username, password }) }),
  getMe: () => request("/auth/me"),

  getCategories: () => request("/categories?pageSize=1000").then((r) => r.data),
  searchStock: (params) => request(`/stock${toQuery(params)}`),
  getStockByBarcode: (barcode) => request(`/stock/barcode/${encodeURIComponent(barcode)}`),
  getStock: (id) => request(`/stock/${id}`),
  getStockTotalBalance: (id) => request(`/stock/${id}/balance`),
  createStock: (body) => request("/stock", { method: "POST", body: JSON.stringify(body) }),
  updateStock: (id, body) => request(`/stock/${id}`, { method: "PUT", body: JSON.stringify(body) }),
  deleteStock: (id) => request(`/stock/${id}`, { method: "DELETE" }),

  // Soft delete (migration 006): list deleted records of one type, restore one.
  listDeletedRecords: (params) => request(`/deleted-records${toQuery(params)}`),
  restoreDeletedRecord: (type, id) => request(`/deleted-records/${type}/${id}/restore`, { method: "POST", body: JSON.stringify({}) }),

  // "Possible duplicate" checks before saving (migration 007).
  findCustomerDuplicates: (params) => request(`/customers/duplicates${toQuery(params)}`),
  findSupplierDuplicates: (params) => request(`/suppliers/duplicates${toQuery(params)}`),

  // Customer eye power, power history and merge (migration 008).
  getCustomerPrescription: (id) => request(`/customers/${encodeURIComponent(id)}/prescription`),
  getCustomerPowerHistory: (id) => request(`/customers/${encodeURIComponent(id)}/power-history`),
  mergeCustomer: (keepId, duplicateId) =>
    request(`/customers/${keepId}/merge/${duplicateId}`, { method: "POST", body: JSON.stringify({}) }),

  // Promotions (migration 010): the setup screen, and the Sale screen's code check.
  getPromotion: (id) => request(`/promotions/${id}`),
  createPromotion: (body) => request("/promotions", { method: "POST", body: JSON.stringify(body) }),
  updatePromotion: (id, body) => request(`/promotions/${id}`, { method: "PUT", body: JSON.stringify(body) }),
  checkPromotion: (params) => request(`/promotions/check${toQuery(params)}`),

  // Generic entity CRUD (Category, Supplier, Branch, ExpenseType, User, Sales Person,
  // Stock Group, Sales Target) - Customer has its own page
  listEntity: (path, params) => request(`/${path}${toQuery(params)}`),
  getEntity: (path, id) => request(`/${path}/${id}`),
  createEntity: (path, body) => request(`/${path}`, { method: "POST", body: JSON.stringify(body) }),
  updateEntity: (path, id, body) => request(`/${path}/${id}`, { method: "PUT", body: JSON.stringify(body) }),
  deleteEntity: (path, id) => request(`/${path}/${id}`, { method: "DELETE" }),

  getUserRoles: (userId) => request(`/user-roles/${userId}`),
  setUserRoles: (userId, formnames) =>
    request(`/user-roles/${userId}`, { method: "PUT", body: JSON.stringify({ formnames }) }),

  listSales: (params) => request(`/sales${toQuery(params)}`),
  getSale: (id) => request(`/sales/${id}`),
  createSale: (body) => request("/sales", { method: "POST", body: JSON.stringify(body) }),
  updateSale: (id, body) => request(`/sales/${id}`, { method: "PUT", body: JSON.stringify(body) }),
  markSalePaid: (id, accountId) => request(`/sales/${id}/mark-paid`, { method: "POST", body: JSON.stringify({ accountId: accountId || undefined }) }),
  undoSalePaid: (id) => request(`/sales/${id}/undo-paid`, { method: "POST", body: JSON.stringify({}) }),
  markSaleDelivered: (id) => request(`/sales/${id}/mark-delivered`, { method: "POST", body: JSON.stringify({}) }),
  deleteSale: (id) => request(`/sales/${id}`, { method: "DELETE" }),

  listPurchases: (params) => request(`/purchases${toQuery(params)}`),
  getPurchase: (id) => request(`/purchases/${id}`),
  createPurchase: (body) => request("/purchases", { method: "POST", body: JSON.stringify(body) }),
  updatePurchase: (id, body) => request(`/purchases/${id}`, { method: "PUT", body: JSON.stringify(body) }),
  markPurchasePaid: (id, accountId) => request(`/purchases/${id}/mark-paid`, { method: "POST", body: JSON.stringify({ accountId: accountId || undefined }) }),
  // Phase 5: cash & bank.
  listMoneyAccountOptions: () => request("/money-accounts/options"),
  listPayments: (params) => request(`/payments${toQuery(params)}`),
  // Phase 7: accounting.
  listGlAccountOptions: () => request("/gl-accounts/options"),
  listJournals: (params) => request(`/journals${toQuery(params)}`),
  postJournal: (body) => request("/journals", { method: "POST", body: JSON.stringify(body) }),
  reverseJournal: (id, date) => request(`/journals/${id}/reverse`, { method: "POST", body: JSON.stringify({ date }) }),
  getBudget: (year, branchId) => request(`/budgets${toQuery({ year, branchId })}`),
  saveBudget: (body) => request("/budgets", { method: "PUT", body: JSON.stringify(body) }),
  getAccountingSettings: () => request("/accounting-settings"),
  saveAccountingSettings: (body) => request("/accounting-settings", { method: "PUT", body: JSON.stringify(body) }),
  getOpeningBalances: () => request("/opening-balances"),
  suggestOpeningBalances: (date) => request(`/opening-balances/suggest${toQuery({ date })}`),
  saveOpeningBalances: (body) => request("/opening-balances", { method: "PUT", body: JSON.stringify(body) }),
  clearOpeningBalances: () => request("/opening-balances", { method: "DELETE" }),
  getBankRecon: (accountId, to) => request(`/bank-recon${toQuery({ accountId, to })}`),
  listBankRecons: (accountId) => request(`/bank-recon/history${toQuery({ accountId })}`),
  setBankCleared: (accountId, keys, cleared) => request("/bank-recon/clear", { method: "POST", body: JSON.stringify({ accountId, keys, cleared }) }),
  finishBankRecon: (body) => request("/bank-recon/finish", { method: "POST", body: JSON.stringify(body) }),
  undoBankRecon: (accountId) => request("/bank-recon/undo", { method: "POST", body: JSON.stringify({ accountId }) }),
  deletePurchase: (id) => request(`/purchases/${id}`, { method: "DELETE" }),

  listStockAdjustments: (params) => request(`/stock-adjustments${toQuery(params)}`),
  getStockBalance: (stockId, branchId) => request(`/stock-adjustments/balance/${stockId}?branchId=${branchId}`),
  createStockAdjustment: (body) => request("/stock-adjustments", { method: "POST", body: JSON.stringify(body) }),

  listExpenses: (params) => request(`/expenses${toQuery(params)}`),
  createExpense: (body) => request("/expenses", { method: "POST", body: JSON.stringify(body) }),
  updateExpense: (id, body) => request(`/expenses/${id}`, { method: "PUT", body: JSON.stringify(body) }),
  deleteExpense: (id) => request(`/expenses/${id}`, { method: "DELETE" }),

  listTransfers: (params) => request(`/transfers${toQuery(params)}`),
  getTransfer: (id) => request(`/transfers/${id}`),
  createTransfer: (body) => request("/transfers", { method: "POST", body: JSON.stringify(body) }),
  receiveTransfer: (id) => request(`/transfers/${id}/receive`, { method: "POST", body: JSON.stringify({}) }),
  deleteTransfer: (id) => request(`/transfers/${id}`, { method: "DELETE" }),

  listReturns: (params) => request(`/returns${toQuery(params)}`),
  getReturn: (id) => request(`/returns/${id}`),
  createReturn: (body) => request("/returns", { method: "POST", body: JSON.stringify(body) }),
  deleteReturn: (id) => request(`/returns/${id}`, { method: "DELETE" }),

  listSaleReturns: (params) => request(`/sale-returns${toQuery(params)}`),
  getSaleReturn: (id) => request(`/sale-returns/${id}`),
  createSaleReturn: (body) => request("/sale-returns", { method: "POST", body: JSON.stringify(body) }),
  deleteSaleReturn: (id) => request(`/sale-returns/${id}`, { method: "DELETE" }),

  listReports: () => request("/reports").then((r) => r.data),
  runReport: (key, params) => request(`/reports/${key}${toQuery(params)}`),
};
