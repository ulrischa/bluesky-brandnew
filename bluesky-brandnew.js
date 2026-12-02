/**
 * Display recent original posts using Bluesky's official embeds.
 * Browser-ready ES module; no runtime dependencies or build step.
 */

const TAG_NAME = 'bluesky-brandnew';
const EMBED_ORIGIN = 'https://embed.bsky.app';
const FEED_URL = 'https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed';
const MAX_COUNT = 20;
const MAX_PAGES = 5;
const REQUEST_TIMEOUT = 15000;
const DID_PATTERN = /^did:[a-z]+:[A-Za-z0-9._:%-]+$/;
const HANDLE_PATTERN = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

const messages = {
  en: {
    loading: 'Loading Bluesky posts…',
    empty: 'No recent original posts found.',
    error: 'Bluesky posts could not be loaded.',
    timeout: 'Bluesky did not respond in time.',
    rateLimit: 'Bluesky is limiting requests. Please try again later.',
    config: 'Check the profile, count, theme and loading attributes.',
    stylesheet: 'Check the stylesheet attribute: use an HTTP(S) URL without credentials.',
    retry: 'Try again',
    list: 'Recent Bluesky posts',
    post: number => `Bluesky post ${number}`,
    link: number => `Open post ${number} on Bluesky`,
    ready: count => `${count} Bluesky posts selected.`,
    limited: count => `${count} posts found. The search limit was reached; older posts were not checked.`,
  },
  de: {
    loading: 'Bluesky-Beiträge werden geladen…',
    empty: 'Keine aktuellen eigenen Beiträge gefunden.',
    error: 'Die Bluesky-Beiträge konnten nicht geladen werden.',
    timeout: 'Bluesky hat nicht rechtzeitig geantwortet.',
    rateLimit: 'Bluesky begrenzt gerade die Anfragen. Bitte später erneut versuchen.',
    config: 'Bitte die Attribute profile, count, theme und loading prüfen.',
    stylesheet: 'Bitte das Attribut stylesheet prüfen: eine HTTP(S)-URL ohne Zugangsdaten verwenden.',
    retry: 'Erneut versuchen',
    list: 'Aktuelle Bluesky-Beiträge',
    post: number => `Bluesky-Beitrag ${number}`,
    link: number => `Beitrag ${number} auf Bluesky öffnen`,
    ready: count => `${count} Bluesky-Beiträge ausgewählt.`,
    limited: count => `${count} Beiträge gefunden. Das Suchlimit wurde erreicht; ältere Beiträge wurden nicht geprüft.`,
  },
};

/** Normalize a handle, DID, or official profile URL without fetching that URL. */
function parseProfile(value) {
  let actor = (value || '').trim();
  if (actor.startsWith('https://')) {
    const url = new URL(actor);
    const match = url.pathname.match(/^\/profile\/([^/]+)\/?$/);
    if (url.origin !== 'https://bsky.app' || url.username || url.password || !match) {
      throw new Error('Invalid profile URL');
    }
    actor = decodeURIComponent(match[1]);
  }
  if (actor.startsWith('did:')) {
    if (actor.length > 2048 || !DID_PATTERN.test(actor)) {
      throw new Error('Invalid DID');
    }
    return actor;
  }
  actor = actor.replace(/^@/, '').toLowerCase();
  if (actor.length > 253 || !HANDLE_PATTERN.test(actor)) {
    throw new Error('Invalid handle');
  }
  return actor;
}

