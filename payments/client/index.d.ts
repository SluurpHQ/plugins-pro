declare module "sluurp" {
  export interface Payee {
    id: string;
    name: string;
    /** The provider plugin's name after `payments-`: `stripe`, `mollie`, `paddle`. */
    provider: string;
    online: boolean;
    has_key: boolean;
    has_webhook_secret: boolean;
    has_client_token?: boolean;
    /** The plugin that keeps this payee (`billing`, for its issuers), managed there. */
    plugin?: string;
  }

  export interface Payment {
    id: string;
    payee: string;
    amount_cents: number;
    currency: string;
    description: string;
    /** The app's own name for what was paid: `ticket:42`. */
    ref: string;
    /** `app`, or the plugin it was for: `plugin:billing`. */
    purpose: string;
    provider: string;
    status: "pending" | "paid" | "failed" | "refunded";
    date: string;
    by: string;
    created_at: string;
  }

  export interface PaymentsClient {
    payees(): Promise<{ items: Payee[]; currency: string; create: string | null }>;
    setPayees(body: { payees: { id?: string; name: string; provider: string; key?: string; webhook_secret?: string; client_token?: string }[]; create?: string; currency?: string }): Promise<{ items: Payee[] }>;
    providers(): Promise<{ items: { id: string; label: string; plugin: string }[] }>;
    pay(body: { payee: string; amount_cents: number; description: string; ref?: string; back: string }): Promise<{ id: string; url: string }>;
    get(id: string): Promise<Payment>;
    list(params?: { ref?: string; status?: string }): Promise<{ items: Payment[] }>;
  }

  export interface Sluurp {
    readonly payments: PaymentsClient;
  }
}
export {};
