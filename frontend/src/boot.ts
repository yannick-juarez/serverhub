import { apiUrl } from './config/api';

/** What both entries (the public pages and the platform) run before rendering. */

// Shopify opens the app's "App URL" after installing it, signed with shop, timestamp and hmac. When that URL is
// ServerHub's own address (rather than …/api/shopify-oauth/install), hand the request to the backend.
const shopifyLaunch = new URLSearchParams(window.location.search);
if (shopifyLaunch.has('hmac') && shopifyLaunch.has('shop') && shopifyLaunch.has('timestamp') && !shopifyLaunch.has('code')) {
  window.location.replace(`${apiUrl('/shopify-oauth/install')}${window.location.search}`);
}

// Added from here rather than index.html, where a stylesheet from another site holds back the first paint.
const fonts = document.createElement('link');
fonts.rel = 'stylesheet';
fonts.href = 'https://fonts.googleapis.com/css2?family=Azeret+Mono:ital,wght@0,100..900;1,100..900&family=Inter:ital,opsz,wght@0,14..32,100..900;1,14..32,100..900&family=Lato:ital,wght@0,100;0,300;0,400;0,700;0,900;1,100;1,300;1,400;1,700;1,900&family=Quantico:ital,wght@0,400;0,700;1,400;1,700&display=swap';
document.head.append(fonts);
