// Billing's part of the browser SDK, typed: `sluurp.billing` once this plugin's browser code is imported.
import "@sluurp/client";

declare module "@sluurp/client" {
  export type BillingUnit = "each" | "day" | "month" | "year";

  export interface BillingIssuer {
    id: string;
    name: string;
    address?: string;
    company_no?: string;
    vat?: string;
    iban?: string;
    bic?: string;
    email?: string;
    phone?: string;
    web?: string;
    /** `{yy}/{seq}`, `D23F-{yyyy} {seq6}`… */
    number_format?: string;
    due_days?: number;
    /** The first digit of its payment references, 1–9, its own. */
    lead?: number;
    /** One invoice per pupil (default) or per family: the children sharing the same payers. */
    group?: "" | "account" | "family";
    /** Who signs, and the paragraph on hardship. */
    signature?: string;
    notes?: string;
    provider?: "" | "stripe" | "mollie";
    /** Write-only. */
    provider_key?: string;
    webhook_secret?: string;
    online: boolean;
    has_key?: boolean;
    [key: string]: unknown;
  }

  export interface BillingItem {
    id: string;
    issuer: string;
    code: string;
    label: string;
    /** `A. Mission/1. Obligatoires`: a slash nests. */
    section: string;
    unit: BillingUnit;
    price_cents: number;
    deductible: number;
    reservable: number;
    active: number;
  }

  export interface BillingSubscription {
    id: string;
    account: string;
    item: string;
    weekdays: string;
    quantity: number;
    start: string;
    end_date: string;
    label: string;
    unit: BillingUnit;
    price_cents: number;
    issuer: string;
    section: string;
  }

  export interface BillingCharge {
    id: string;
    issuer: string;
    account: string;
    item: string;
    subscription: string;
    code: string;
    label: string;
    detail: string;
    section: string;
    quantity: number;
    unit_cents: number;
    amount_cents: number;
    date: string;
    invoice: string;
  }

  export type InvoiceStatus = "open" | "overdue" | "paid" | "cancelled";

  export interface Invoice {
    id: string;
    issuer: string;
    number: string;
    seq: number;
    year: number;
    account: string;
    date: string;
    due: string;
    period_from: string;
    period_to: string;
    /** What the period is called when not by its dates: a credit note's reason. */
    title: string;
    /** A family's invoice: every child on it, comma-separated; empty for one. */
    accounts: string;
    total_cents: number;
    previous_cents: number;
    reference: string;
    paid_cents: number;
    cancelled: number;
    reminders: number;
    reminded: string;
    status: InvoiceStatus;
  }

  export interface BillingPayment {
    id: string;
    issuer: string;
    account: string;
    invoice: string;
    amount_cents: number;
    date: string;
    method: string;
    reference: string;
    purpose: "invoice" | "wallet";
    provider: string;
    status: "pending" | "paid" | "failed";
  }

  export interface WalletEntry {
    id: string;
    issuer: string;
    account: string;
    amount_cents: number;
    kind: "topup" | "reserve" | "adjust";
    label: string;
    item: string;
    date: string;
    cancelled: number;
  }

  export interface BillingAccount {
    account: string;
    owed: Record<string, number>;
    wallet: Record<string, number>;
    open: number;
    overdue: number;
  }

