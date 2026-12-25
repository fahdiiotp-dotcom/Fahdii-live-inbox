export default async function handler(req, res) {
  const API_URL = "http://brandsmspanel.com/api/rest/messages";
  const TOKEN = process.env.BRANDSMS_TOKEN || "brand_15f0289b9d44cf224895c4f4e8647e4c0f248a30";

  // CORS headers (optional, helpful for web dashboards)
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }

  try {
    // Allow optional query params pass-through (e.g. ?limit=100&debug=1)
    const url = new URL(API_URL);
    if (req.query?.limit) url.searchParams.set("limit", req.query.limit);
    if (req.query?.page) url.searchParams.set("page", req.query.page);

    const response = await fetch(url.toString(), {
      method: "GET",
      headers: {
        Authorization: `Bearer ${TOKEN}`,
        Accept: "application/json",
      },
    });

    const rawText = await response.text();
    let data;
    try {
      data = JSON.parse(rawText);
    } catch {
      return res.status(response.status || 502).json({
        success: false,
        error: "Invalid JSON response from BrandSMS API",
        raw: rawText.slice(0, 500),
      });
    }

    if (!response.ok) {
      return res.status(response.status).json({
        success: false,
        error: "Failed to fetch messages from BrandSMS API",
        details: data,
      });
    }

    // Normalize messages array from common API shapes
    const messages = Array.isArray(data)
      ? data
      : Array.isArray(data?.messages)
        ? data.messages
        : Array.isArray(data?.data)
          ? data.data
          : Array.isArray(data?.items)
            ? data.items
            : [];

    // Today's date in Asia/Karachi (PKT)
    const now = new Date();
    const pktFormatter = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Karachi",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    const todayPKT = pktFormatter.format(now); // YYYY-MM-DD

    const extractTimestamp = (msg) => {
      const rawDate =
        msg?.created_at ||
        msg?.createdAt ||
        msg?.date ||
        msg?.timestamp ||
        msg?.time ||
        msg?.received_at ||
        msg?.sent_at ||
        null;

      if (!rawDate) return null;
      const parsed = new Date(rawDate);
      return Number.isNaN(parsed.getTime()) ? null : parsed;
    };

    const isTodayMessage = (msg) => {
      const dt = extractTimestamp(msg);
      if (!dt) return false;
      return pktFormatter.format(dt) === todayPKT;
    };

    const extractMessageText = (msg) => {
      if (typeof msg === "string") return msg;
      return (
        msg?.message ||
        msg?.text ||
        msg?.body ||
        msg?.sms ||
        msg?.content ||
        JSON.stringify(msg)
      );
    };

    const extractOtp = (text) => {
      // Matches 4 to 8 digit OTPs (prioritizes labeled OTPs if present)
      const labeledMatch = text.match(/(?:otp|code|pin|verification)[^0-9]{0,12}(\d{4,8})/i);
      if (labeledMatch) return labeledMatch[1];
      const genericMatch = text.match(/\b(\d{4,8})\b/);
      return genericMatch ? genericMatch[1] : null;
    };

    const todayMessages = messages.filter(isTodayMessage);

    const todayOtps = todayMessages
      .map((msg, index) => {
        const text = extractMessageText(msg);
        const otp = extractOtp(text);
        const dt = extractTimestamp(msg);
        return {
          index,
          otp,
          sender: msg?.sender || msg?.from || msg?.sender_id || msg?.originator || null,
          recipient: msg?.to || msg?.recipient || msg?.phone || msg?.number || null,
          time: dt ? dt.toISOString() : msg?.created_at || msg?.date || null,
          message: text,
        };
      })
      .filter((item) => item.otp !== null);

    // Latest first
    const orderedOtps = [...todayOtps].reverse();
    const lastOtpItem = orderedOtps[0] || null;

    const payload = {
      success: true,
      date_pkt: todayPKT,
      total_fetched: messages.length,
      total_today_messages: todayMessages.length,
      total_today_otps: orderedOtps.length,
      last_otp: lastOtpItem ? lastOtpItem.otp : null,
      last_otp_details: lastOtpItem,
      today_otps: orderedOtps,
    };

    if (req.query?.debug === "1") {
      payload.sample_raw = messages.slice(0, 3);
    }

    return res.status(200).json(payload);
  } catch (error) {
    return res.status(500).json({
      success: false,
      error: error?.message || "Unexpected server error",
    });
  }
}
