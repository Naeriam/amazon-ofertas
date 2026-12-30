// Background service worker: stores watched products, periodically
// re-downloads each product page, and notifies when one goes on sale.
//
// Sale reasons and errors are stored as codes ({ code, ... }) and turned into
// text when shown (lib/texts.js), so they follow the browser's language.

importScripts("lib/i18n.js", "lib/texts.js");

const { t } = I18n;

const ALARM_NAME = "check-prices";
const HISTORY_LIMIT = 60;
const DELAY_BETWEEN_REQUESTS_MS = 3000;

const DEFAULT_SETTINGS = {
  intervalMinutes: 60, // how often to check prices
  minDropPercent: 1, // minimum drop vs. saved price to count as "on sale"
  notifyOnDeal: true, // also alert on Amazon deal badges ("Oferta flash", etc.)
  dealMinDiscount: 20 // ...or when Amazon shows a discount of at least this %
};

// ---------- storage ----------

async function getSettings() {
  const { settings } = await chrome.storage.local.get("settings");
  return { ...DEFAULT_SETTINGS, ...(settings || {}) };
}

async function getProducts() {
  const { products } = await chrome.storage.local.get("products");
  return products || {};
}

// Serialize every read-modify-write of the product list so the periodic
// check and updates coming from open tabs can't overwrite each other.
let lock = Promise.resolve();
function withProducts(fn) {
  const run = lock.then(async () => {
    const products = await getProducts();
    const result = await fn(products);
    await chrome.storage.local.set({ products });
    await updateBadge(products);
    return result;
  });
  lock = run.catch(() => {});
  return run;
}

function productId(domain, asin) {
  return `${domain}:${asin}`;
}

function canonicalUrl(domain, asin) {
  return `https://www.${domain}/dp/${asin}`;
}

// ---------- sale logic ----------

function saleReasons(p, settings) {
  const reasons = [];
  const price = p.currentPrice;
  if (price != null) {
    if (p.savedPrice != null && price < p.savedPrice &&
        price <= p.savedPrice * (1 - settings.minDropPercent / 100)) {
      reasons.push({ code: "dropped", pct: Math.round((1 - price / p.savedPrice) * 100) });
    }
    if (p.targetPrice != null && price <= p.targetPrice) {
      reasons.push({ code: "target" });
    }
  }
  if (settings.notifyOnDeal) {
    if (p.dealLabel) reasons.push({ code: "deal", label: p.dealLabel });
    else if (p.savingsPercent != null && p.savingsPercent >= settings.dealMinDiscount) {
      reasons.push({ code: "discount", pct: p.savingsPercent });
    }
  }
  return reasons;
}

// Applies freshly parsed page data to a stored product.
// Returns the reasons to notify, or null if no notification is needed.
function applyUpdate(p, data, settings) {
  if (data.title) p.title = data.title;
  if (data.image) p.image = data.image;
  if (data.currency) p.currency = data.currency;
  p.listPrice = data.listPrice ?? null;
  p.savingsPercent = data.savingsPercent ?? null;
  p.dealLabel = data.dealLabel || null;
  p.available = data.available !== false;
  p.lastChecked = Date.now();
  p.lastError = null;

  if (data.price != null) {
    if (data.price !== p.currentPrice) {
      p.history = (p.history || []).concat({ t: Date.now(), p: data.price }).slice(-HISTORY_LIMIT);
    }
    p.currentPrice = data.price;
    if (p.lowestPrice == null || data.price < p.lowestPrice) p.lowestPrice = data.price;
  } else {
    p.currentPrice = null;
  }

  const reasons = saleReasons(p, settings);
  p.onSale = reasons.length > 0;
  p.saleReasons = reasons;

  if (!p.onSale) {
    p.notifiedPrice = null;
    return null;
  }
  // Notify the first time it goes on sale, and again only if it drops further.
  const shouldNotify = p.notifiedPrice == null ||
    (p.currentPrice != null && p.currentPrice < p.notifiedPrice);
  if (shouldNotify) {
    p.notifiedPrice = p.currentPrice ?? 0;
    return reasons;
  }
  return null;
}

