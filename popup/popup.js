const $ = (sel) => document.querySelector(sel);

let state = { products: {}, settings: {}, lastRun: null };
let filter = "all";
let pendingRender = false;

function send(type, payload = {}) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage({ type, ...payload }, (res) => {
      if (chrome.runtime.lastError || !res) return resolve({ ok: false, error: chrome.runtime.lastError?.message });
      resolve(res);
    });
  });
}

function formatPrice(value, currency) {
  if (value == null) return "—";
  try {
    return new Intl.NumberFormat("es-ES", { style: "currency", currency: currency || "EUR" }).format(value);
  } catch (e) {
    return value.toFixed(2);
  }
}

function timeAgo(ts) {
  if (!ts) return "nunca";
  const min = Math.round((Date.now() - ts) / 60000);
  if (min < 1) return "ahora mismo";
  if (min < 60) return `hace ${min} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `hace ${h} h`;
  return `hace ${Math.round(h / 24)} d`;
}

// ---------- rendering ----------

function render() {
  // Don't rebuild the list while the user is typing a target price.
  if (document.activeElement && document.activeElement.closest(".item")) {
    pendingRender = true;
    return;
  }
  pendingRender = false;

  const all = Object.values(state.products).sort((a, b) =>
    (b.onSale - a.onSale) || (b.addedAt - a.addedAt));
  const onSale = all.filter((p) => p.onSale);
  const shown = filter === "sale" ? onSale : all;

  $("#count-all").textContent = all.length ? `(${all.length})` : "";
  $("#count-sale").textContent = onSale.length ? `(${onSale.length})` : "";
  $("#empty").hidden = all.length > 0;
  $("#status").textContent = all.length ? `Última comprobación: ${timeAgo(state.lastRun)}` : "";

  const list = $("#list");
  list.replaceChildren(...shown.map(renderItem));
}

function renderItem(p) {
  const node = $("#item-template").content.firstElementChild.cloneNode(true);
  node.classList.toggle("on-sale", !!p.onSale);

  const img = node.querySelector(".thumb");
  if (p.image) img.src = p.image;
  else img.style.visibility = "hidden";

  const title = node.querySelector(".title");
  title.textContent = p.title || p.asin;
  title.href = p.url;
  title.title = `${p.title || ""}\n${p.domain}`;

  node.querySelector(".current").textContent =
    p.currentPrice != null ? formatPrice(p.currentPrice, p.currency) : (p.available === false ? "Sin stock" : "—");

  const saved = node.querySelector(".saved");
  if (p.savedPrice != null && p.savedPrice !== p.currentPrice) {
    saved.textContent = `al guardar: ${formatPrice(p.savedPrice, p.currency)}`;
    saved.classList.toggle("struck", p.currentPrice != null && p.currentPrice < p.savedPrice);
  }

  node.querySelector(".sale-reasons").textContent = p.onSale ? "🔥 " + (p.saleReasons || []).join(" · ") : "";

  node.querySelector(".lowest").textContent =
    p.lowestPrice != null ? `Mínimo: ${formatPrice(p.lowestPrice, p.currency)}` : "";

  const target = node.querySelector(".target input");
  if (p.targetPrice != null) target.value = p.targetPrice;
  target.addEventListener("change", async () => {
    const value = parseFloat(String(target.value).replace(",", "."));
    await send("setTargetPrice", { id: p.id, targetPrice: Number.isFinite(value) ? value : null });
  });
  target.addEventListener("keydown", (e) => { if (e.key === "Enter") target.blur(); });
  target.addEventListener("blur", () => { if (pendingRender) setTimeout(render, 0); });

  node.querySelector(".error").textContent = p.lastError ? `⚠ ${p.lastError}` : "";

  node.querySelector(".remove").addEventListener("click", async () => {
    await send("removeProduct", { id: p.id });
    notifyActiveTab();
  });
  return node;
}

function renderSettings() {
  const s = state.settings;
  $("#interval").value = String(s.intervalMinutes);
  $("#min-drop").value = s.minDropPercent;
  $("#notify-deal").checked = !!s.notifyOnDeal;
  $("#deal-min").value = s.dealMinDiscount;
}

// ---------- current tab ----------

async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

async function notifyActiveTab() {
  const tab = await getActiveTab();
  if (tab) chrome.tabs.sendMessage(tab.id, { type: "productListChanged" }).catch(() => {});
}

async function renderCurrentPage() {
  const box = $("#current-page");
  const tab = await getActiveTab();
  if (!tab) return;

  let res;
  try {
    res = await chrome.tabs.sendMessage(tab.id, { type: "getPageProduct" });
  } catch (e) {
    return; // Not an Amazon page (no content script).
  }
  if (!res || !res.data) return;

  const { data, url } = res;
  const id = `${data.domain}:${data.asin}`;
  box.hidden = false;
  box.replaceChildren();

  const msg = document.createElement("span");
  msg.className = "msg";

  if (state.products[id]) {
    msg.textContent = "✓ Ya estás vigilando este producto.";
    box.append(msg);
    return;
  }

  msg.textContent = data.price != null
    ? `Producto actual: ${formatPrice(data.price, data.currency)}`
    : "Producto actual (precio no detectado)";
  const btn = document.createElement("button");
  btn.className = "primary-btn";
  btn.textContent = "☆ Vigilar precio";
  btn.addEventListener("click", async () => {
    btn.disabled = true;
    const r = await send("saveProduct", { data, url });
    if (!r.ok) {
      btn.disabled = false;
      msg.textContent = r.error || "No se pudo guardar.";
      return;
    }
    await refreshState();
    renderCurrentPage();
    notifyActiveTab();
  });
  box.append(msg, btn);
}

// ---------- events ----------

async function refreshState() {
  const res = await send("getState");
  if (res.ok) {
    state = res.result;
    render();
  }
  return res;
}

$("#toggle-settings").addEventListener("click", () => {
  $("#settings").hidden = !$("#settings").hidden;
});

$("#check-now").addEventListener("click", async () => {
  const btn = $("#check-now");
  if (btn.classList.contains("spinning")) return;
  btn.classList.add("spinning");
  $("#status").textContent = "Comprobando precios…";
  await send("checkNow");
  btn.classList.remove("spinning");
  await refreshState();
});

document.querySelectorAll(".tab").forEach((tab) => {
  tab.addEventListener("click", () => {
    document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("active", t === tab));
    filter = tab.dataset.filter;
    render();
  });
});

function saveSettings() {
  send("updateSettings", {
    settings: {
      intervalMinutes: Number($("#interval").value),
      minDropPercent: Math.max(0, Number($("#min-drop").value) || 0),
      notifyOnDeal: $("#notify-deal").checked,
      dealMinDiscount: Math.max(1, Number($("#deal-min").value) || 20)
    }
  });
}
["#interval", "#min-drop", "#notify-deal", "#deal-min"].forEach((sel) =>
  $(sel).addEventListener("change", saveSettings));

// Re-render whenever the background updates prices.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && (changes.products || changes.lastRun)) refreshState();
});

(async function init() {
  const res = await refreshState();
  if (res.ok) {
    renderSettings();
    if (res.result.checking) $("#check-now").classList.add("spinning");
  }
  renderCurrentPage();
})();
