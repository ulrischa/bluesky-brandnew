import '../bluesky-brandnew.js';

const form = document.querySelector('#settings');
const feed = document.querySelector('#feed');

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
