import { createHmac, timingSafeEqual } from "node:crypto";

const HOST_EMAIL = "geneepoch@gmail.com";

function safe(value, max = 300) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function amountInRupees(paise) {
  return (Number(paise || 0) / 100).toLocaleString("en-IN", {
    style: "currency",
    currency: "INR"
  });
}

async function sendEmail({ apiKey, from, to, subject, html, text, idempotencyKey }) {
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + apiKey,
      "Content-Type": "application/json",
      "Idempotency-Key": idempotencyKey
    },
    body: JSON.stringify({ from, to: [to], subject, html, text })
  });

  if (!response.ok) {
    const detail = await response.text();
    console.error("Resend delivery failed:", response.status, detail);
    throw new Error("Email delivery failed");
  }
  return response.json();
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Method not allowed" });
  }

  const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET;
  const keyId = process.env.RAZORPAY_KEY_ID;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;
  const resendKey = process.env.RESEND_API_KEY;
  const from = process.env.RESEND_FROM_EMAIL;

  if (!webhookSecret || !keyId || !keySecret || !resendKey || !from) {
    console.error("Payment email webhook is missing required environment variables.");
    return res.status(503).json({ error: "Payment email service is not configured." });
  }

  // Razorpay signs the exact raw request body. Never verify a re-serialized JSON body.
  const rawBody = req.rawBody || (typeof req.body === "string" ? Buffer.from(req.body) : null);
  if (!rawBody || !Buffer.isBuffer(rawBody)) {
    return res.status(400).json({ error: "Raw webhook body is required for signature verification." });
  }

  const signature = req.headers["x-razorpay-signature"];
  if (typeof signature !== "string") {
    return res.status(400).json({ error: "Missing Razorpay signature." });
  }

  const expected = createHmac("sha256", webhookSecret).update(rawBody).digest();
  let supplied;
  try {
    supplied = Buffer.from(signature, "hex");
  } catch {
    return res.status(400).json({ error: "Invalid webhook signature." });
  }
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
    return res.status(400).json({ error: "Invalid webhook signature." });
  }

  let event;
  try {
    event = JSON.parse(rawBody.toString("utf8"));
  } catch {
    return res.status(400).json({ error: "Invalid webhook JSON." });
  }

  // Ignore non-success events. The webhook is the source of truth, not the browser.
  if (!["payment.captured", "order.paid"].includes(event.event)) {
    return res.status(200).json({ received: true, ignored: true });
  }

  const payment = event.payload?.payment?.entity;
  const orderId = safe(payment?.order_id || event.payload?.order?.entity?.id, 80);
  const paymentId = safe(payment?.id, 80);
  if (!orderId || !paymentId) {
    return res.status(200).json({ received: true, ignored: true, reason: "Missing payment/order reference." });
  }

  try {
    const orderResponse = await fetch("https://api.razorpay.com/v1/orders/" + encodeURIComponent(orderId), {
      headers: {
        Authorization: "Basic " + Buffer.from(keyId + ":" + keySecret).toString("base64")
      }
    });
    if (!orderResponse.ok) {
      console.error("Could not retrieve Razorpay order:", orderResponse.status, await orderResponse.text());
      return res.status(502).json({ error: "Could not verify the paid order." });
    }

    const order = await orderResponse.json();
    if (order.status !== "paid" || (payment.order_id && payment.order_id !== order.id)) {
      return res.status(200).json({ received: true, ignored: true, reason: "Order is not paid." });
    }

    const notes = order.notes || {};
    const payerEmail = safe(notes.customer_email || notes.email || payment.email, 254);
    if (!/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(payerEmail)) {
      console.error("Paid order is missing a valid customer email:", orderId);
      return res.status(422).json({ error: "The paid order does not contain a valid customer email." });
    }

    const studentName = safe(notes.customer_name || notes.name || payment.contact || "Student", 120);
    const college = safe(notes.college || notes.institution || "Not provided", 180);
    const programme = safe(notes.programme || notes.track || "Gene Epoch programme", 180);
    const amount = amountInRupees(payment.amount || order.amount);
    const paidAt = payment.created_at
      ? new Date(payment.created_at * 1000).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })
      : new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata" });

    const rows = [
      ["Student", studentName],
      ["Email", payerEmail],
      ["College / Institution", college],
      ["Programme", programme],
      ["Amount paid", amount],
      ["Payment ID", paymentId],
      ["Order ID", orderId],
      ["Payment date", paidAt]
    ];
    const htmlRows = rows.map(([label, value]) =>
      "<tr><td style=\"padding:9px 12px;color:#52636a;border-bottom:1px solid #e7ece9\">" +
      label + "</td><td style=\"padding:9px 12px;font-weight:600;color:#10252c;border-bottom:1px solid #e7ece9\">" +
      value.replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])) +
      "</td></tr>"
    ).join("");
    const details = rows.map(([label, value]) => label + ": " + value).join("\n");
    const baseHtml = "<div style=\"font-family:Arial,sans-serif;max-width:620px;margin:auto;color:#10252c\">" +
      "<div style=\"background:#071c25;padding:24px;border-radius:14px 14px 0 0;color:white\">" +
      "<div style=\"font-size:12px;letter-spacing:2px;color:#d5f36a\">GENE EPOCH</div>" +
      "<h1 style=\"margin:10px 0 0;font-size:24px\">Payment confirmed</h1></div>" +
      "<div style=\"padding:24px;border:1px solid #dce6e1;border-top:0;border-radius:0 0 14px 14px\">" +
      "<p>Hello " + studentName.replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])) +
      ", your payment has been successfully received. Thank you for registering with Gene Epoch.</p>" +
      "<table style=\"width:100%;border-collapse:collapse\">" + htmlRows + "</table>" +
      "<p style=\"margin-top:22px;color:#52636a;font-size:13px\">Keep this email as your payment confirmation. For assistance, contact geneepoch@gmail.com or +91 97918 97305.</p>" +
      "<p style=\"font-size:12px;color:#718184\">Unfolding Life. Inspiring Learners.</p></div></div>";

    const hostHtml = baseHtml.replace("Payment confirmed", "New successful payment received")
      .replace("Hello " + studentName.replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])) +
      ", your payment has been successfully received. Thank you for registering with Gene Epoch.",
      "A student has completed a Gene Epoch payment. Registration and transaction details are below.");

    // Stable idempotency keys prevent duplicate messages when Razorpay retries a webhook.
    await Promise.all([
      sendEmail({
        apiKey: resendKey, from, to: HOST_EMAIL,
        subject: "Gene Epoch: payment received — " + studentName,
        html: hostHtml,
        text: "New successful Gene Epoch payment\n\n" + details,
        idempotencyKey: "gene-epoch-host-" + paymentId
      }),
      sendEmail({
        apiKey: resendKey, from, to: payerEmail,
        subject: "Gene Epoch payment confirmation — " + programme,
        html: baseHtml,
        text: "Your Gene Epoch payment is confirmed.\n\n" + details +
          "\n\nThank you for registering with Gene Epoch.",
        idempotencyKey: "gene-epoch-student-" + paymentId
      })
    ]);

    return res.status(200).json({ received: true, emailsSent: 2 });
  } catch (error) {
    console.error("Gene Epoch payment confirmation failed:", error);
    return res.status(502).json({ error: "Payment was received, but confirmation emails could not be sent yet." });
  }
}
