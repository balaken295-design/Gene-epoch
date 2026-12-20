export default async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Method not allowed" });
  }
  const clean = (v, n) => typeof v === "string" ? v.trim().slice(0, n) : "";
  const name = clean(req.body?.name, 120);
  const email = clean(req.body?.email, 254);
  const college = clean(req.body?.college, 180);
  const track = clean(req.body?.track, 180);
  const utr = clean(req.body?.utr, 80);
  const amount = clean(String(req.body?.amount || ""), 10);
  if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !track ||
      !/^[A-Za-z0-9-]{8,80}$/.test(utr) || !["3000", "10000"].includes(amount)) {
    return res.status(400).json({ error: "Please check your details and enter a valid UPI transaction reference." });
  }
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.RESEND_FROM_EMAIL;
  if (!apiKey || !from) {
    return res.status(503).json({ error: "Email service is not configured. Please contact Gene Epoch." });
  }
  const details = [
    "Gene Epoch UPI payment submitted — PENDING VERIFICATION",
    "",
    "Student: " + name,
    "Email: " + email,
    "College: " + (college || "Not provided"),
    "Programme: " + track,
    "Amount reported: ₹" + Number(amount).toLocaleString("en-IN"),
    "UPI transaction reference / UTR: " + utr,
    "",
    "This is a payment claim, not proof of successful payment. Verify the transaction in the receiving bank account before confirming the seat."
  ].join("\n");
  const payloads = [
    { to: "geneepoch@gmail.com", subject: "UPI payment submitted — verify " + name, text: details },
    { to: email, subject: "Gene Epoch received your payment details — verification pending", text:
      "Hello " + name + ",\n\nWe have received your UPI transaction details for Gene Epoch. Your payment is NOT yet confirmed. Our team will verify the transaction in the receiving account and contact you with the result.\n\n" + details }
  ];
  try {
    for (let i = 0; i < payloads.length; i++) {
      const p = payloads[i];
      const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: "Bearer " + apiKey, "Content-Type": "application/json" },
        body: JSON.stringify({ from, to: [p.to], subject: p.subject, text: p.text })
      });
      if (!response.ok) {
        console.error("UPI submission email failed:", response.status, await response.text());
        return res.status(502).json({ error: "Your details could not be emailed. Please contact Gene Epoch directly." });
      }
    }
    return res.status(200).json({ ok: true, status: "pending_verification" });
  } catch (error) {
    console.error("UPI submission error:", error);
    return res.status(502).json({ error: "Unable to submit payment details right now." });
  }
}