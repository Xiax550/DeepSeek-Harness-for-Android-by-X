(function () {
  if (window.__dhaSettingsEntry) return 'ok';
  window.__dhaSettingsEntry = 1;

  function open() {
    try {
      if (window.DHANative) window.DHANative.openSettings();
    } catch (e) {}
  }

  var ICON = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" '
    + 'stroke-width="1.8" stroke-linecap="round">'
    + '<path d="M4 7h8M16 7h4M4 12h3M11 12h9M4 17h10M18 17h2"/>'
    + '<circle cx="14" cy="7" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="16" cy="17" r="2"/></svg>';

  function rail() {
    try {
      var host = document.querySelector('[class*="bhn1Oq_rail"]')
        || document.querySelector('[class*="_rail"]');
      if (!host || document.getElementById('dha-rail-settings')) return;
      var button = document.createElement('button');
      button.id = 'dha-rail-settings';
      button.type = 'button';
      button.className = 'dha-rail-settings';
      button.setAttribute('aria-label', 'DHA 应用设置');
      button.innerHTML = ICON;
      button.addEventListener('click', function (event) {
        event.preventDefault();
        event.stopPropagation();
        open();
      }, true);
      host.appendChild(button);
    } catch (e) {}
  }

  function card() {
    try {
      var content = document.querySelector('[class*="VOzbGW_content"]');
      if (!content || document.getElementById('dha-app-settings')) return;
      var button = document.createElement('button');
      button.id = 'dha-app-settings';
      button.type = 'button';
      button.className = 'dha-app-settings';
      button.innerHTML = '<span class="dha-app-settings-text">'
        + '<span class="dha-app-settings-title">DHA 应用设置</span>'
        + '<span class="dha-app-settings-sub">启动、沙箱、恢复、更新、页面增强</span>'
        + '</span><span class="dha-app-settings-arrow">›</span>';
      button.addEventListener('click', function (event) {
        event.preventDefault();
        event.stopPropagation();
        open();
      }, true);
      var header = content.querySelector('[class*="VOzbGW_header"]');
      if (header && header.nextSibling) content.insertBefore(button, header.nextSibling);
      else if (header) content.appendChild(button);
      else content.insertBefore(button, content.firstChild);
    } catch (e) {}
  }

  function railActive() {
    try {
      var col = document.querySelector('[class*="sidebarCol"]');
      if (!col) return;
      var items = col.querySelectorAll('[class*="newSession"],[class*="panelRow"],[class*="searchButton"]');
      for (var i = 0; i < items.length; i++) {
        var item = items[i];
        if (item.__dhaActiveBound) continue;
        item.__dhaActiveBound = 1;
        item.addEventListener('click', (function (self) {
          return function () {
            for (var k = 0; k < items.length; k++) items[k].classList.remove('dha-rail-active');
            self.classList.add('dha-rail-active');
          };
        })(item), true);
      }
    } catch (e) {}
  }

  function defaultActive() {
    try {
      var col = document.querySelector('[class*="sidebarCol"]');
      if (!col) return;
      var marked = col.querySelector('.dha-rail-active');
      if (marked) return;
      if (document.querySelector('[class*="composerHero"]')) {
        var start = col.querySelector('[class*="newSession"]');
        if (start) start.classList.add('dha-rail-active');
      }
    } catch (e) {}
  }

  function all() {
    rail();
    railActive();
    defaultActive();
    card();
  }

  all();
  try {
    new MutationObserver(all).observe(document.body, { childList: true, subtree: true });
  } catch (e) {}
  return 'ok';
})()
