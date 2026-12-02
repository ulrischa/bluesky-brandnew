import '../bluesky-brandnew.js';

const form = document.querySelector('#settings');
const feed = document.querySelector('#feed');
const width = document.querySelector('#width');
const gap = document.querySelector('#gap');

// CSS changes resize existing embeds without fetching posts again.
width.addEventListener('input', () => {
  feed.style.maxInlineSize = `${width.valueAsNumber}px`;
  document.querySelector('#width-value').value = width.value;
});

gap.addEventListener('input', () => {
  feed.style.setProperty('--bluesky-gap', `${gap.valueAsNumber}px`);
  document.querySelector('#gap-value').value = gap.value;
});

form.addEventListener('submit', event => {
  event.preventDefault();
  const data = new FormData(form);
  feed.profile = data.get('profile').trim();
  feed.count = Number(data.get('count'));
  feed.setAttribute('theme', data.get('theme'));
  const link = feed.querySelector('a');
  // The component validates arbitrary profile input; keep this fallback URL fixed.
  link.href = 'https://bsky.app/';
  link.textContent = 'Open Bluesky';
  feed.reload();
});
