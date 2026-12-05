// StateSync Landing Page — premium motion & lightweight interactions
(function () {
  'use strict';

  const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ---------------- Mobile navigation drawer ---------------- */
  const toggle = document.querySelector('.menu-toggle');
  const drawer = document.getElementById('mobile-nav');
  if (toggle && drawer) {
    const setOpen = (open) => {
      toggle.setAttribute('aria-expanded', String(open));
      toggle.setAttribute('aria-label', open ? 'Close navigation menu' : 'Open navigation menu');
      drawer.hidden = !open;
    };
    toggle.addEventListener('click', () => setOpen(drawer.hidden));
    drawer.addEventListener('click', (e) => {
      if (e.target.closest('a')) setOpen(false);
    });
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !drawer.hidden) {
        setOpen(false);
        toggle.focus();
      }
    });
    window.addEventListener('resize', () => {
      if (window.innerWidth > 820 && !drawer.hidden) setOpen(false);
    });
  }

  /* ---------------- Testimonials avatar switcher ---------------- */
  const QUOTES = [
    {
      text: '“I lost Wi-Fi midway through a quarterly board layout on my laptop, opened my tablet on the train, and landed inside the exact step-two dialog with my cursor still waiting.”',
      name: 'Sofia Navarro',
      role: 'Principal Product Designer, Meridian Labs',
    },
    {
      text: '“Two of us edited the same operational dashboard offline on separate flights. When we landed, StateSync merged every non-overlapping field and showed the one title conflict cleanly side by side.”',
      name: 'Henrik Lind',
      role: 'Staff Frontend Architect, Nordik Telemetry',
    },
    {
      text: '“Closing a tab used to wipe out scratch calculations, scroll position, and half-checked publish gates. With StateSync, returning three days later feels like never having stepped away.”',
      name: 'Dev Patel',
      role: 'Head of Engineering, Kestrel Analytics',
    },
  ];

  const buttons = [...document.querySelectorAll('[data-quote-index]')];
  const textEl = document.getElementById('quote-text');
  const authorEl = document.querySelector('.quote-author');
  const nameEl = document.getElementById('quote-name');
  const roleEl = document.getElementById('quote-role');

  if (buttons.length && textEl && nameEl && roleEl) {
    let active = 0;
    let swapTimer = null;
    const select = (idx) => {
      if (idx === active || !QUOTES[idx]) return;
      active = idx;
      buttons.forEach((b, i) => {
        const on = i === idx;
        b.classList.toggle('is-active', on);
        b.setAttribute('aria-pressed', String(on));
      });
      clearTimeout(swapTimer);
      textEl.classList.add('is-fading');
      authorEl && authorEl.classList.add('is-fading');
      swapTimer = setTimeout(() => {
        const q = QUOTES[idx];
        textEl.textContent = q.text;
        nameEl.textContent = q.name;
        roleEl.textContent = q.role;
        textEl.classList.remove('is-fading');
        authorEl && authorEl.classList.remove('is-fading');
      }, reduced ? 0 : 170);
    };
    buttons.forEach((b) => {
      b.addEventListener('click', () => select(Number(b.dataset.quoteIndex)));
    });
  }

  /* ---------------- Replayable Recovery Journal card ---------------- */
  const stage = document.querySelector('.ui-state-stage');
  const card = document.getElementById('recovery-demo-card');
  const replayRecovery = () => {
    if (!card || reduced) return;
    card.classList.remove('is-replaying');
    void card.offsetWidth;
    card.classList.add('is-replaying');
  };
  if (stage && card) {
    stage.addEventListener('click', replayRecovery);
    stage.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        replayRecovery();
      }
    });
  }

  /* ---------------- Scroll progress, sticky elevation & parallax ---------------- */
  const header = document.querySelector('.site-header');
  const bar = document.querySelector('.scroll-progress span');
  const parallaxFrames = [...document.querySelectorAll('[data-parallax]')];

  let ticking = false;
  const onScroll = () => {
    ticking = false;
    const y = window.scrollY || window.pageYOffset;
    if (header) header.classList.toggle('is-scrolled', y > 12);
    if (bar) {
      const max = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
      const p = Math.min(1, Math.max(0, y / max));
      bar.style.transform = `scaleX(${p.toFixed(4)})`;
    }
    if (!reduced && parallaxFrames.length) {
      const vh = window.innerHeight || 800;
      for (const frame of parallaxFrames) {
        const img = frame.querySelector('img');
        if (!img) continue;
        const rect = frame.getBoundingClientRect();
        if (rect.bottom < -60 || rect.top > vh + 60) continue;
        const progress = (rect.top + rect.height * 0.5 - vh * 0.5) / vh;
        const offset = Math.max(-24, Math.min(24, progress * -28));
        img.style.setProperty('--py', `${offset.toFixed(1)}px`);
      }
    }
  };
  const requestScroll = () => {
    if (!ticking) {
      ticking = true;
      requestAnimationFrame(onScroll);
    }
  };
  window.addEventListener('scroll', requestScroll, { passive: true });
  window.addEventListener('resize', requestScroll, { passive: true });
  onScroll();

  /* ---------------- Scroll-choreographed reveals ---------------- */
  if (!reduced && 'IntersectionObserver' in window) {
    document.documentElement.classList.add('has-motion');
    const targets = [...document.querySelectorAll('[data-reveal]')];
    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          entry.target.classList.add('is-visible');
          if (entry.target.contains(card)) replayRecovery();
          io.unobserve(entry.target);
        }
      },
      { threshold: 0.14, rootMargin: '0px 0px -40px 0px' }
    );
    targets.forEach((el) => io.observe(el));
  }
})();
