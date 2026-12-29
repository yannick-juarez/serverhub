/** Draws the title bar and the screens from the state sent by src/window.ts. */
const $ = (id) => document.getElementById(id);
const [heading, text] = $('message').children;

const label = (button, value) => { button.title = value; button.setAttribute('aria-label', value); };

window.shell.onState(({ platform, strings, screen, slow, title, banner, fullscreen, loading, canGoBack, canGoForward, notice }) => {
  const trouble = screen !== null && screen !== 'splash';
  document.documentElement.lang = strings.back === 'Back' ? 'en' : 'fr';
  document.body.className = [platform, fullscreen && 'fullscreen', loading && 'loading', banner && 'banner', notice && 'noticed', trouble ? 'trouble' : 'splash'].filter(Boolean).join(' ');

  $('title').textContent = banner ? banner.label : title;
  document.body.style.setProperty('--banner', banner?.background ?? '');
  document.body.style.setProperty('--banner-text', banner?.foreground ?? '');
  $('back').disabled = !canGoBack;
  $('forward').disabled = !canGoForward;
  label($('menu'), strings.menu);
  label($('back'), strings.back);
  label($('forward'), strings.forward);
  label($('reload'), strings.reload);

  $('notice').hidden = !notice;
  $('notice').className = notice ?? '';
  $('notice').title = notice === 'restored' ? strings.reload : strings.retry;
  $('notice').lastElementChild.textContent = notice ? strings[`${notice}Pill`] : '';

  heading.textContent = trouble ? strings[`${screen}Title`] : '';
  text.textContent = trouble ? strings[`${screen}Text`] : slow ? strings.slow : strings.loading;
  $('retry').hidden = !trouble;
  $('retry').textContent = screen === 'crashed' ? strings.reload : strings.retry;
  $('hint').textContent = trouble && screen !== 'crashed' ? strings.retrying : '';
});

for (const id of ['menu', 'back', 'forward', 'reload']) $(id).addEventListener('click', () => window.shell.send(id));
$('retry').addEventListener('click', () => window.shell.send('reload'));
// Offline: check again. Back online: reload the page, if the user wants fresh data.
$('notice').addEventListener('click', () => window.shell.send($('notice').className === 'restored' ? 'reload' : 'network'));
for (const event of ['online', 'offline']) window.addEventListener(event, () => window.shell.send('network'));