  export interface BillingClient {
    get(): Promise<{
      manage: boolean;
      settings: Record<string, unknown> | null;
      issuers: BillingIssuer[];
      /** ISO 4217. */
      currency: string;
      /** `be` structured communication, `rf` ISO 11649, `none`. */
      reference: string;
    }>;
    setSettings(settings: Record<string, unknown>): Promise<unknown>;
    saveIssuer(id: string | null, issuer: Partial<BillingIssuer>): Promise<BillingIssuer>;
    deleteIssuer(id: string): Promise<unknown>;
    items(): Promise<{ items: BillingItem[] }>;
    saveItem(
      id: string | null,
      item: Omit<Partial<BillingItem>, "deductible" | "reservable" | "active"> & {
        deductible?: boolean;
        reservable?: boolean;
        active?: boolean;
      },
    ): Promise<BillingItem>;
    deleteItem(id: string): Promise<{ kept: boolean }>;
    subscriptions(params?: { account?: string }): Promise<{ subscriptions: BillingSubscription[] }>;
    subscribe(
      id: string | null,
      sub: { account?: string; accounts?: string[]; item: string; weekdays?: string; quantity?: number; start: string; end?: string },
    ): Promise<{ ids: string[] }>;
    unsubscribe(id: string): Promise<unknown>;
    charges(params?: { account?: string; status?: "open" }): Promise<{ charges: BillingCharge[] }>;
    charge(charge: {
      accounts: string[];
      item?: string;
      issuer?: string;
      code?: string;
      label?: string;
      detail?: string;
      section?: string;
      quantity?: number;
      unit_cents?: number;
      date?: string;
    }): Promise<{ charged: number; amount_cents: number }>;
    deleteCharge(id: string): Promise<unknown>;
    run(options: {
      issuer: string;
      from: string;
      to: string;
      date?: string;
      closed?: string[];
      accounts?: string[];
      title?: string;
      dry?: boolean;
    }): Promise<{
      dry: boolean;
      invoices: { id: string; number: string; account: string; total_cents: number; previous_cents: number; reference: string; lines: number }[];
      total_cents: number;
      charges_made: number;
    }>;
    invoices(params?: { account?: string; issuer?: string; status?: InvoiceStatus | "unpaid" }): Promise<{ invoices: Invoice[] }>;
    invoice(id: string): Promise<{
      invoice: Invoice;
      lines: BillingCharge[];
      payments: BillingPayment[];
      issuer: BillingIssuer;
      payers: string[];
      /** The EPC payment QR's text, while something is owed in euros to an IBAN. */
      epc: string | null;
      /** Whether it is offered as a Peppol e-invoice: the issuer is in a country that uses Peppol. */
      einvoice: boolean;
      year: { since: string; billed: { date: string; number: string; total_cents: number }[]; paid: { date: string; amount_cents: number }[] };
    }>;
    cancel(id: string): Promise<unknown>;
    /** Counted on the invoice, and emailed to its payers when mail is set up: `sent` says to how many. */
    remind(id: string): Promise<{ reminders: number; payers: string[]; sent: number }>;
    payments(params?: { account?: string }): Promise<{ payments: BillingPayment[] }>;
    record(payment: {
      invoice?: string;
      account?: string;
      issuer?: string;
      amount_cents: number;
      date?: string;
      method?: string;
      reference?: string;
      purpose?: "invoice" | "wallet";
    }): Promise<{ ids: string[] }>;
    deletePayment(id: string): Promise<unknown>;
    match(
      lines: { communication: string; amount_cents: number; date?: string; name?: string }[],
      dry?: boolean,
      issuer?: string,
    ): Promise<{ dry: boolean; matched: unknown[]; unmatched: { communication: string; amount_cents: number; date: string; name: string; why: string }[] }>;
    pay(options: { invoice?: string; account?: string; issuer?: string; amount_cents?: number; back: string }): Promise<{ id: string; url: string }>;
    check(id: string): Promise<{ status: "pending" | "paid" | "failed" }>;
    accounts(): Promise<{ accounts: BillingAccount[] }>;
    wallet(account: string): Promise<{ entries: WalletEntry[]; balance: Record<string, number> }>;
    adjustWallet(account: string, body: { issuer: string; amount_cents: number; label?: string }): Promise<{ balance: number }>;
    reserve(body: { account: string; item: string; dates: string[] }): Promise<{ reserved: string[]; balance: number }>;
    unreserve(id: string): Promise<{ balance: number }>;
    certificate(
      account: string,
      year: number,
    ): Promise<{ account: string; year: number; certificates: { issuer: BillingIssuer; lines: { label: string; quantity: number; amount_cents: number; first: string; last: string }[]; total_cents: number }[] }>;
  }

  export interface Sluurp {
    /** Issuers, catalogues, charges, invoices, payments, wallets. Amounts in cents. */
    readonly billing: BillingClient;
  }
}
