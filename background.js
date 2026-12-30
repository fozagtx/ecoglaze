// Ecoglaze service worker
// Opens the side panel when the toolbar icon is clicked, and remembers the last
// normal web tab so the panel can still find its target when opened as a tab (dev mode).

function enableSidePanel() {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
}
chrome.runtime.onInstalled.addListener(enableSidePanel);
enableSidePanel();

function rememberTab(tabId) {
  if (!tabId) return;
  chrome.tabs.get(tabId, (tab) => {
    if (chrome.runtime.lastError || !tab) return;
    if (/^https?:/.test(tab.url || "")) {
      chrome.storage.session.set({ lastPageTabId: tabId }).catch(() => {});
    }
  });
}

chrome.tabs.onActivated.addListener(({ tabId }) => rememberTab(tabId));
chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
  if (info.status === "complete" && /^https?:/.test(tab.url || "")) {
    chrome.storage.session.set({ lastPageTabId: tabId }).catch(() => {});
  }
});
