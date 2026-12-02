import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const root = new URL('../', import.meta.url);
const did = 'did:plc:z72i7hdynmk6r22z27h6tvur';
const actor = 'example.test';
const apiPattern = 'https://public.api.bsky.app/**';
const embedPattern = 'https://embed.bsky.app/**';
const csp = "default-src 'none'; script-src 'self'; style-src 'self'; connect-src https://public.api.bsky.app; frame-src https://embed.bsky.app; base-uri 'none'; object-src 'none'";
let server;
let browser;
let origin;

function post(key, options = {}) {
  return {
    post: {
      uri: `at://${did}/app.bsky.feed.post/${key}`,
      author: { did, handle: actor },
      record: { $type: 'app.bsky.feed.post', text: 'Example post', ...options.record },
      ...options.post,
    },
    ...options.entry,
  };
}

function fixtureEmbed() {
  return `<!doctype html><meta charset="utf-8"><p>Official embed fixture</p>
    <script>
      window.sendHeight = (height, id = new URLSearchParams(location.search).get('id')) => {
        parent.postMessage({ height, id }, '*');
      };
      sendHeight(240);
    </script>`;
}

before(async () => {
  server = createServer(async (request, response) => {
    response.setHeader('Content-Security-Policy', csp);
    const path = new URL(request.url, 'http://localhost').pathname;
    if (path === '/' || path === '/unregistered' || path === '/nested/page/') {
      response.setHeader('Content-Type', 'text/html');
      response.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Fixture</title>
        ${path === '/' ? '<script type="module" src="/bluesky-brandnew.js"></script>' : ''}
        </head><body><main></main></body></html>`);
      return;
    }
    const files = {
      '/bluesky-brandnew.js': 'bluesky-brandnew.js',
      '/bluesky-brandnew.css': 'bluesky-brandnew.css',
      '/assets/js/bluesky-brandnew.js': 'bluesky-brandnew.js',
      '/assets/js/bluesky-brandnew.css': 'bluesky-brandnew.css',
      '/assets/css/bluesky-brandnew.css': 'bluesky-brandnew.css',
      '/example/index.html': 'example/index.html',
      '/example/example.js': 'example/example.js',
      '/example/example.css': 'example/example.css',
    };
    if (!Object.hasOwn(files, path)) { response.writeHead(404).end(); return; }
    try {
      response.setHeader('Content-Type', path.endsWith('.html') ? 'text/html' : path.endsWith('.js') ? 'text/javascript' : 'text/css');
      response.end(await readFile(new URL(files[path], root)));
    } catch { response.writeHead(500).end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({
    executablePath: process.env.BROWSER_EXECUTABLE_PATH || undefined,
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
    headless: true,
  });
});

after(async () => {
  await browser?.close();
  if (server) await new Promise(resolve => server.close(resolve));
});

async function setup(t, respond = () => ({ feed: Array.from({ length: 5 }, (_, i) => post(`p${i}`)) })) {
  const context = await browser.newContext({ viewport: { width: 800, height: 600 } });
  t.after(() => context.close());
  const page = await context.newPage();
  const requests = [];
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    window.violations = [];
    window.events = [];
    document.addEventListener('securitypolicyviolation', event => window.violations.push(event.violatedDirective));
    for (const type of ['bluesky-load', 'bluesky-error']) {
      document.addEventListener(type, event => window.events.push({ type, ...event.detail }));
    }
  });
  await page.route(apiPattern, async route => {
    const url = new URL(route.request().url());
    requests.push(url);
    const result = await respond(url, route, requests.length);
    if (result === null) return;
    await route.fulfill({ json: result });
  });
  await page.route(embedPattern, route => route.fulfill({ contentType: 'text/html', body: fixtureEmbed() }));
  await page.goto(origin);
  await page.evaluate(() => customElements.whenDefined('bluesky-brandnew'));
  t.after(() => {
    assert.deepEqual(errors, [], 'No uncaught browser errors');
  });
  return { page, context, requests, errors };
}

async function add(page, attrs = {}) {
  await page.evaluate(attrs => {
    const component = document.createElement('bluesky-brandnew');
    for (const [name, value] of Object.entries(attrs)) component.setAttribute(name, value);
    document.querySelector('main').append(component);
  }, { profile: actor, loading: 'eager', ...attrs });
}

async function state(page, expected, index = 0) {
  await page.waitForFunction(({ expected, index }) =>
    document.querySelectorAll('bluesky-brandnew')[index]?.dataset.state === expected,
  { expected, index }, { timeout: 5000 });
}

async function frames(page) {
  return page.locator('bluesky-brandnew iframe').evaluateAll(nodes => nodes.map(node => ({
    src: node.src, height: node.height, title: node.title, sandbox: node.getAttribute('sandbox'),
    referrerPolicy: node.referrerPolicy,
  })));
}

test('selects latest original posts, fills via cursors, and honors a strict CSP', async t => {
  const { page, requests } = await setup(t, url => url.searchParams.has('cursor')
    ? { feed: [post('one'), post('three'), post('four'), post('five'), post('six')] }
    : {
      feed: [post('pin', { entry: { reason: { $type: 'app.bsky.feed.defs#reasonPin' } } }),
        post('repost', { entry: { reason: { $type: 'app.bsky.feed.defs#reasonRepost' } } }),
        post('reply', { record: { reply: {} } }), post('one'), post('two')],
      cursor: 'next & page=2',
    });
  await add(page);
  await state(page, 'ready');
  await page.waitForFunction(() => [...document.querySelector('bluesky-brandnew').shadowRoot.querySelectorAll('iframe')].every(f => f.height === '240'));
  const selected = await frames(page);
  assert.equal(selected.length, 5);
  assert.deepEqual(selected.map(frame => new URL(frame.src).pathname.split('/').pop()), ['one', 'two', 'three', 'four', 'five']);
  assert.equal(requests.length, 2);
  assert.equal(requests[0].searchParams.get('includePins'), 'false');
  assert.equal(requests[0].searchParams.get('filter'), 'posts_no_replies');
  assert.equal(requests[1].searchParams.get('cursor'), 'next & page=2');
  assert.ok(selected.every(frame => frame.title && frame.referrerPolicy === 'no-referrer'));
  assert.ok(selected.every(frame => !new URL(frame.src).searchParams.has('ref_url')));
  assert.ok(selected.every(frame => !frame.sandbox.includes('allow-top-navigation')));
  assert.deepEqual(await page.evaluate(() => window.violations), []);
});

test('delays the feed and individual frames until they are near the viewport', async t => {
  const { page, requests } = await setup(t);
  await page.evaluate(() => {
    const spacer = document.createElement('div');
    spacer.style.height = '4000px';
    document.querySelector('main').append(spacer);
  });
  await add(page, { loading: 'lazy' });
  await state(page, 'idle');
  await page.waitForTimeout(100);
  assert.equal(requests.length, 0);
  await page.locator('bluesky-brandnew').scrollIntoViewIfNeeded();
  await state(page, 'ready');
  await page.waitForTimeout(100);
  const initial = await frames(page);
  assert.ok(initial.length > 0 && initial.length < 5);
  await page.locator('bluesky-brandnew li').last().scrollIntoViewIfNeeded();
  await page.waitForFunction(() => document.querySelector('bluesky-brandnew').shadowRoot.querySelectorAll('iframe').length === 5);
  assert.equal(requests.length, 1);
});

test('disabled makes no requests, removes frames, and can be re-enabled', async t => {
  const { page, requests } = await setup(t);
  await add(page, { disabled: 'false' });
  await state(page, 'disabled');
  assert.equal(requests.length, 0);
  await page.evaluate(() => document.querySelector('bluesky-brandnew').removeAttribute('disabled'));
  await state(page, 'ready');
  await page.evaluate(() => document.querySelector('bluesky-brandnew').setAttribute('disabled', ''));
  await state(page, 'disabled');
  assert.equal((await frames(page)).length, 0);
  await page.evaluate(() => document.querySelector('bluesky-brandnew').reload());
  await page.waitForTimeout(50);
  assert.equal(requests.length, 1);
});

test('invalid input cannot select a destination or trigger a request', async t => {
  const { page, requests } = await setup(t);
  const cases = [
    { profile: 'javascript:alert(1)' }, { profile: 'https://evil.test/profile/example.test' },
    { profile: 'https://bsky.app@evil.test/profile/example.test' },
    { profile: 'https://bsky.app/profile/a%2Fb' }, { profile: 'example.test/?x=1' },
    { count: '0' }, { count: '21' }, { count: '1e1' }, { count: '2.5' },
    { theme: 'invalid' }, { loading: 'invalid' },
  ];
  for (const attrs of cases) {
    await page.evaluate(() => document.querySelector('main').replaceChildren());
    await add(page, attrs);
    await state(page, 'error');
  }
  assert.equal(requests.length, 0);
});

test('normalizes profile URLs and properties and supports German messages', async t => {
  const { page, requests } = await setup(t, () => ({ feed: [] }));
  await add(page, { profile: 'https://bsky.app/profile/EXAMPLE.TEST/', lang: 'de', theme: 'dark', count: '2' });
  await state(page, 'empty');
  assert.equal(requests[0].searchParams.get('actor'), actor);
  assert.match(await page.locator('bluesky-brandnew [role=status]').textContent(), /Keine aktuellen/);
  await page.evaluate(did => {
    const component = document.querySelector('bluesky-brandnew');
    component.profile = did;
    component.count = 3;
  }, did);
  await state(page, 'empty');
  await page.waitForFunction(() => window.events.filter(e => e.type === 'bluesky-load').length === 2);
  assert.equal(requests[1].searchParams.get('actor'), did);
  assert.equal(requests.length, 2);
});

test('skips hostile post data and does not inject API HTML', async t => {
  const { page } = await setup(t, () => ({ feed: [
    null, {}, post('wrong', { post: { author: { did, handle: 'other.test' } } }),
    post('bad-handle', { post: { author: { did, handle: 42 } } }),
    post('bad-record', { post: { record: 'not an object' } }),
    post('wrong-record', { record: { $type: 'app.bsky.feed.repost' } }),
    post('bad', { post: { uri: 'https://evil.test/<script>' } }), post('..'),
    post('bad-author', { post: { author: { did: 'did:plc:other', handle: actor } } }),
    post('valid', { record: { text: '<img src=x onerror="window.attacked=true">' } }),
  ] }));
  await add(page);
  await state(page, 'ready');
  assert.equal((await frames(page)).length, 1);
  assert.equal(await page.evaluate(() => Boolean(window.attacked)), false);
  assert.equal(await page.locator('bluesky-brandnew img').count(), 0);
});

test('accepts resize only from the matching origin, window and ID, with a bounded numeric height', async t => {
  const { page } = await setup(t);
  await add(page, { count: '2' });
  await state(page, 'ready');
  await page.waitForFunction(() => document.querySelector('bluesky-brandnew').shadowRoot.querySelector('iframe').height === '240');
  const embedded = page.frames().filter(frame => frame.url().startsWith('https://embed.bsky.app/'));
  assert.equal(embedded.length, 2);
  const id = new URL(embedded[0].url()).searchParams.get('id');
  await embedded[1].evaluate(id => window.sendHeight(999, id), id);
  for (const height of [-1, 0, '999', 10001, Infinity, NaN]) {
    await embedded[0].evaluate(height => window.sendHeight(height), height);
  }
  await page.evaluate(id => {
    const frame = document.querySelector('bluesky-brandnew').shadowRoot.querySelector('iframe');
    for (const data of [null, {}, 'bad']) window.dispatchEvent(new MessageEvent('message', { origin: 'https://embed.bsky.app', data }));
    window.dispatchEvent(new MessageEvent('message', { origin: 'https://evil.test', source: frame.contentWindow, data: { id, height: 999 } }));
    window.dispatchEvent(new MessageEvent('message', { origin: 'https://embed.bsky.app', source: window, data: { id, height: 999 } }));
  }, id);
  await page.waitForTimeout(50);
  assert.equal((await frames(page))[0].height, '240');
  await embedded[0].evaluate(() => window.sendHeight(555.5));
  await page.waitForFunction(() => document.querySelector('bluesky-brandnew').shadowRoot.querySelector('iframe').height === '556');
});

test('rate limiting shows a retry button that works with the keyboard', async t => {
  const { page } = await setup(t, async (url, route, attempt) => {
    if (attempt === 1) { await route.fulfill({ status: 429, json: { error: 'RateLimitExceeded' } }); return null; }
    return { feed: [post('recovered')] };
  });
  await add(page);
  await state(page, 'error');
  assert.equal(await page.evaluate(() => window.events.at(-1).code), 'rateLimit');
  await page.getByRole('button', { name: 'Try again' }).focus();
  await page.keyboard.press('Enter');
  await state(page, 'ready');
  assert.equal((await frames(page)).length, 1);
  assert.equal(await page.evaluate(() => document.querySelector('bluesky-brandnew').shadowRoot.activeElement?.tagName), 'OL');
});

test('times out a stalled request without an automatic retry storm', async t => {
  const { page, requests } = await setup(t, () => null);
  await page.clock.install();
  await add(page);
  await state(page, 'loading');
  await page.clock.fastForward(16000);
  await state(page, 'error');
  assert.equal(await page.evaluate(() => window.events.at(-1).code), 'timeout');
  assert.equal(requests.length, 1);
});

test('aborts stale work on profile changes and disconnect; reconnect works', async t => {
  let firstRoute;
  const { page, requests } = await setup(t, (url, route) => {
    if (url.searchParams.get('actor') === 'old.test') { firstRoute = route; return null; }
    return { feed: [post('current')] };
  });
  await add(page, { profile: 'old.test' });
  await state(page, 'loading');
  await page.waitForTimeout(50);
  await page.evaluate(() => document.querySelector('bluesky-brandnew').profile = 'example.test');
  await state(page, 'ready');
  await firstRoute.fulfill({ json: { feed: [post('stale', { post: { author: { did, handle: 'old.test' } } })] } }).catch(() => {});
  assert.match((await frames(page))[0].src, /current/);
  await page.evaluate(() => { window.saved = document.querySelector('bluesky-brandnew'); window.saved.remove(); });
  assert.equal(await page.evaluate(() => window.saved.shadowRoot.querySelectorAll('iframe').length), 0);
  await page.evaluate(() => document.querySelector('main').append(window.saved));
  await state(page, 'ready');
  assert.equal(requests.length, 3);
});

test('bounds pagination and reports partial selection instead of looping forever', async t => {
  const { page, requests } = await setup(t, (url, route, attempt) => ({
    feed: [post('same')], cursor: `page-${attempt}`,
  }));
  await add(page, { count: '5' });
  await state(page, 'ready');
  assert.equal(requests.length, 5);
  assert.equal((await frames(page)).length, 1);
  assert.deepEqual(await page.evaluate(() => window.events.at(-1)), { type: 'bluesky-load', count: 1, limited: true });
  assert.match(await page.locator('bluesky-brandnew [role=status]').textContent(), /search limit/);
});

test('stops on repeated cursors', async t => {
  const { page, requests } = await setup(t, () => ({ feed: [], cursor: 'same' }));
  await add(page);
  await state(page, 'empty');
  assert.equal(requests.length, 2);
  assert.equal(await page.evaluate(() => window.events.at(-1).limited), true);
});

test('keeps fallback links when an iframe never sends a size message', async t => {
  const { page, context } = await setup(t);
  await page.unroute(embedPattern);
  await context.route(embedPattern, route => route.abort());
  await add(page, { count: '1' });
  await state(page, 'ready');
  assert.equal(await page.getByRole('link', { name: 'Open post 1 on Bluesky' }).count(), 1);
  assert.equal((await frames(page))[0].height, '360');
});

test('supports early properties, multiple instances and the observer fallback', async t => {
  const { page } = await setup(t);
  await page.goto(`${origin}/unregistered`);
  await page.evaluate(() => {
    delete window.IntersectionObserver;
    const first = document.createElement('bluesky-brandnew');
    first.profile = 'example.test';
    first.count = 1;
    document.querySelector('main').append(first);
  });
  await page.evaluate(() => import('/bluesky-brandnew.js'));
  await state(page, 'ready');
  await add(page, { count: '2', theme: 'dark' });
  await state(page, 'ready', 1);
  assert.equal((await frames(page)).length, 3);
  assert.match((await frames(page))[2].src, /colorMode=dark/);
});

test('an unavailable stylesheet still leaves usable post links and iframe dimensions', async t => {
  const { page } = await setup(t);
  await page.route('**/bluesky-brandnew.css', route => route.abort());
  await add(page, { count: '1' });
  await state(page, 'ready');
  const selected = await frames(page);
  assert.equal(selected.length, 1);
  assert.ok(Number(selected[0].height) > 0);
});

test('the wrapper fits a narrow container without horizontal overflow', async t => {
  const { page } = await setup(t);
  await page.setViewportSize({ width: 320, height: 600 });
  await add(page, { count: '1' });
  await state(page, 'ready');
  await page.waitForTimeout(50);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
});

test('keeps tall responsive embeds fitted when the viewport changes', async t => {
  const { page } = await setup(t);
  await page.unroute(embedPattern);
  await page.route(embedPattern, route => route.fulfill({ contentType: 'text/html', body: `
    <!doctype html><style>body{margin:0}.media{aspect-ratio:1/2;width:100%}</style>
    <div id="card"><p>A tall responsive post</p><div class="media"></div></div>
    <script>
      const card = document.querySelector('#card');
      new ResizeObserver(() => parent.postMessage({
        id: new URLSearchParams(location.search).get('id'),
        height: document.body.scrollHeight
      }, '*')).observe(card);
    </script>` }));
  await add(page, { count: '1' });
  await state(page, 'ready');
  for (const width of [800, 360]) {
    await page.setViewportSize({ width, height: 600 });
    await page.waitForTimeout(100);
    const frame = page.frames().find(frame => frame.url().startsWith('https://embed.bsky.app/'));
    const dimensions = await frame.evaluate(() => ({
      viewport: window.innerHeight,
      content: document.body.scrollHeight,
      overflow: document.documentElement.scrollWidth > window.innerWidth,
    }));
    assert.equal(dimensions.viewport, dimensions.content);
    assert.equal(dimensions.overflow, false);
  }
});

test('loads CSS from a separate directory relative to the document and restores the module default', async t => {
  const { page } = await setup(t);
  await page.goto(`${origin}/nested/page/`);
  const stylesheets = [];
  page.on('request', request => {
    if (request.resourceType() === 'stylesheet') stylesheets.push(new URL(request.url()).pathname);
  });
  await add(page, { stylesheet: '../../assets/css/bluesky-brandnew.css', count: '1' });
  await page.evaluate(() => import('/assets/js/bluesky-brandnew.js'));
  await state(page, 'ready');
  await page.waitForFunction(() => document.querySelector('bluesky-brandnew').shadowRoot.querySelector('link').sheet);
  assert.deepEqual(stylesheets, ['/assets/css/bluesky-brandnew.css']);
  assert.equal(await page.locator('bluesky-brandnew').evaluate(el => getComputedStyle(el).maxInlineSize), '600px');
  await page.evaluate(() => document.querySelector('bluesky-brandnew').removeAttribute('stylesheet'));
  await page.waitForFunction(() => window.events.filter(e => e.type === 'bluesky-load').length === 2);
  await page.waitForFunction(() => document.querySelector('bluesky-brandnew').shadowRoot.querySelector('link').sheet);
  assert.equal(stylesheets.at(-1), '/assets/js/bluesky-brandnew.css');
  assert.deepEqual(await page.evaluate(() => window.violations), []);
});

test('rejects unsafe stylesheet URLs before making stylesheet or Bluesky requests', async t => {
  const { page, requests } = await setup(t);
  const stylesheets = [];
  page.on('request', request => {
    if (request.resourceType() === 'stylesheet') stylesheets.push(request.url());
  });
  for (const stylesheet of ['javascript:alert(1)', 'data:text/css,body{}', 'file:///tmp/style.css', 'blob:https://example.test/id', 'https://user:password@example.test/style.css']) {
    await page.evaluate(() => document.querySelector('main').replaceChildren());
    await add(page, { stylesheet });
    await state(page, 'error');
    assert.equal(await page.evaluate(() => window.events.at(-1).code), 'configuration');
  }
  assert.equal(requests.length, 0);
  assert.deepEqual(stylesheets, []);
});

test('website CSS changes width, spacing and parts without replacing embeds', async t => {
  const { page, requests } = await setup(t);
  await add(page, { count: '2' });
  await state(page, 'ready');
  await page.evaluate(() => { window.savedFrame = document.querySelector('bluesky-brandnew').shadowRoot.querySelector('iframe'); });
  await page.route('**/site.css', route => route.fulfill({ contentType: 'text/css', body: `
    bluesky-brandnew { inline-size:100%; max-inline-size:420px; margin-inline:auto; --bluesky-gap:24px; }
    bluesky-brandnew::part(post) { padding:8px; background:#f3f4f6; }
    bluesky-brandnew::part(status) { font-size:14px; }
  ` }));
  await page.addStyleTag({ url: `${origin}/site.css` });
  const appearance = await page.locator('bluesky-brandnew').evaluate(el => ({
    width: el.getBoundingClientRect().width,
    gap: getComputedStyle(el.shadowRoot.querySelector('ol')).gap,
    padding: getComputedStyle(el.shadowRoot.querySelector('li')).padding,
    statusSize: getComputedStyle(el.shadowRoot.querySelector('[role=status]')).fontSize,
    sameFrame: window.savedFrame === el.shadowRoot.querySelector('iframe'),
  }));
  assert.deepEqual(appearance, { width: 420, gap: '24px', padding: '8px', statusSize: '14px', sameFrame: true });
  assert.equal(requests.length, 1);
  assert.deepEqual(await page.evaluate(() => window.violations), []);
});

test('the example resizes posts live without reloading the feed', async t => {
  const { page, requests } = await setup(t, () => ({
    feed: Array.from({ length: 5 }, (_, i) => post(`p${i}`, {
      post: { author: { did, handle: 'bsky.app' } },
    })),
  }));
  await page.goto(`${origin}/example/index.html`);
  await page.locator('bluesky-brandnew').scrollIntoViewIfNeeded();
  await state(page, 'ready');
  await page.locator('#width').evaluate(input => {
    input.value = '420';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await page.locator('#gap').evaluate(input => {
    input.value = '24';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  assert.equal(await page.locator('#width-value').textContent(), '420');
  assert.equal(await page.locator('#gap-value').textContent(), '24');
  assert.equal(await page.locator('bluesky-brandnew').evaluate(el => el.getBoundingClientRect().width), 420);
  assert.equal(await page.locator('bluesky-brandnew ol').evaluate(el => getComputedStyle(el).gap), '24px');
  assert.equal(requests.length, 1);
  assert.deepEqual(await page.evaluate(() => window.violations), []);
});
