/* Modern layer: light/dark switch and gentle scroll reveals. Pages stay readable without it. */
(function () {
  'use strict';
  var root = document.documentElement;

  /* Light / dark switch, added to the navigation. Dark is the default (set on the html tag); a stored choice overrides it. */
  var links = document.querySelector('.nav-links');
  if (links) {
    var button = document.createElement('button');
    button.type = 'button';
    button.className = 'theme-toggle';
    button.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><g data-sun><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4M2 12h2m16 0h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></g><path data-moon d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z"/></svg><span class="theme-toggle-label"></span>';
    var label = button.querySelector('.theme-toggle-label');
    function current() { return root.getAttribute('data-theme') === 'dark' ? 'dark' : 'light'; }
    function paint() {
      var dark = current() === 'dark';
      button.setAttribute('aria-pressed', String(dark));
      button.setAttribute('aria-label', dark ? 'Switch to light mode' : 'Switch to dark mode');
      label.textContent = dark ? 'Light' : 'Dark';
      var meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.setAttribute('content', dark ? '#0b1311' : '#f7f8f5');
    }
    button.addEventListener('click', function () {
      var next = current() === 'dark' ? 'light' : 'dark';
      root.setAttribute('data-theme', next);
      try { localStorage.setItem('va-theme', next); } catch (error) { /* storage unavailable */ }
      paint();
    });
    links.appendChild(button);
    paint();
  }

  /* Header gains a soft shadow once the page is scrolled. */
  var header = document.querySelector('.site-header');
  if (header) {
    var onScroll = function () { header.classList.toggle('is-scrolled', window.scrollY > 8); };
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
  }

  /* Scroll reveals. Skipped when the visitor prefers reduced motion. */
  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduce || !('IntersectionObserver' in window)) return;
  var targets = Array.prototype.slice.call(document.querySelectorAll(
    'main > section, .explore-item, .interest-summary, .card, .timeline-item, .memory-card, .contact-card, .thought'
  ));
  var viewport = window.innerHeight || 800;
  var observer = new IntersectionObserver(function (entries) {
    entries.forEach(function (entry) {
      if (!entry.isIntersecting) return;
      entry.target.classList.add('is-in');
      observer.unobserve(entry.target);
    });
  }, { rootMargin: '0px 0px -8% 0px', threshold: 0.06 });
  targets.forEach(function (element) {
    if (element.getBoundingClientRect().top < viewport * 0.9) return; /* already on screen: leave as is */
    var siblings = element.parentElement ? Array.prototype.indexOf.call(element.parentElement.children, element) : 0;
    element.style.setProperty('--reveal-delay', (Math.min(siblings, 5) * 70) + 'ms');
    element.classList.add('reveal');
    observer.observe(element);
  });
}());

/* Ride videos: nothing loads from YouTube until a visitor presses play. */
(function () {
  'use strict';
  Array.prototype.forEach.call(document.querySelectorAll('.ride-video[data-video]'), function (button) {
    button.addEventListener('click', function () {
      if (button.classList.contains('is-playing')) return;
      var id = button.getAttribute('data-video');
      if (!/^[\w-]{11}$/.test(id)) return;
      var frame = document.createElement('iframe');
      frame.src = 'https://www.youtube-nocookie.com/embed/' + id + '?autoplay=1&rel=0';
      frame.title = (button.getAttribute('aria-label') || 'Ride video').replace(/^Play video: /, '');
      frame.allow = 'accelerometer; autoplay; encrypted-media; gyroscope; picture-in-picture; fullscreen';
      frame.allowFullscreen = true;
      frame.referrerPolicy = 'strict-origin-when-cross-origin';
      button.textContent = '';
      button.appendChild(frame);
      button.classList.add('is-playing');
    });
  });
}());