// What a payee of this provider needs, for the payments plugin's admin form.
export const rule = "";
export const runAs = "system";

export default () => ({"label": "Stripe", "key_example": "rk_test_…", "key_hint": "A restricted key with Checkout Sessions: Write is enough.", "webhook_example": "whsec_…", "connect": true});
