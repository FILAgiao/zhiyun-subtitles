(() => {
  'use strict';
  if (location.hostname !== 'classroom.zju.edu.cn' || !/^\/living(?:room|page)\/?$/.test(location.pathname)) return;

  document.addEventListener('zy-storm-player-seek', event => {
    const video = event.target, time = event.detail;
    if (!(video instanceof HTMLVideoElement) || !Number.isFinite(time) || time < 0 || !video.isConnected) return;
    const components = [];
    for (let node = video; node; node = node.parentElement) {
      if (node.__vue__) components.push(node.__vue__);
    }
    const app = document.getElementById('app')?.__vue__;
    if (app) components.push(app);
    const seen = new Set(components);
    for (let index = 0; index < components.length && index < 2500; index++) {
      const component = components[index];
      const player = component.$refs?.player;
      if (typeof player?.setPlayerPlayTime === 'function' && player.$el instanceof Element && player.$el.contains(video)) {
        try {
          player.setPlayerPlayTime(time);
          event.preventDefault();
        } catch {
          // The reader verifies the media position and can use the native seek.
        }
        return;
      }
      for (const child of component.$children || []) {
        if (!seen.has(child)) {
          seen.add(child);
          components.push(child);
        }
      }
    }
  }, true);
})();
