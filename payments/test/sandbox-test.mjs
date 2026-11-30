// Checks the MonCash sandbox keys: auth, create a payment, read an order back.
// Run by the "Test MonCash sandbox" GitHub workflow with the repo secrets.
const API = "https://sandbox.moncashbutton.digicelgroup.com/Api";
const GW = "https://sandbox.moncashbutton.digicelgroup.com/Moncash-middleware";
const id = process.env.MONCASH_CLIENT_ID, secret = process.env.MONCASH_CLIENT_SECRET;
if (!id || !secret) { console.error("Missing MONCASH_SANDBOX_CLIENT_ID / MONCASH_SANDBOX_CLIENT_SECRET secrets"); process.exit(1); }

const tokRes = await fetch(`${API}/oauth/token`, {
  method: "POST",
  headers: { Authorization: "Basic " + Buffer.from(`${id}:${secret}`).toString("base64"), Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" },
  body: "scope=read,write&grant_type=client_credentials",
});
const tok = await tokRes.json().catch(() => ({}));
console.log("1. Auth:", tokRes.status, tok.access_token ? "OK (token received)" : JSON.stringify(tok));
if (!tok.access_token) process.exit(1);

const orderId = "KERV-TEST-" + Date.now();
const cpRes = await fetch(`${API}/v1/CreatePayment`, {
  method: "POST",
  headers: { Authorization: `Bearer ${tok.access_token}`, Accept: "application/json", "Content-Type": "application/json" },
  body: JSON.stringify({ amount: 50, orderId }),
});
const cp = await cpRes.json().catch(() => ({}));
const ptok = cp.payment_token && cp.payment_token.token;
console.log("2. CreatePayment:", cpRes.status, ptok ? "OK" : JSON.stringify(cp));
console.log("   Response fields:", Object.keys(cp).join(", "), cp.payment_token ? "| payment_token: " + Object.keys(cp.payment_token).join(", ") : "");
if (ptok) console.log("   Pay page (sandbox, 50 HTG test):", `${GW}/Payment/Redirect?token=${ptok}`);

const roRes = await fetch(`${API}/v1/RetrieveOrderPayment`, {
  method: "POST",
  headers: { Authorization: `Bearer ${tok.access_token}`, Accept: "application/json", "Content-Type": "application/json" },
  body: JSON.stringify({ orderId }),
});
const ro = await roRes.json().catch(() => ({}));
console.log("3. RetrieveOrderPayment (unpaid order, an error is expected):", roRes.status, JSON.stringify(ro).slice(0, 300));
if (!ptok) process.exit(1);
