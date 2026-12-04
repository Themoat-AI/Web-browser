'use strict';
/**
 * Optional ad & tracker shield. It is OFF by default — Nova blocks nothing
 * unless you switch "Ad & tracker shield" on in Settings.
 */
const DOMAINS = [
  'doubleclick.net', 'googlesyndication.com', 'googleadservices.com', 'google-analytics.com',
  'googletagmanager.com', 'googletagservices.com', 'adservice.google.com', 'pagead2.googlesyndication.com',
  'adnxs.com', 'adsrvr.org', 'advertising.com', 'amazon-adsystem.com', 'scorecardresearch.com',
  'quantserve.com', 'outbrain.com', 'taboola.com', 'criteo.com', 'criteo.net', 'rubiconproject.com',
  'pubmatic.com', 'openx.net', 'casalemedia.com', 'moatads.com', 'adform.net', 'adroll.com',
  'hotjar.com', 'mixpanel.com', 'segment.io', 'segment.com', 'fullstory.com', 'mouseflow.com',
  'crazyegg.com', 'chartbeat.com', 'newrelic.com', 'nr-data.net', 'bat.bing.com', 'ads.linkedin.com',
  'ads.twitter.com', 'analytics.twitter.com', 'connect.facebook.net', 'facebook.com/tr', 'yieldmo.com',
  'zedo.com', 'media.net', 'smartadserver.com', 'teads.tv', 'sharethrough.com', 'bidswitch.net',
  'contextweb.com', 'indexww.com', '33across.com', 'lijit.com', 'sovrn.com', 'gumgum.com',
  'serving-sys.com', 'eyeota.net', 'bluekai.com', 'krxd.net', 'demdex.net', 'omtrdc.net',
  'everesttech.net', 'mathtag.com', 'turn.com', 'mookie1.com', 'tapad.com', 'adsafeprotected.com',
  'doubleverify.com', 'ads.yahoo.com', 'analytics.yahoo.com', 'popads.net', 'popcash.net',
  'propellerads.com', 'exoclick.com', 'trafficjunky.net', 'juicyads.com', 'adcash.com',
  'clarity.ms', 'branch.io', 'appsflyer.com', 'adjust.com', 'kochava.com', 'braze.com',
  'onesignal.com', 'pushcrew.com', 'yandex.ru/metrika', 'mc.yandex.ru', 'statcounter.com'
];

const hostSet = new Set(DOMAINS.filter(d => !d.includes('/')));
const pathRules = DOMAINS.filter(d => d.includes('/'));
const URL_PATTERNS = [/\/ads?[\/_.-]/i, /[?&]ad_?unit/i, /\/pagead\//i, /\/adserver/i, /\/prebid/i];

function isTrackerOrAd(url) {
  let u; try { u = new URL(url); } catch { return false; }
  const parts = u.hostname.split('.');
  for (let i = 0; i < parts.length - 1; i++) if (hostSet.has(parts.slice(i).join('.'))) return true;
  const hp = u.hostname + u.pathname;
  for (const r of pathRules) if (hp.includes(r)) return true;
  return URL_PATTERNS.some(p => p.test(u.pathname + u.search));
}

module.exports = { isTrackerOrAd };
