// Texts for what the service worker stores as codes (sale reasons and
// errors), so they always show in the current language. Used by the popup
// and the service worker (notifications). Needs lib/i18n.js.

/* exported Texts */
var Texts = (function () {
  const { t } = I18n;

  // { code: "dropped", pct: 15 } -> "Down 15% since you saved it"
  function reason(r) {
    if (typeof r === "string") return r; // stored by version 1.0.0
    switch (r.code) {
      case "dropped": return t("reasonDropped", r.pct);
      case "target": return t("reasonTarget");
      case "discount": return t("reasonDiscount", r.pct);
      case "deal": return r.label; // Amazon's own badge, in the store's language
      default: return "";
    }
  }

  function reasons(list) {
    return (list || []).map(reason).filter(Boolean).join(" · ");
  }

  const ERRORS = { captcha: "errorCaptcha", http: "errorHttp", noParser: "errorNoParser" };

  // { code: "http", detail: "503" } -> "Amazon answered with an error (HTTP 503)"
  function error(e) {
    if (!e) return "";
    if (typeof e === "string") return e; // stored by version 1.0.0
    const key = ERRORS[e.code];
    return key ? t(key, e.detail || "") : String(e.detail || e.code);
  }

  return { reason, reasons, error };
})();