/** Accept only post URIs whose author matches the requested profile. */
function selectPost(entry, actor) {
  const post = entry?.post;
  if (!post || entry.reason || !post.record || typeof post.record !== 'object'
    || post.record.$type !== 'app.bsky.feed.post' || post.record.reply) return null;
  const match = typeof post.uri === 'string'
    ? post.uri.match(/^at:\/\/(did:[a-z]+:[A-Za-z0-9._:%-]+)\/app\.bsky\.feed\.post\/([A-Za-z0-9._~:-]{1,512})$/)
    : null;
  if (!match || match[1].length > 2048 || match[2] === '.' || match[2] === '..') return null;
  if (post.author?.did !== match[1]) return null;
  const matchesActor = actor.startsWith('did:')
    ? post.author.did === actor
    : typeof post.author.handle === 'string' && post.author.handle.toLowerCase() === actor;
  return matchesActor ? { uri: post.uri, did: match[1], key: match[2] } : null;
}

/** Fetch a bounded number of pages, skipping reposts, replies and duplicates. */
async function fetchPosts(actor, count, signal) {
  const posts = [];
  const seenPosts = new Set();
  const seenCursors = new Set();
  let cursor;

  for (let page = 0; page < MAX_PAGES; page += 1) {
    const url = new URL(FEED_URL);
    url.search = new URLSearchParams({
      actor,
      limit: String(Math.max(20, count * 2)),
      filter: 'posts_no_replies',
      includePins: 'false',
    });
    if (cursor) url.searchParams.set('cursor', cursor);
    const response = await fetch(url, {
      signal,
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      redirect: 'error',
      headers: { Accept: 'application/json' },
    });
    if (!response.ok) {
      throw new Error(response.status === 429 ? 'rateLimit' : 'error');
    }
    const data = await response.json();
    if (!data || !Array.isArray(data.feed)) throw new Error('error');

    for (const entry of data.feed) {
      const post = selectPost(entry, actor);
      if (post && !seenPosts.has(post.uri)) {
        posts.push(post);
        seenPosts.add(post.uri);
        if (posts.length === count) return { posts, limited: false };
      }
    }

    cursor = data.cursor;
    if (!cursor) return { posts, limited: false };
    if (typeof cursor !== 'string' || cursor.length > 4096) throw new Error('error');
    if (seenCursors.has(cursor)) return { posts, limited: true };
    seenCursors.add(cursor);
  }
  return { posts, limited: true };
}

export class BlueskyBrandnew extends HTMLElement {
  static observedAttributes = ['profile', 'count', 'theme', 'loading', 'disabled', 'lang', 'stylesheet'];

  #root;
  #stylesheet;
  #list;
  #status;
  #retry;
  #fallback;
  #observer;
  #controller;
  #cards = new Map();
  #queued = false;
  #config;
  #text = messages.en;

  constructor() {
    super();
    this.#root = this.attachShadow({ mode: 'open' });
    this.#stylesheet = document.createElement('link');
    this.#stylesheet.rel = 'stylesheet';
    this.#stylesheet.referrerPolicy = 'no-referrer';

    this.#status = document.createElement('p');
    this.#status.setAttribute('role', 'status');
    this.#status.setAttribute('part', 'status');
    this.#retry = document.createElement('button');
    this.#retry.type = 'button';
    this.#retry.hidden = true;
    this.#retry.setAttribute('part', 'retry');
    this.#retry.addEventListener('click', () => this.reload());
    this.#list = document.createElement('ol');
    this.#list.setAttribute('role', 'list');
    this.#list.setAttribute('part', 'list');
    this.#list.tabIndex = -1;
    this.#fallback = document.createElement('slot');
    this.#root.append(this.#stylesheet, this.#status, this.#retry, this.#list, this.#fallback);
  }

  connectedCallback() {
    // Preserve values assigned before the browser upgraded this element.
    for (const property of ['profile', 'count']) {
      if (Object.hasOwn(this, property)) {
        const value = this[property];
        delete this[property];
        this[property] = value;
      }
    }
    this.#schedule();
  }

  disconnectedCallback() {
    this.#cleanup();
    this.#list.replaceChildren();
  }

  attributeChangedCallback(name, oldValue, newValue) {
    if (oldValue !== newValue) this.#schedule();
  }