// ---------- fetching & parsing ----------

let creatingOffscreen = null;
async function ensureOffscreen() {
  if (await chrome.offscreen.hasDocument()) return;
  if (!creatingOffscreen) {
    creatingOffscreen = chrome.offscreen.createDocument({
      url: "offscreen/offscreen.html",
      reasons: ["DOM_PARSER"],
      justification: "Parse the downloaded Amazon product pages to read the price."
    }).finally(() => { creatingOffscreen = null; });
  }
  await creatingOffscreen;
}

// An error that is stored as { code, detail } and translated when shown.
function codedError(code, detail) {
  const e = new Error(code);
  e.code = code;
  e.detail = detail == null ? null : String(detail);
  return e;
}

function errorInfo(e) {
  return e && e.code ? { code: e.code, detail: e.detail } : { code: "unknown", detail: (e && e.message) || String(e) };
}

async function fetchProductData(url) {
  const res = await fetch(url, { credentials: "include", cache: "no-store" });
  if (!res.ok) throw codedError("http", res.status);
  const html = await res.text();
  await ensureOffscreen();
  const reply = await chrome.runtime.sendMessage({ target: "offscreen", type: "parse", html, url });
  if (!reply || !reply.ok) throw codedError("noParser", reply ? reply.error : null);
  if (reply.data.blocked) throw codedError("captcha");
  return reply.data;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let checking = false;
async function checkAll(onlyId) {
  if (checking) return;
  checking = true;
  try {
    const settings = await getSettings();
    const ids = onlyId ? [onlyId] : Object.keys(await getProducts());
    for (let i = 0; i < ids.length; i++) {
      if (i > 0) await sleep(DELAY_BETWEEN_REQUESTS_MS + Math.random() * 2000);
      const id = ids[i];
      const stored = (await getProducts())[id];
      if (!stored) continue;

      let data = null;
      let error = null;
      try {
        data = await fetchProductData(stored.url);
      } catch (e) {
        error = errorInfo(e);
      }

      const toNotify = await withProducts((products) => {
        const p = products[id];
        if (!p) return null;
        if (error) {
          p.lastError = error;
          p.lastChecked = Date.now();
          return null;
        }
        return applyUpdate(p, data, settings) ? { ...p } : null;
      });
      if (toNotify) await notify(toNotify);
    }
    await chrome.storage.local.set({ lastRun: Date.now() });
  } finally {
    checking = false;
  }
}

// ---------- notifications & badge ----------

function formatPrice(value, currency) {
  if (value == null) return "—";
  try {
    return new Intl.NumberFormat(I18n.LANG, { style: "currency", currency: currency || "EUR" }).format(value);
  } catch (e) {
    return value.toFixed(2);
  }
}

function createNotification(id, options) {
  return new Promise((resolve) => {
    chrome.notifications.create(id, options, () => resolve(!chrome.runtime.lastError));
  });
}

async function notify(p) {
  const id = `deal|${p.id}|${Date.now()}`;
  const priceLine = p.savedPrice != null && p.currentPrice != null && p.currentPrice < p.savedPrice
    ? `${formatPrice(p.savedPrice, p.currency)} → ${formatPrice(p.currentPrice, p.currency)}`
    : formatPrice(p.currentPrice, p.currency);
  const options = {
    type: "basic",
    iconUrl: p.image || "icons/icon128.png",
    title: t("notifOnSale", priceLine),
    message: (p.title || p.asin).slice(0, 120),
    contextMessage: Texts.reasons(p.saleReasons),
    priority: 2
  };
  // Product images can fail to load; fall back to the extension icon.
  if (!(await createNotification(id, options))) {
    await createNotification(id, { ...options, iconUrl: "icons/icon128.png" });
  }
}

chrome.notifications.onClicked.addListener(async (notificationId) => {
  const [, productKey] = notificationId.split("|");
  const p = (await getProducts())[productKey];
  if (p) chrome.tabs.create({ url: p.url });
  chrome.notifications.clear(notificationId);
});

async function updateBadge(products) {
  const count = Object.values(products || (await getProducts())).filter((p) => p.onSale).length;
  await chrome.action.setBadgeBackgroundColor({ color: "#0a8a3a" });
  await chrome.action.setBadgeText({ text: count ? String(count) : "" });
}

// ---------- alarm ----------

async function scheduleAlarm() {
  const { intervalMinutes } = await getSettings();
  const existing = await chrome.alarms.get(ALARM_NAME);
  if (!existing || existing.periodInMinutes !== intervalMinutes) {
    await chrome.alarms.create(ALARM_NAME, { delayInMinutes: 1, periodInMinutes: intervalMinutes });
  }
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM_NAME) checkAll();
});

