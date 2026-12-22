// Glimpse tracker. No cookies. Nothing is stored in the browser unless glimpse.optIn() is called.
// <script defer src="https://your-glimpse-host/t/script.js" data-site="gl_..."></script>
(function (w, d) {
  var el = d.currentScript || d.querySelector('script[data-site]'),
    prior = w.glimpse;
  if (!el || (prior && prior.optIn)) return;
  var data = el.dataset, key = data.site, store = 'glimpse:' + key, CONSENT = 1,
    n = navigator, loc = location,
    local = /^(localhost|127[.\d]+|0\.0\.0\.0|\[::1\])$|\.local(host)?$/.test(loc.hostname) || loc.protocol === 'file:',
    off = !key || n.globalPrivacyControl || n.doNotTrack === '1' || (local && !('local' in data)),
    arrival = (/^[\w-]+:\/\/[^/?#]+/.exec(d.referrer) || [])[0], referrer = arrival,
    sent = Promise.resolve(), lastPage, reported = Date.now(), active = 0, MINUTE = 60000,
    // IDs opted out of whose erasure is not confirmed yet. Each has its own entry, so two tabs
    // never overwrite each other's. `unsaved` holds those that only this page still knows.
    waiting = store + ':erase:', unsaved = [];

  // Re-read for every event, so other tabs follow an opt-in or opt-out at once.
  function saved() {
    try { return JSON.parse(localStorage.getItem(store)); } catch (e) { return null; }
  }
  function optedIn() {
    var s = saved();
    return !off && !!s && s.c === CONSENT && !!s.id;
  }
  function post(path, body, mode) {
    // A plain string body is text/plain, which needs no preflight. The origin is always sent,
    // whatever the page's own referrer policy, because the server checks it.
    return fetch(new URL(path, el.src), {
      method: 'POST', mode: mode, credentials: 'omit', keepalive: true,
      referrerPolicy: 'strict-origin', body: JSON.stringify(body)
    });
  }

  function pending() {
    var ids = unsaved.slice(), now = Date.now();
    try {
      Object.keys(localStorage).forEach(function (name) {
        if (name.indexOf(waiting)) return;
        var at = parseFloat(localStorage.getItem(name)), id = name.slice(waiting.length);
        ids.push(id);
        // After 90 days the server has erased the ID by itself. The clock may have been wrong, so
        // this page still asks.
        if (at < now - 90 * 1440 * MINUTE) {
          unsaved.push(id);
          return localStorage.removeItem(name);
        }
        // An unreadable or future time starts again, so that it does end.
        if (!(at <= now)) localStorage.setItem(name, now);
      });
    } catch (e) {}
    return ids;
  }
  // Resolves to whether the server confirmed. Never rejects.
  function forget(id) {
    return new Promise(function (done) {
      done(post('forget', { v: 1, k: key, id: id }, 'cors'));
    }).then(function (r) { return r.ok; }).catch(function () { return false; });
  }
  // Resolves to true when no erasure is left to confirm.
  function erase(ids) {
    return Promise.all(ids.map(function (id) {
      return forget(id).then(function (ok) {
        if (!ok) return;
        unsaved = unsaved.filter(function (other) { return other !== id; });
        try { localStorage.removeItem(waiting + id); } catch (e) {}
      });
    })).then(function () { return !pending().length; });
  }

  function pagePath() {
    var hash = 'hash' in data && loc.hash.replace(/^#!?\/?/, '').split('?')[0];
    return hash ? loc.pathname.replace(/\/$/, '') + '/' + hash : loc.pathname;
  }
  // The page without its query, except the campaign fields.
  function pageUrl() {
    var from = new URLSearchParams(loc.search), keep = new URLSearchParams();
    ['utm_source', 'utm_medium', 'utm_campaign', 'ref', 'source'].forEach(function (name) {
      if (from.get(name)) keep.set(name, from.get(name).slice(0, 100));
    });
    return loc.protocol + '//' + loc.host + pagePath().slice(0, 1000) + ('' + keep && '?' + keep);
  }
  // Added only after opt-in.
  function details(props) {
    var width = w.innerWidth, out = {
      c: CONSENT, id: saved().id,
      s: width < 480 ? 'xs' : width < 768 ? 'sm' : width < 1024 ? 'md' : width < 1440 ? 'lg' : 'xl'
    }, version = (data.version || '').replace(/[^\w .+()-]/g, '').slice(0, 40);
    if (/^[a-z]{2,3}(-[a-z\d]{1,8}){0,3}$/i.test(n.language)) out.l = n.language;
    if (version) out.a = version;
    Object.keys(props || {}).slice(0, 10).forEach(function (name) {
      var value = props[name];
      if (typeof value === 'string') value = value.slice(0, 120);
      if (/^[a-z][\w-]{0,39}$/i.test(name) && (/string|boolean/.test(typeof value) || Number.isFinite(value)))
        (out.p = out.p || {})[name] = value;
    });
    return out;
  }
  function send(name, props) {
    try {
      name = String(name).trim().slice(0, 60);
      if (off || !name) return;
      if (d.prerendering) return d.addEventListener('prerenderingchange', function () { send(name, props); }, { once: true });
      var body = { v: 1, k: key, n: name, u: pageUrl() };
      if (referrer && name !== 'engagement') body.r = referrer;
      if (name === 'pageview') referrer = '';
      if (optedIn()) body.d = details(props);
      var ignore = function () {};
      // Settles once every request so far has.
      sent = Promise.all([sent, post('event', body, 'no-cors').catch(ignore)]).then(ignore);
    } catch (e) {}
  }
  function page() {
    // Query-only changes and repeated pushState calls for one page are not new pageviews.
    if (lastPage === pagePath()) return;
    lastPage = pagePath();
    send('pageview');
  }

  function glimpse(name, props) { send(name, props); }
  glimpse.optedIn = optedIn;
  // True when saved. False with Global Privacy Control, Do Not Track, no storage or plain http.
  glimpse.optIn = function () {
    if (off) return false;
    try {
      // Details start with the next page or event, as a new visit with the same origin.
      if (!optedIn()) referrer = arrival;
      localStorage.setItem(store, JSON.stringify({ c: CONSENT, id: (saved() || {}).id || crypto.randomUUID(), at: new Date().toISOString() }));
      return optedIn();
    } catch (e) { return false; }
  };
  // Resolves to true once the server has deleted everything stored for this browser's ID. Until
  // then the ID waits in storage, and every page load and every call here asks again.
  glimpse.optOut = function () {
    var id = (saved() || {}).id, ids;
    try { localStorage.removeItem(store); } catch (e) {}
    if (id) try { localStorage.setItem(waiting + id, Date.now()); } catch (e) { unsaved.push(id); }
    ids = pending();
    if (!ids.length) return Promise.resolve(true);
    // Now, in case the page closes, and again after every event that was already on its way.
    ids.forEach(forget);
    return sent.then(function () { return erase(ids); });
  };
  w.glimpse = glimpse;
  erase(pending());

  if (!off && !('manual' in data)) {
    page();
    var push = history.pushState;
    history.pushState = function () {
      var result = push.apply(this, arguments);
      page();
      return result;
    };
    w.addEventListener('popstate', page);
    if ('hash' in data) w.addEventListener('hashchange', page);
    // Restored from the back/forward cache: the person is looking at the page again.
    w.addEventListener('pageshow', function (e) { if (e.persisted) { lastPage = null; page(); } });
  }
  // Time on the page: reported on leaving, and every few minutes of use, because a visit ends
  // after 30 minutes without news.
  function engaged() {
    if (Date.now() - reported <= 5000) return;
    send('engagement');
    reported = Date.now();
    active = 0;
  }
  if (!off) {
    // Not scroll: pages also scroll by themselves.
    ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'].forEach(function (type) {
      // Capturing, because editors and games often stop these events.
      w.addEventListener(type, function () { active = Date.now(); }, { passive: true, capture: true });
    });
    d.addEventListener('visibilitychange', function () {
      if (d.visibilityState === 'hidden') engaged();
      reported = Date.now();
      active = 0;
    });
    // After sleep the timer fires late, and use from before it says nothing about now.
    setInterval(function () {
      if (d.visibilityState === 'visible' && Date.now() - active < 5 * MINUTE) engaged();
    }, 4 * MINUTE);
  }
  ((prior && prior.q) || []).forEach(function (args) { send(args[0], args[1]); });
})(window, document);
