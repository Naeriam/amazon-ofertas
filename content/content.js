// Runs on Amazon pages. On product pages it shows a floating
// "Watch price" button and reports the current price to the background.

(function () {
  const { t } = I18n;
  const BUTTON_ID = "avo-watch-button";

  function send(type, payload) {
    return new Promise((resolve) => {
      chrome.runtime.sendMessage({ type, ...payload }, (res) => {
        if (chrome.runtime.lastError || !res) return resolve({ ok: false });
        resolve(res);
      });
    });
  }

  function readProduct() {
    if (!AmazonParser.isProductUrl(location.href) && !document.querySelector("#productTitle")) return null;
    const data = AmazonParser.parse(document, location.href);
    return data && data.asin ? data : null;
  }

  function renderButton(saved) {
    let btn = document.getElementById(BUTTON_ID);
    if (!btn) {
      btn = document.createElement("button");
      btn.id = BUTTON_ID;
      btn.type = "button";
      btn.addEventListener("click", onClick);
      document.body.appendChild(btn);
    }
    btn.classList.toggle("avo-saved", saved);
    btn.textContent = saved ? t("watchingButton") : t("watchButton");
    btn.title = saved ? t("watchingTitle") : t("watchTitle");
  }

  async function onClick() {
    const btn = document.getElementById(BUTTON_ID);
    if (!btn || btn.classList.contains("avo-saved")) return;
    const data = readProduct();
    if (!data) return;
    btn.disabled = true;
    const res = await send("saveProduct", { data, url: location.href });
    btn.disabled = false;
    if (res.ok) renderButton(true);
    else btn.textContent = t("saveFailed");
  }

  let lastUrl = null;
  async function refresh() {
    if (location.href === lastUrl) return;
    lastUrl = location.href;
    const data = readProduct();
    const existing = document.getElementById(BUTTON_ID);
    if (!data) {
      if (existing) existing.remove();
      return;
    }
    const res = await send("isSaved", { domain: data.domain, asin: data.asin });
    renderButton(!!(res.ok && res.result));
    if (res.ok && res.result) send("pageSeen", { data });
  }

  // The popup asks the open tab for its product data.
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg && msg.type === "getPageProduct") {
      sendResponse({ ok: true, data: readProduct(), url: location.href });
    } else if (msg && msg.type === "productListChanged") {
      lastUrl = null;
      refresh();
    }
    return false;
  });

  refresh();
  // Choosing a size/colour changes the URL without a full reload.
  setInterval(refresh, 1500);
})();