chrome.runtime.onInstalled.addListener(() => { scheduleAlarm(); updateBadge(); });
chrome.runtime.onStartup.addListener(() => { scheduleAlarm(); updateBadge(); });

// ---------- messages from popup / content script ----------

async function saveProduct(data, pageUrl) {
  if (!data || !data.asin || !data.domain) throw new Error(t("errorNotAProduct"));
  const settings = await getSettings();
  const id = productId(data.domain, data.asin);
  return withProducts((products) => {
    if (products[id]) return products[id];
    const p = {
      id,
      asin: data.asin,
      domain: data.domain,
      url: canonicalUrl(data.domain, data.asin),
      sourceUrl: pageUrl,
      title: data.title,
      image: data.image,
      currency: data.currency,
      savedPrice: data.price ?? null,
      currentPrice: null,
      lowestPrice: null,
      targetPrice: null,
      addedAt: Date.now(),
      history: []
    };
    applyUpdate(p, data, settings);
    // Don't alert about a deal the user is looking at right now.
    if (p.onSale) p.notifiedPrice = p.currentPrice ?? 0;
    products[id] = p;
    return p;
  });
}

const handlers = {
  async getState() {
    const [products, settings, { lastRun }] = await Promise.all([
      getProducts(), getSettings(), chrome.storage.local.get("lastRun")
    ]);
    return { products, settings, lastRun: lastRun || null, checking };
  },

  async isSaved({ domain, asin }) {
    return !!(await getProducts())[productId(domain, asin)];
  },

  saveProduct({ data, url }) {
    return saveProduct(data, url);
  },

  removeProduct({ id }) {
    return withProducts((products) => { delete products[id]; return true; });
  },

  async setTargetPrice({ id, targetPrice }) {
    const settings = await getSettings();
    return withProducts((products) => {
      const p = products[id];
      if (!p) return null;
      p.targetPrice = targetPrice > 0 ? targetPrice : null;
      const reasons = saleReasons(p, settings);
      p.onSale = reasons.length > 0;
      p.saleReasons = reasons;
      return p;
    });
  },

  async updateSettings({ settings }) {
    const merged = { ...(await getSettings()), ...settings };
    merged.intervalMinutes = Math.max(5, Number(merged.intervalMinutes) || DEFAULT_SETTINGS.intervalMinutes);
    await chrome.storage.local.set({ settings: merged });
    await scheduleAlarm();
    return merged;
  },

  async checkNow({ id }) {
    await checkAll(id);
    return true;
  },

  // Sent by the content script whenever the user opens a product page:
  // a free price check without an extra request to Amazon.
  async pageSeen({ data }) {
    if (!data || !data.asin || !data.domain || data.blocked) return false;
    const id = productId(data.domain, data.asin);
    const settings = await getSettings();
    await withProducts((products) => {
      const p = products[id];
      if (!p) return;
      const reasons = applyUpdate(p, data, settings);
      // The user is already on the page, so mark it as notified silently.
      if (reasons) p.notifiedPrice = p.currentPrice ?? 0;
    });
    return true;
  }
};

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || msg.target === "offscreen") return false;
  const handler = handlers[msg.type];
  if (!handler) return false;
  Promise.resolve(handler(msg))
    .then((result) => sendResponse({ ok: true, result }))
    .catch((e) => sendResponse({ ok: false, error: e.message || String(e) }));
  return true;
});
