'use strict';

const pageRoot = document.querySelector('#site-page');
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, character => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[character]);
const dateLabel = value => new Date(value).toLocaleDateString('en-IN', {
  timeZone: 'Asia/Kolkata', dateStyle: 'medium'
});
const rupees = value => `₹${Number(value).toLocaleString('en-IN')}`;

function policySection(title, body) {
  return `<section class="site-card"><h2>${title}</h2>${body
    ? `<div class="policy-copy">${escapeHtml(body)}</div>`
    : '<p>This information has not been published yet. Please check back later or contact support.</p>'}</section>`;
}

function renderPage(path, site) {
  const { settings, faqs, reviews, payouts } = site;
  if (path === '/privacy-policy') return `<div class="site-heading"><p class="eyebrow">POLICY</p><h1>Privacy Policy</h1></div>${policySection('Privacy Policy', settings.privacyPolicy)}`;
  if (path === '/terms') return `<div class="site-heading"><p class="eyebrow">POLICY</p><h1>Terms and Conditions</h1></div>${policySection('Terms and Conditions', settings.terms)}`;
  if (path === '/refund-policy') return `<div class="site-heading"><p class="eyebrow">POLICY</p><h1>Refund Policy</h1></div>${policySection('Refund Policy', settings.refundPolicy)}`;
  if (path === '/faq') {
    return `<div class="site-heading"><p class="eyebrow">HELP CENTRE</p><h1>Frequently Asked Questions</h1><p>Answers use the current plan limits and published payout terms. Earnings depend on tasks being available and approved.</p></div>
      <div class="faq-list">${faqs.map(faq => `<details class="site-card faq-item"><summary>${escapeHtml(faq.question)}</summary><p>${escapeHtml(faq.answer)}</p></details>`).join('')}
      <details class="site-card faq-item"><summary>30% renewal charge kya deactivation fee hai?</summary><p>Agar 10 consecutive days tak koi task approve na ho, account inactive ho sakta hai. Re-activation optional hai; plan price ka 30% renewal charge hai, alag deactivation penalty nahi.</p></details></div>`;
  }
  if (path === '/reviews') {
    const average = reviews.length ? (reviews.reduce((sum, review) => sum + review.rating, 0) / reviews.length).toFixed(1) : null;
    return `<div class="site-heading"><p class="eyebrow">CUSTOMER FEEDBACK</p><h1>Customer ratings and reviews</h1><p>${reviews.length ? `${average} out of 5 from ${reviews.length} review${reviews.length === 1 ? '' : 's'} linked to confirmed payouts.` : 'No customer reviews have been published yet.'}</p></div>
      <div class="review-list">${reviews.map(review => `<article class="site-card customer-review-card"><div class="review-rating" aria-label="${review.rating} out of 5 stars">${'★'.repeat(review.rating)}${'☆'.repeat(5 - review.rating)} <span>${review.rating}/5</span></div><p>${escapeHtml(review.comment)}</p><div class="review-byline">${escapeHtml(review.displayName)} · ${escapeHtml(dateLabel(review.created_at))}</div></article>`).join('')}</div>
      <p class="fineprint">Reviews are submitted by customers with a confirmed payout. Sign in and open your dashboard after a payout to leave a rating and review.</p>`;
  }
  if (path === '/payouts') {
    return `<div class="site-heading"><p class="eyebrow">PAYMENT TRANSPARENCY</p><h1>Published payout records</h1><p>Records are added only after the administrator confirms the payment and enters its transaction ID. Personal details are not shown; only the last four transaction ID characters are displayed.</p></div>
      ${payouts.length ? `<div class="table-wrap site-card"><table><thead><tr><th>Date</th><th>Amount</th><th>Transaction reference</th></tr></thead><tbody>${payouts.map(payout => `<tr><td>${escapeHtml(dateLabel(payout.paid_at))}</td><td>${escapeHtml(rupees(payout.amount))}</td><td>••••${escapeHtml(payout.transactionTail)}</td></tr>`).join('')}</tbody></table></div>` : '<section class="site-card"><p>No payout records have been published yet.</p></section>'}`;
  }
  return '<section class="site-card"><h1>Page not found</h1><a href="/">Return to the website</a></section>';
}

async function loadPage() {
  try {
    const response = await fetch('/api/public/site', { cache: 'no-store' });
    if (!response.ok) throw new Error('Page information could not be loaded.');
    const site = await response.json();
    const path = location.pathname.replace(/\/+$/, '') || '/';
    const titles = {
      '/privacy-policy': 'Privacy Policy', '/terms': 'Terms and Conditions',
      '/refund-policy': 'Refund Policy',
      '/faq': 'Frequently Asked Questions', '/reviews': 'Customer Reviews', '/payouts': 'Payout Records'
    };
    const descriptions = {
      '/privacy-policy': 'Read the Social Money Nest privacy policy and how personal information is handled.',
      '/terms': 'Read the terms and conditions for Social Money Nest plans, tasks and payouts.',
      '/refund-policy': 'Read the Social Money Nest refund policy and contact details.',
      '/faq': 'Direct answers about Social Money Nest safety, withdrawal processing and plan earning limits.',
      '/reviews': 'Read customer ratings and reviews associated with confirmed payouts.',
      '/payouts': 'View confirmed payout records with transaction references partially masked.'
    };
    document.title = `${titles[path] || 'Information'} | Social Money Nest`;
    document.querySelector('meta[name="description"]').content = descriptions[path] || 'Official information and customer support for Social Money Nest.';
    pageRoot.innerHTML = `${site.payoutNotice
      ? '<div class="payout-notice" role="status">A payout issue has been reported and verified by the site administrator. Please contact support if you need help with your withdrawal.</div>'
      : ''}${renderPage(path, site)}`;
    if (path === '/faq') {
      const schema = {
        '@context': 'https://schema.org', '@type': 'FAQPage',
        mainEntity: site.faqs.map(faq => ({
          '@type': 'Question', name: faq.question,
          acceptedAnswer: { '@type': 'Answer', text: faq.answer }
        }))
      };
      const script = document.createElement('script');
      script.type = 'application/ld+json';
      script.textContent = JSON.stringify(schema).replace(/</g, '\\u003c');
      document.head.append(script);
    }
  } catch (error) {
    pageRoot.innerHTML = `<section class="site-card"><h1>Unable to load this page</h1><p>${escapeHtml(error.message)}</p><a href="/">Return to the website</a></section>`;
  }
}

loadPage();
