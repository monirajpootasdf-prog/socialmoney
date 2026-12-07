'use strict';

async function loadSiteIdentity() {
  const response = await fetch('/api/public/site', { cache: 'no-store' });
  if (!response.ok) throw new Error('Public site details could not be loaded.');
  const site = await response.json();
  const settings = site.settings;
  const sameAs = [
    settings.socialInstagram, settings.socialFacebook, settings.socialYoutube,
    settings.socialLinkedin, settings.socialX
  ].filter(Boolean);
  const organization = {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    name: settings.legalEntity || 'Social Money Nest',
    url: location.origin,
    ...(settings.email || settings.phone ? {
      contactPoint: {
        '@type': 'ContactPoint',
        ...(settings.email ? { email: settings.email } : {}),
        ...(settings.phone ? { telephone: settings.phone } : {}),
        contactType: 'customer support'
      }
    } : {}),
    ...(settings.officeAddress ? { address: { '@type': 'PostalAddress', streetAddress: settings.officeAddress } } : {}),
    ...(sameAs.length ? { sameAs } : {})
  };
  const schema = document.createElement('script');
  schema.type = 'application/ld+json';
  schema.textContent = JSON.stringify(organization).replace(/</g, '\\u003c');
  document.head.append(schema);

  const profiles = [
    ['Instagram', settings.socialInstagram, '◎'], ['Facebook', settings.socialFacebook, 'f'],
    ['YouTube', settings.socialYoutube, '▶'], ['LinkedIn', settings.socialLinkedin, 'in'], ['X', settings.socialX, 'X']
  ].filter(([, url]) => url);
  const socialContainer = document.querySelector('#official-social-links');
  if (socialContainer) {
    socialContainer.innerHTML = profiles.map(([name, url, glyph]) =>
      `<a class="social-profile-link" href="${url.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}" target="_blank" rel="noopener noreferrer" aria-label="${name} official profile" title="${name}"><span aria-hidden="true">${glyph}</span></a>`
    ).join('');
  }
}

loadSiteIdentity().catch(error => console.error(error));
