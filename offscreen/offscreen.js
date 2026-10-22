// Service workers have no DOMParser, so the background script sends
// fetched HTML here to be parsed with the shared AmazonParser.
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg && msg.target === "offscreen" && msg.type === "parse") {
    try {
      const doc = new DOMParser().parseFromString(msg.html, "text/html");
      sendResponse({ ok: true, data: AmazonParser.parse(doc, msg.url) });
    } catch (e) {
      sendResponse({ ok: false, error: String(e) });
    }
  }
  return false;
});
