'use strict';

// Fades homepage blocks in as they scroll into view. Without this script, or with
// reduced motion switched on, everything is simply visible.
(() => {
  const landing = document.querySelector('#landing');
  if (!landing || !('IntersectionObserver' in window) || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const targets = '.section .eyebrow, .section h2, .steps article, .plan-card, .job-card, .stat-card';
  const seen = new WeakSet();

  const observer = new IntersectionObserver(entries => {
    entries.filter(entry => entry.isIntersecting).forEach((entry, index) => {
      const element = entry.target;
      observer.unobserve(element);
      element.style.animationDelay = `${Math.min(index, 5) * 90}ms`;
      element.classList.add('reveal-in');
      element.addEventListener('animationend', event => {
        if (event.target !== element || event.animationName !== 'revealIn') return;
        element.classList.remove('reveal', 'reveal-in');
        element.style.animationDelay = '';
      });
    });
  }, { threshold: 0.08 });

  function watch() {
    landing.querySelectorAll(targets).forEach(element => {
      // A job card's small label moves with its card.
      if (seen.has(element) || element.parentElement.closest('.job-card')) return;
      seen.add(element);
      element.classList.add('reveal');
      observer.observe(element);
    });
  }

  watch();
  // Plans and jobs are added after their data loads.
  new MutationObserver(watch).observe(landing, { childList: true, subtree: true });
})();
