// api/otp.js
function toStartOfDayISO(dateStr) {
  return `${dateStr}T00:00:00.000Z`;
}

function toEndOfDayISO(dateStr) {
  return `${dateStr}T23:59:59.999Z`;
}

function normalizeDateOnly(val) {
  if (!val) return null;
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString().split('T')[0];
}

function extractMessages(rawData) {
  if (Array.isArray(rawData)) return rawData;
  if (Array.isArray(rawData?.data)) return rawData.data;
  if (Array.isArray(rawData?.messages)) return rawData.messages;
  if (Array.isArray(rawData?.records)) return rawData.records;
  if (Array.isArray(rawData?.result)) return rawData.result;
  return [];
}

function getMsgTime(msg) {
  return (
    msg?.created_at ||
    msg?.timestamp ||
    msg?.date ||
    msg?.time ||
    msg?.received_at ||
    null
  );
}

function extractOtp(text) {
  const str = String(text || '');
  const grouped = str.match(/\b(\d{3}-\d{3})\b/);
  if (grouped) return grouped[1];
  const plain = str.match(/\b(\d{4,8})\b/);
  return plain ? plain[1] : null;
}

function formatMessage(msg) {
  const message = msg?.message || msg?.text || msg?.body || msg?.sms || '';
  const time = getMsgTime(msg);
  return {
    id: msg?.id || msg?._id || null,
    otp: extractOtp(message),
    number: msg?.number || msg?.phone || msg?.to || msg?.destination || null,
    sender: msg?.sender || msg?.from || msg?.cli || null,
    country: msg?.country || msg?.route || null,
    price: msg?.price ?? msg?.cost ?? null,
    message,
    time
  };
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  const TOKEN =
    process.env.BRANDSMS_TOKEN ||
    process.env.BRANDSMS_KEY ||
    'brand_15f0289b9d44cf224895c4f4e8647e4c0f248a30';
  const BASE_URL = 'http://brandsmspanel.com/api/rest/messages';

  const now = new Date();
  const todayStr = now.toISOString().split('T')[0];

  const sevenDaysAgo = new Date(now);
  sevenDaysAgo.setUTCDate(now.getUTCDate() - 6); // aaj + pichle 6 din = total 7 days
  const defaultFromStr = sevenDaysAgo.toISOString().split('T')[0];

  const specificDate = normalizeDateOnly(req.query?.date);
  const fromStr = specificDate || normalizeDateOnly(req.query?.from) || defaultFromStr;
  const toStr = specificDate || normalizeDateOnly(req.query?.to) || todayStr;
  const limit = Math.min(Math.max(parseInt(req.query?.limit || '50', 10) || 50, 1), 200);

  const fromISO = toStartOfDayISO(fromStr);
  const toISO = toEndOfDayISO(toStr);

  const params = new URLSearchParams({
    token: TOKEN,
    from: fromISO,
    to: toISO,
    limit: String(limit)
  });

  try {
    const upstreamUrl = `${BASE_URL}?${params.toString()}`;
    const response = await fetch(upstreamUrl, {
      method: 'GET',
      headers: { Accept: 'application/json' }
    });

    if (!response.ok) {
      throw new Error(`Upstream API status ${response.status}`);
    }

    const rawData = await response.json();
    let messages = extractMessages(rawData);

    const fromTs = new Date(fromISO).getTime();
    const toTs = new Date(toISO).getTime();

    messages = messages.filter((m) => {
      const rawTime = getMsgTime(m);
      if (!rawTime) return true;
      const ts = new Date(rawTime).getTime();
      if (Number.isNaN(ts)) return true;
      return ts >= fromTs && ts <= toTs;
    });

    // Newest OTP sab se upar
    messages.sort((a, b) => {
      const tsA = new Date(getMsgTime(a) || 0).getTime();
      const tsB = new Date(getMsgTime(b) || 0).getTime();
      return tsB - tsA;
    });

    const items = messages.map(formatMessage);

    return res.status(200).json({
      success: true,
      window_days: specificDate ? null : 7,
      range: { from: fromISO, to: toISO },
      count: items.length,
      latest: items[0] || null,
      items,
      checked_at: new Date().toISOString()
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      error: error.message,
      checked_at: new Date().toISOString()
    });
  }
}
