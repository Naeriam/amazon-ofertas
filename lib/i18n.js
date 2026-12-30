// Translations: a thin layer over chrome.i18n. The texts live in
// _locales/<lang>/messages.json; Chrome uses the browser's UI language and
// falls back to default_locale ("en"). Shared by the popup, the content
// scripts and the service worker. Offscreen documents only have
// chrome.runtime, so they can't translate (and never show text).
//
// Reference copy: Monetización/shared/i18n/i18n.js. Each extension keeps a
// copy in lib/i18n.js (there is no build step).
//
// Kept free of optional chaining / nullish coalescing, like the other lib/
// files, so it also loads in the old Node used for quick checks.

/* exported I18n */
var I18n = (function () {
  const hasApi = typeof chrome !== "undefined" && !!chrome.i18n;
  // "es", "es-419", "en-US"…: used to format numbers, prices and dates.
  const LANG = hasApi ? chrome.i18n.getUILanguage() : "en";

  // t("key", a, b…): a, b… fill the placeholders of the message ($1, $2…).
  function t(key, ...subs) {
    const list = subs.map((s) => String(s));
    const msg = hasApi ? chrome.i18n.getMessage(key, list.length ? list : undefined) : "";
    if (!msg) {
      console.warn("[i18n] missing message:", key);
      return key;
    }
    return msg;
  }

  // chrome.i18n has no plurals: "key_one" / "key_other", with n (formatted
  // for the language) as $1.
  const pluralRules = new Intl.PluralRules(LANG);
  function plural(key, n, ...subs) {
    const form = pluralRules.select(n) === "one" ? "one" : "other";
    return t(key + "_" + form, formatNumber(n), ...subs);
  }

  // Fills the elements marked in the HTML: data-i18n (text) and
  // data-i18n-title / -placeholder / -aria-label (attributes). Also the
  // contents of <template> elements.
  const ATTRIBUTES = {
    "data-i18n-title": "title",
    "data-i18n-placeholder": "placeholder",
    "data-i18n-aria-label": "aria-label"
  };
  function apply(root) {
    const scope = root || document;
    scope.querySelectorAll("[data-i18n]").forEach((el) => {
      el.textContent = t(el.getAttribute("data-i18n"));
    });
    Object.keys(ATTRIBUTES).forEach((data) => {
      scope.querySelectorAll(`[${data}]`).forEach((el) => {
        el.setAttribute(ATTRIBUTES[data], t(el.getAttribute(data)));
      });
    });
    scope.querySelectorAll("template").forEach((tpl) => apply(tpl.content));
    if (!root) document.documentElement.lang = LANG;
  }

  // "5 min ago", "hace 3 h"…
  function timeAgo(ts) {
    if (!ts) return t("timeNever");
    const min = Math.round((Date.now() - ts) / 60000);
    if (min < 1) return t("timeJustNow");
    const rtf = new Intl.RelativeTimeFormat(LANG, { numeric: "always", style: "short" });
    if (min < 60) return rtf.format(-min, "minute");
    const h = Math.round(min / 60);
    if (h < 24) return rtf.format(-h, "hour");
    return rtf.format(-Math.round(h / 24), "day");
  }

  function unit(n, name, display) {
    try {
      return new Intl.NumberFormat(LANG, { style: "unit", unit: name, unitDisplay: display }).format(n);
    } catch (e) {
      return `${n} ${name}`;
    }
  }

  // 50 min -> "50 min" ; 3 h 10 min -> "3 h" ; 50 h -> "2 days"
  function duration(ms) {
    const min = Math.max(1, Math.round(ms / 60000));
    if (min < 60) return unit(min, "minute", "short");
    const h = Math.round(min / 60);
    if (h < 48) return unit(h, "hour", "short");
    return unit(Math.round(h / 24), "day", "long");
  }

  function formatNumber(n) {
    return new Intl.NumberFormat(LANG).format(n);
  }

  return { LANG, t, plural, apply, timeAgo, duration, formatNumber };
})();
