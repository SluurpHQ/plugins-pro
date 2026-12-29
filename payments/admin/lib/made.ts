// The payments the admin lists: those made (paid, or paid and then refunded). A checkout opened and never finished -
// still pending, or failed once it expired - is no payment; nobody needs to see it.
export const made = (p: { status: string }) => p.status === "paid" || p.status === "refunded"