  get profile() { return this.getAttribute('profile') || ''; }
  set profile(value) { this.setAttribute('profile', String(value)); }
  get count() { return Number(this.getAttribute('count') ?? 5); }
  set count(value) { this.setAttribute('count', String(value)); }

  /** Re-read configuration and fetch current posts; disabled still takes precedence. */
  reload() {
    this.#schedule();
  }

  #schedule() {
    if (this.#queued) return;
    this.#queued = true;
    queueMicrotask(() => {
      this.#queued = false;
      if (this.isConnected) this.#initialize();
    });
  }

  #cleanup() {
    this.#controller?.abort();
    this.#controller = null;
    this.#observer?.disconnect();
    this.#observer = null;
    window.removeEventListener('message', this.#handleMessage);
    this.#cards.clear();
  }

  #initialize() {
    this.#cleanup();
    this.#list.replaceChildren();
    const language = this.getAttribute('lang') || this.closest('[lang]')?.lang || document.documentElement.lang;
    this.#text = language?.toLowerCase().startsWith('de') ? messages.de : messages.en;
    this.#list.setAttribute('aria-label', this.#text.list);
    this.#retry.textContent = this.#text.retry;

    try {
      const path = (this.getAttribute('stylesheet') || '').trim();
      // Explicit paths follow HTML link semantics; the default stays beside this module.
      const url = new URL(path || './bluesky-brandnew.css', path ? this.baseURI : import.meta.url);
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
        throw new Error('Invalid stylesheet URL');
      }
      if (this.#stylesheet.href !== url.href) this.#stylesheet.href = url.href;
    } catch {
      this.#stylesheet.removeAttribute('href');
      this.#setState('error', this.#text.stylesheet);
      this.#emit('bluesky-error', { code: 'configuration' });
      return;
    }

    if (this.hasAttribute('disabled')) {
      this.#setState('disabled', '');
      return;
    }
    try {
      const actor = parseProfile(this.profile);
      const rawCount = this.getAttribute('count') ?? '5';
      const count = Number(rawCount);
      const theme = this.getAttribute('theme') || 'auto';
      const loading = this.getAttribute('loading') || 'lazy';
      if (!/^\d+$/.test(rawCount) || !Number.isInteger(count) || count < 1 || count > MAX_COUNT
        || !['auto', 'light', 'dark'].includes(theme) || !['lazy', 'eager'].includes(loading)) {
        throw new Error('Invalid configuration');
      }
      this.#config = { actor, count, theme, loading };
    } catch {
      this.#setState('error', this.#text.config);
      this.#emit('bluesky-error', { code: 'configuration' });
      return;
    }

    window.addEventListener('message', this.#handleMessage);
    this.#setState('idle', '');
    if (this.#config.loading === 'lazy' && 'IntersectionObserver' in window) {
      const observer = new IntersectionObserver(entries => {
        // A callback already queued before disconnect must not restart old work.
        if (this.#observer !== observer || !this.isConnected) return;
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          observer.unobserve(entry.target);
          if (entry.target === this) this.#load();
          else this.#mount(entry.target);
        }
      }, { rootMargin: '200px' });
      this.#observer = observer;
      observer.observe(this);
    } else {
      this.#load();
    }
  }

