(() => {
  'use strict';

  // The interactive app reads the replay route from the hash during startup.
  const replay = ZYClassroomSites.legacyReplayDestination(location);
  if (replay) history.replaceState(history.state, '', replay);

  const entry = { ready: null, finish() {} };
  globalThis.ZYStormEntry = entry;
  entry.ready = chrome.runtime.sendMessage({type: 'zy-storm-entry', action: 'consume'}).then(result => {
    if (!result?.ok) return false;

    const loading = document.createElement('div');
    loading.id = 'zy-storm-entry-loading';
    loading.setAttribute('role', 'status');
    loading.textContent = '正在打开暴风吸入…';
    loading.style.cssText = 'position:fixed;inset:0;z-index:2147483647;display:grid;place-items:center;background:#f6f8fc;color:#203248;font:600 16px system-ui,sans-serif';
    document.documentElement.append(loading);

    const timeout = setTimeout(() => entry.finish(), 12000);
    entry.finish = () => {
      clearTimeout(timeout);
      loading.remove();
    };
    return true;
  }).catch(() => false);
})();
