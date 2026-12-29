// Billing's part of the browser SDK, `sluurp.billing`: there wherever this plugin's browser code is imported.
import { Sluurp } from "@sluurp/client";

/**
 * Billing: issuers and their catalogues, charges, invoices, payments,
 * wallets. Amounts are cents.
 *
 *     const { invoices } = await sluurp.billing.invoices({ status: "unpaid" });
 *     const { url } = await sluurp.billing.pay({ invoice: invoices[0].id, back: location.href });
 */
Sluurp.extend("billing", function () {
  const client = this;
  const e = encodeURIComponent;
  const q = (params = {}) => {
    const s = new URLSearchParams(Object.entries(params).filter(([, v]) => v != null && v !== "")).toString();
    return s ? `?${s}` : "";
  };
  const put = (path, body) => client.send(path, { method: "PUT", body });
  const post = (path, body = {}) => client.send(path, { method: "POST", body });
  const del = (path) => client.send(path, { method: "DELETE" });
  return {
    /** Whether one manages billing, the settings if so, and the issuers. */
    get: () => client.send("/billing"),
    setSettings: (settings) => put("/billing", settings),
    saveIssuer: (id, issuer) => put(`/billing/issuers/${e(id ?? "new")}`, issuer),
    deleteIssuer: (id) => del(`/billing/issuers/${e(id)}`),
    items: () => client.send("/billing/items"),
    saveItem: (id, item) => put(`/billing/items/${e(id ?? "new")}`, item),
    deleteItem: (id) => del(`/billing/items/${e(id)}`),
    subscriptions: (params) => client.send(`/billing/subscriptions${q(params)}`),
    subscribe: (id, sub) => put(`/billing/subscriptions/${e(id ?? "new")}`, sub),
    unsubscribe: (id) => del(`/billing/subscriptions/${e(id)}`),
    charges: (params) => client.send(`/billing/charges${q(params)}`),
    charge: (charge) => post("/billing/charges", charge),
    deleteCharge: (id) => del(`/billing/charges/${e(id)}`),
    /** Bill a period: subscriptions counted, open charges invoiced. `dry` looks only. */
    run: (options) => post("/billing/run", options),
    invoices: (params) => client.send(`/billing/invoices${q(params)}`),
    invoice: (id) => client.send(`/billing/invoices/${e(id)}`),
    cancel: (id) => post(`/billing/invoices/${e(id)}/cancel`),
    remind: (id) => post(`/billing/invoices/${e(id)}/remind`),
    payments: (params) => client.send(`/billing/payments${q(params)}`),
    record: (payment) => post("/billing/payments", payment),
    deletePayment: (id) => del(`/billing/payments/${e(id)}`),
    /** Bank statement lines matched by structured communication. */
    match: (lines, dry = false, issuer = "") => post("/billing/payments/match", { lines, dry, issuer }),
    /** Start paying online; go to `url`, and back to `back` with `?paid=<id>`. */
    pay: (options) => post("/billing/pay", options),
    check: (id) => post(`/billing/payments/${e(id)}/check`),
    accounts: () => client.send("/billing/accounts"),
    wallet: (account) => client.send(`/billing/wallet/${e(account)}`),
    adjustWallet: (account, body) => post(`/billing/wallet/${e(account)}`, body),
    reserve: (body) => post("/billing/reservations", body),
    unreserve: (id) => del(`/billing/reservations/${e(id)}`),
    certificate: (account, year) => client.send(`/billing/certificates/${e(account)}/${e(year)}`),
  };
});
