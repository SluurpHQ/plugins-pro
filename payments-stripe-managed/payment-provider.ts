// What a payee of this provider needs, for the payments plugin's admin form.
export const rule = "";
export const runAs = "system";

export default () => ({"label": "Stripe Managed Payments", "key_example": "rk_test_…", "key_hint": "Turn Managed Payments on in Stripe's Dashboard (Settings, Managed Payments) and accept its terms first. A restricted key with Checkout Sessions: Write is enough.", "webhook_example": "whsec_…"});
