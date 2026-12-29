// What a payment provider plugin (`payments-stripe`, `payments-mollie`, `payments-paddle`…) gives the payments plugin:
// its main module's default export. Its `payment-provider.ts` says what a payee of it needs, for the admin's form.

export interface Payee {
  id: string;
  name: string;
  /** The provider plugin's name after `payments-`: `stripe`, `mollie`, `paddle`; empty, not online. */
  provider: string;
  /** The provider's secret key. */
  key: string;
  /** What the provider signs its webhook calls with. */
  webhook_secret: string;
  /** A key the browser may see, for a provider whose checkout opens on a page of ours (Paddle's). */
  client_token: string;
}

export interface Checkout {
  /** The payment's id here, given back by the provider on every word about it. */
  id: string;
  cents: number;
  /** ISO 4217, upper case. */
  currency: string;
  /** What the payer sees they are paying for. */
  what: string;
  /** The page to come back to, `paid=<id>` already in it. */
  back: string;
  /** Where the provider may call, when it can reach this server; null on a machine it cannot. */
  webhook: string | null;
  /** A page of this server's the provider's checkout may open on (`page()` draws it). */
  page: string;
  /** Stripe Connect: the seller's connected account, and the platform's fee in cents. */
  connect: { account: string; fee: number } | null;
}

export type Standing = "paid" | "failed" | "pending";

/** What a provider's webhook call said: the payment it names (by our id, or the provider's), or a whole refund. */
export interface Word {
  payment?: string;
  providerId?: string;
  refund?: { transaction: string; why: string };
  /** The provider's id the payment goes by from now on, when paying made a new one (Lemon Squeezy: the order a checkout
   *  became). Taken while the payment is pending, before the provider is asked: asking and refunds follow it. */
  settledAs?: string;
}

export interface Provider {
  /** The payment opened at the provider: its id there, and the page to pay on. Throws the provider's own words. */
  open(payee: Payee, checkout: Checkout, env: Record<string, string>): Promise<{ providerId: string; url: string }>;
  /** How a payment stands, asked of the provider: never believed from a call's own word. */
  standing(payee: Payee, providerId: string, env: Record<string, string>): Promise<Standing>;
  /** A webhook call: what it says, or null when it is not the provider's (its signature does not hold). `env`: the
   *  app's, for a provider that asks back about what the call names. */
  webhook(payee: Payee, raw: string, headers: Record<string, string>, env?: Record<string, string>): Promise<Word | null>;
  /** A page of ours its checkout opens on, as HTML; null when the payee cannot have one. */
  page?(payee: Payee, back: string): string | null;
  /** Marketplaces: a seller's account made (or given) and the link that onboards it. */
  connect?(payee: Payee, account: string, email: string, back: string, env: Record<string, string>): Promise<{ account: string; url: string }>;
  /** Whether a seller's account may be paid yet. */
  connected?(payee: Payee, account: string, env: Record<string, string>): Promise<boolean>;
}
