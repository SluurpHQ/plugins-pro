// Belgian billing: invoices paid by a structured communication, `+++126/0001/42843+++`, which Belgian banks print
// on a transfer and read back to say which invoice it pays. Billing asks the plugins exporting `paymentReference`
// for the references it offers; this one is `be`.

/** Big decimal strings modulo 97, a digit at a time. */
const mod97 = (digits: string) => [...digits].reduce((r, c) => (r * 10 + Number(c)) % 97, 0);

export const paymentReference = {
  name: "be",
  label: "Belgian structured communication (+++…+++)",
  countries: ["BE"],

  /** Ten digits — the issuer's lead digit, the year's last two, the number in seven — and their remainder by 97
   * (97 for none) as the last two. The lead digit keeps two issuers' first invoices of a year from sharing one. */
  make(lead: number, year: number, seq: number): string {
    const base = `${Math.min(9, Math.max(1, lead))}${String(((year % 100) + 100) % 100).padStart(2, "0")}${String(seq % 10_000_000).padStart(7, "0")}`;
    const check = mod97(base) || 97;
    const all = `${base}${String(check).padStart(2, "0")}`;
    return `+++${all.slice(0, 3)}/${all.slice(3, 7)}/${all.slice(7, 12)}+++`;
  },
};
