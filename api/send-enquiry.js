export default async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Method not allowed" });
  }

  const { name, email, college = "", track, message = "", website = "" } = req.body || {};

  // Quiet honeypot field for basic bot filtering.
  if (website) return res.status(200).json({ ok: true });

  const clean = (value, max) => typeof value === "string" ? value.trim().slice(0, max) : "";
  const safeName = clean(name, 120);
  const safeEmail = clean(email, 254);
  const safeCollege = clean(college, 180);
  const safeTrack = clean(track, 180);
  const safeMessage = clean(message, 3000);

  if (!safeName || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(safeEmail) || !safeTrack) {
    return res.status(400).json({ error: "Please provide your name, a valid email address and a learning track." });
  }

  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.RESEND_FROM_EMAIL;
  if (!apiKey || !from) {
    console.error("Email service is not configured: RESEND_API_KEY or RESEND_FROM_EMAIL is missing.");
    return res.status(503).json({ error: "Email sending is not configured yet. Please contact Gene Epoch on WhatsApp." });
  }

  const text = [
    "New Gene Epoch website enquiry",
    "",
    "Name: " + safeName,
    "Email: " + safeEmail,
    "College / Institution: " + (safeCollege || "Not provided"),
    "Learning track: " + safeTrack,
    "",
    "Enquiry:",
    safeMessage || "No additional message provided."
  ].join("\n");

  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + apiKey,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        from,
        to: ["geneepoch@gmail.com"],
        reply_to: safeEmail,
        subject: "Gene Epoch website enquiry - " + safeTrack,
        text
      })
    });

    if (!response.ok) {
      const detail = await response.text();
      console.error("Resend email error:", response.status, detail);
      return res.status(502).json({ error: "We couldn't send your enquiry right now. Please try again or contact us on WhatsApp." });
    }

    return res.status(200).json({ ok: true });
  } catch (error) {
    console.error("Email delivery request failed:", error);
    return res.status(502).json({ error: "We couldn't send your enquiry right now. Please try again or contact us on WhatsApp." });
  }
}
