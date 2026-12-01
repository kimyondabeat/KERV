// Checks the PayPal sandbox keys: auth and create an order (nothing secret is printed)
const B = "https://api-m.sandbox.paypal.com";
const id = process.env.PP_ID, secret = process.env.PP_SECRET;
console.log("Client ID set:", !!id, id ? `(length ${id.length}, starts ${id.slice(0, 4)}…)` : "", "| Secret set:", !!secret, secret ? `(length ${secret.length})` : "");
if (!id || !secret) process.exit(1);
const t = await fetch(`${B}/v1/oauth2/token`, { method: "POST", headers: { Authorization: "Basic " + Buffer.from(`${id}:${secret}`).toString("base64"), "Content-Type": "application/x-www-form-urlencoded" }, body: "grant_type=client_credentials" });
const tj = await t.json().catch(() => ({}));
console.log("1. Auth:", t.status, tj.access_token ? "OK" : JSON.stringify(tj));
if (!tj.access_token) process.exit(1);
const o = await fetch(`${B}/v2/checkout/orders`, { method: "POST", headers: { Authorization: `Bearer ${tj.access_token}`, "Content-Type": "application/json" },
  body: JSON.stringify({ intent: "CAPTURE", purchase_units: [{ amount: { currency_code: "USD", value: "29.99" } }],
    payment_source: { paypal: { experience_context: { brand_name: "KIMYONDABEAT", shipping_preference: "NO_SHIPPING", user_action: "PAY_NOW", return_url: "https://kerv-pay.kimyondabeat.workers.dev/paypal/return", cancel_url: "https://kimyondabeat.com" } } } }) });
const oj = await o.json().catch(() => ({}));
console.log("2. Create order:", o.status, oj.status || "", (oj.links || []).map(l => l.rel).join(","), oj.name ? JSON.stringify({ name: oj.name, details: oj.details, message: oj.message }) : "");
