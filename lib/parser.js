// Extracts product data from an Amazon product page.
// Shared by the content script (live page) and the offscreen document
// (HTML fetched in the background), so it only relies on a Document.

/* exported AmazonParser */
var AmazonParser = (function () {
  const ASIN_RE = /\/(?:dp|gp\/product|gp\/aw\/d|exec\/obidos\/ASIN)\/([A-Z0-9]{10})(?:[/?#]|$)/i;

  const PRICE_SELECTORS = [
    "#corePriceDisplay_desktop_feature_div .priceToPay .a-offscreen",
    "#corePriceDisplay_desktop_feature_div .apexPriceToPay .a-offscreen",
    "#corePrice_feature_div .a-price:not(.a-text-price) .a-offscreen",
    "#corePrice_desktop .apexPriceToPay .a-offscreen",
    "#apex_desktop .apexPriceToPay .a-offscreen",
    "#tp_price_block_total_price_ww .a-offscreen",
    "#priceblock_dealprice",
    "#priceblock_saleprice",
    "#priceblock_ourprice",
    "#price_inside_buybox",
    "#newBuyBoxPrice",
    "#kindle-price",
    "#ppd .a-price:not(.a-text-price) .a-offscreen"
  ];

  const LIST_PRICE_SELECTORS = [
    "#corePriceDisplay_desktop_feature_div .basisPrice .a-offscreen",
    "#corePriceDisplay_desktop_feature_div .a-price.a-text-price .a-offscreen",
    "#corePrice_desktop .a-text-price .a-offscreen",
    "#corePrice_feature_div .a-text-price .a-offscreen",
    "#listPrice",
    "#priceblock_listprice"
  ];

  const DEAL_SELECTORS = [
    "#dealBadge_feature_div",
    "#dealBadgeSupportingText",
    "#deal_expiry_timer",
    "#lightningDealsTimer",
    ".dealBadge",
    "[id^='dealBadge'] .a-badge-text"
  ];

  function extractAsin(url, doc) {
    const m = String(url || "").match(ASIN_RE);
    if (m) return m[1].toUpperCase();
    const input = doc && doc.querySelector("input#ASIN, input[name='ASIN']");
    return input && input.value ? input.value.toUpperCase() : null;
  }

  function hostOf(url) {
    try {
      return new URL(url).hostname.replace(/^www\./, "");
    } catch (e) {
      return null;
    }
  }

  // "1.234,56 €" -> 1234.56 ; "$1,234.56" -> 1234.56 ; "19,99€" -> 19.99
  function parsePrice(text) {
    if (!text) return null;
    let s = String(text).replace(/\s| /g, "").replace(/[^\d.,]/g, "");
    if (!s) return null;
    const lastSep = Math.max(s.lastIndexOf(","), s.lastIndexOf("."));
    if (lastSep !== -1 && s.length - lastSep - 1 <= 2) {
      const intPart = s.slice(0, lastSep).replace(/[.,]/g, "");
      s = intPart + "." + s.slice(lastSep + 1);
    } else {
      s = s.replace(/[.,]/g, "");
    }
    const n = parseFloat(s);
    return Number.isFinite(n) && n > 0 ? n : null;
  }

  function detectCurrency(text) {
    if (!text) return null;
    if (text.includes("€")) return "EUR";
    if (text.includes("£")) return "GBP";
    if (/MX\$|MXN/.test(text)) return "MXN";
    if (/CA\$|CDN/.test(text)) return "CAD";
    if (text.includes("$")) return "USD";
    return null;
  }

  function firstText(doc, selectors) {
    for (const sel of selectors) {
      const el = doc.querySelector(sel);
      const t = el && el.textContent && el.textContent.trim();
      if (t) return t;
    }
    return null;
  }

  function priceFromWholeFraction(doc) {
    // Some layouts only expose split spans: <span class="a-price-whole">19,</span><span class="a-price-fraction">99</span>
    const root = doc.querySelector("#corePriceDisplay_desktop_feature_div, #corePrice_feature_div, #apex_desktop");
    if (!root) return null;
    const whole = root.querySelector(".a-price-whole");
    if (!whole) return null;
    const frac = root.querySelector(".a-price-fraction");
    const symbol = root.querySelector(".a-price-symbol");
    const w = whole.textContent.replace(/[^\d]/g, "");
    const f = frac ? frac.textContent.replace(/[^\d]/g, "") : "00";
    return { value: parseFloat(w + "." + f), raw: (symbol ? symbol.textContent : "") + w + "," + f };
  }

  function extractImage(doc) {
    const img = doc.querySelector("#landingImage, #imgBlkFront, #ebooksImgBlkFront, #main-image");
    if (!img) return null;
    const hiRes = img.getAttribute("data-old-hires");
    if (hiRes) return hiRes;
    const dyn = img.getAttribute("data-a-dynamic-image");
    if (dyn) {
      try {
        const urls = Object.keys(JSON.parse(dyn));
        if (urls.length) return urls[0];
      } catch (e) { /* ignore */ }
    }
    const src = img.getAttribute("src");
    return src && !src.startsWith("data:") ? src : null;
  }

  function extractDeal(doc) {
    for (const sel of DEAL_SELECTORS) {
      const el = doc.querySelector(sel);
      const t = el && el.textContent && el.textContent.replace(/\s+/g, " ").trim();
      if (t) return t.slice(0, 60);
    }
    return null;
  }

  function isBlocked(doc) {
    return !!doc.querySelector("form[action*='validateCaptcha'], #captchacharacters");
  }

  function parse(doc, url) {
    if (isBlocked(doc)) return { blocked: true };

    const asin = extractAsin(url, doc);
    const title = firstText(doc, ["#productTitle", "#ebooksProductTitle", "#title"]);

    let priceRaw = firstText(doc, PRICE_SELECTORS);
    let price = parsePrice(priceRaw);
    if (price == null) {
      const wf = priceFromWholeFraction(doc);
      if (wf) {
        price = wf.value;
        priceRaw = wf.raw;
      }
    }

    const listRaw = firstText(doc, LIST_PRICE_SELECTORS);
    let listPrice = parsePrice(listRaw);
    if (listPrice != null && price != null && listPrice <= price) listPrice = null;

    const savingsText = firstText(doc, [
      "#corePriceDisplay_desktop_feature_div .savingsPercentage",
      "#corePrice_feature_div .savingsPercentage",
      ".savingsPercentage"
    ]);
    let savingsPercent = null;
    if (savingsText) {
      const m = savingsText.match(/(\d{1,2})\s*%/);
      if (m) savingsPercent = parseInt(m[1], 10);
    }
    if (savingsPercent == null && listPrice && price) {
      savingsPercent = Math.round((1 - price / listPrice) * 100);
    }

    const available = !doc.querySelector("#outOfStock, #availability .a-color-price") || price != null;

    return {
      blocked: false,
      asin,
      domain: hostOf(url),
      title,
      image: extractImage(doc),
      price,
      currency: detectCurrency(priceRaw || listRaw || ""),
      listPrice,
      savingsPercent,
      dealLabel: extractDeal(doc),
      available
    };
  }

  function isProductUrl(url) {
    return ASIN_RE.test(String(url || ""));
  }

  return { parse, parsePrice, extractAsin, isProductUrl };
})();