  async #load() {
    const controller = new AbortController();
    this.#controller = controller;
    const { actor, count } = this.#config;
    this.#setState('loading', this.#text.loading);
    const timeout = setTimeout(() => controller.abort('timeout'), REQUEST_TIMEOUT);
    try {
      const result = await fetchPosts(actor, count, controller.signal);
      if (controller !== this.#controller || !this.isConnected) return;
      for (const [index, post] of result.posts.entries()) this.#addPost(post, index + 1);
      const message = result.limited ? this.#text.limited(result.posts.length)
        : result.posts.length ? this.#text.ready(result.posts.length) : this.#text.empty;
      this.#setState(result.posts.length ? 'ready' : 'empty', message, false, result.limited);
      this.#emit('bluesky-load', { count: result.posts.length, limited: result.limited });
    } catch (error) {
      if (controller !== this.#controller || !this.isConnected) return;
      const code = controller.signal.reason === 'timeout' ? 'timeout'
        : error.message === 'rateLimit' ? 'rateLimit' : 'network';
      this.#setState('error', this.#text[code] || this.#text.error, true);
      this.#emit('bluesky-error', { code });
    } finally {
      clearTimeout(timeout);
    }
  }

  #addPost(post, number) {
    const item = document.createElement('li');
    item.setAttribute('part', 'post');
    item.setAttribute('data-pending', '');
    const link = document.createElement('a');
    link.href = `https://bsky.app/profile/${post.did}/post/${post.key}`;
    link.rel = 'noopener noreferrer';
    link.target = '_blank';
    link.textContent = this.#text.link(number);
    link.setAttribute('part', 'post-link');
    item.append(link);
    this.#cards.set(item, { post, number, link, frame: null, id: null });
    this.#list.append(item);
    if (this.#observer) this.#observer.observe(item);
    else this.#mount(item);
  }

  #mount(item) {
    const card = this.#cards.get(item);
    if (!card || card.frame || !this.isConnected) return;
    const frame = document.createElement('iframe');
    card.id = `brandnew-${crypto.getRandomValues(new Uint32Array(2)).join('-')}`;
    const url = new URL(`${EMBED_ORIGIN}/embed/${card.post.uri.slice(5)}`);
    url.searchParams.set('id', card.id);
    url.searchParams.set('colorMode', this.#config.theme === 'auto' ? 'system' : this.#config.theme);
    frame.title = this.#text.post(card.number);
    frame.width = '100%';
    frame.height = '360';
    // Match the official loader: scrollbars can cause width/height feedback loops.
    frame.setAttribute('scrolling', 'no');
    frame.referrerPolicy = 'no-referrer';
    frame.setAttribute('part', 'embed');
    frame.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox');
    frame.setAttribute('allow', 'fullscreen; picture-in-picture');
    // IntersectionObserver owns lazy loading so far-away frames have no browsing context.
    frame.loading = 'eager';
    card.frame = frame;
    frame.src = url.href;
    item.prepend(frame);
  }

  #handleMessage = event => {
    if (event.origin !== EMBED_ORIGIN || !event.data || typeof event.data !== 'object') return;
    const { id, height } = event.data;
    if (typeof id !== 'string' || typeof height !== 'number' || !Number.isFinite(height)
      || height <= 0 || height > 10000) return;
    for (const [item, card] of this.#cards) {
      if (!card.frame || card.id !== id || event.source !== card.frame.contentWindow) continue;
      card.frame.height = String(Math.ceil(height));
      item.removeAttribute('data-pending');
      // Do not remove the fallback link while someone is using it with a keyboard.
      if (this.#root.activeElement !== card.link) card.link.hidden = true;
      break;
    }
  };

  #setState(state, message, retry = false, limited = false) {
    const retryHadFocus = this.#root.activeElement === this.#retry;
    this.dataset.state = state;
    this.#status.textContent = message;
    this.#status.hidden = !message;
    this.#status.classList.toggle('visually-hidden', state === 'ready' && !limited);
    this.#list.setAttribute('aria-busy', String(state === 'loading'));
    this.#fallback.hidden = state === 'ready';
    this.#retry.hidden = !retry;
    if (retryHadFocus && !retry) this.#list.focus({ preventScroll: true });
  }

  #emit(type, detail) {
    this.dispatchEvent(new CustomEvent(type, { detail, bubbles: true, composed: true }));
  }
}

// Reusing the same module URL is safe; another implementation under this name is an error.
if (customElements.get(TAG_NAME) && customElements.get(TAG_NAME) !== BlueskyBrandnew) {
  throw new Error('The bluesky-brandnew element is already registered. Load only one version.');
}
if (!customElements.get(TAG_NAME)) customElements.define(TAG_NAME, BlueskyBrandnew);
