void (async () => {
  let sessionDenied = false;
  try { await chrome.storage.session.get('probe'); }
  catch { sessionDenied = true; }
  const response = await chrome.runtime.sendMessage({ type: 'seed' });
  document.documentElement.dataset.probe = JSON.stringify({ sessionDenied, messageDenied: response?.error === 'UNTRUSTED' });
})();
export {};
