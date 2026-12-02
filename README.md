# bluesky-brandnew

A small, dependency-free web component that embeds a profile's latest **original Bluesky posts**. No separate profile header, SDK, framework, account credentials, or build step.

Post rendering, images, videos, quotes, and content visibility are handled by **Bluesky's official embeds**. The component selects posts and manages loading and iframe sizes. The author information inside each official post remains visible.

## Quick start

By default, copy **both** `bluesky-brandnew.js` and `bluesky-brandnew.css` into the same directory on your website. Include the module once:

```html
<script type="module" src="/assets/bluesky-brandnew.js"></script>

<bluesky-brandnew profile="bsky.app" count="5"></bluesky-brandnew>
```

The module loads its neighboring stylesheet automatically. Serve the files over HTTP or HTTPS with JavaScript and CSS MIME types. Apache, IIS, and ordinary static hosting work; Node.js is **not** needed on your web server. Opening the example with `file://` is not supported.

Optional fallback content remains available without JavaScript and during errors:

```html
<bluesky-brandnew profile="bsky.app" count="5" lang="en">
  <a href="https://bsky.app/profile/bsky.app">View posts on Bluesky</a>
</bluesky-brandnew>
```

See [example/index.html](example/index.html) for a working integration with profile, count, and theme controls, plus live width and spacing controls. Serve the repository and open `/example/` to try it.

### Separate JavaScript and CSS directories

Use the optional `stylesheet` attribute to locate the component stylesheet without editing the JavaScript:

```html
<script type="module" src="/assets/js/bluesky-brandnew.js"></script>

<bluesky-brandnew
  profile="bsky.app"
  count="5"
  stylesheet="/assets/css/bluesky-brandnew.css">
</bluesky-brandnew>
```

| Setting | How the CSS location is resolved |
| --- | --- |
| No `stylesheet` attribute, or an empty value | `bluesky-brandnew.css` beside the JavaScript module, regardless of the HTML page's location. |
| `stylesheet="/assets/css/bluesky-brandnew.css"` | From the root of the document's base URL. |
| `stylesheet="../css/bluesky-brandnew.css"` | Relative to the HTML document's base URL, including any `<base href>`, just like a normal stylesheet link. |
| `stylesheet="https://static.example.com/bluesky-brandnew.css"` | That exact HTTP(S) URL; the page's CSP must permit its origin. |

The explicit file **replaces** the default component stylesheet. Move or copy the supplied CSS there so the essential layout and hidden-state rules remain available. Use a trusted CSS file; styles are loaded into the component's shadow root. For ordinary visual customization, keep the supplied component stylesheet and use your site's CSS with the selectors documented below.

Only HTTP(S) stylesheet URLs without embedded credentials are accepted. Invalid URLs produce a configuration error before any Bluesky requests. Removing the attribute restores the default location. Like other configuration attributes, changing it restarts the component; use ordinary CSS changes for live styling without reloading posts.

## Configuration

| Attribute | Default | Meaning |
| --- | --- | --- |
| `profile` | Required | Handle, `@handle`, DID, or an `https://bsky.app/profile/…` URL. |
| `count` | `5` | Number of posts to select, from `1` to `20`. |
| `theme` | `auto` | `auto`, `light`, or `dark`. Auto follows the visitor's system preference. |
| `stylesheet` | Beside the JS module | Optional location of the component CSS; explicit relative paths resolve against the document's base URL. |
| `loading` | `lazy` | `lazy` waits until the component is near the viewport. Each post iframe is then created near the viewport. `eager` starts everything immediately. |
| `disabled` | Absent | Presence prevents all Bluesky requests and removes existing embeds. Remove it to enable loading. |
| `lang` | Inherited | Component messages support `de` and `en`; other languages fall back to English. Does not translate the official embeds. |

Invalid configuration produces a readable error and no Bluesky requests. `disabled="false"` is still disabled because HTML boolean attributes use presence, not their text value. Attributes can be changed after connection. Multiple components can coexist independently.

### Which posts are selected?

- The latest original posts in the public author feed's order.
- **Replies and reposts are excluded.** Quote posts are included.
- Pinned placement is excluded, so an older pin does not displace a newer post. That post can still appear in its normal feed position.
- Duplicate and malformed entries are skipped; returned authors must match the requested profile.
- The component selects up to `count` posts. A profile with fewer eligible posts displays fewer.

The public API may include reposts even with `posts_no_replies`, so the component filters the response and follows its cursor when necessary. To keep work bounded, it checks at most five pages, each with `max(20, count × 2)` feed entries. If that limit or a repeated cursor prevents filling the list, a message explains that older posts were not checked. There is no infinite scrolling, polling, or automatic retry loop.

Posts may be deleted or restricted between selection and iframe rendering. Bluesky displays its own unavailable-content message inside the affected embed. The component does not bypass that behavior or render raw post text as a fallback.

Video playback follows the official embed's browser support. Currently it uses an inline player when the browser reports native HLS support; otherwise it shows a preview that opens the post on Bluesky. This component does not add a separate HLS player.

### JavaScript integration

```js
await customElements.whenDefined('bluesky-brandnew');

const feed = document.querySelector('bluesky-brandnew');
feed.profile = 'bsky.app';
feed.count = 5;
feed.setAttribute('theme', 'dark');

// Fetch the latest posts again, respecting loading and disabled.
feed.reload();
```

The `profile` and `count` properties reflect their attributes. Multiple synchronous changes are combined into one update. Changes restart selection and remove previous frames; changing configuration can therefore interrupt a playing video. Disconnecting an element aborts its request, disconnects observers, removes listeners, and releases frames. Reconnecting starts fresh.

The element registers itself as `bluesky-brandnew` and exports the `BlueskyBrandnew` class. Include only one version of the module. Reusing the same module URL is safe; registering a different copy under the same name throws an explicit error.

### Events

Both events bubble and cross shadow boundaries:

| Event | `event.detail` | When |
| --- | --- | --- |
| `bluesky-load` | `{ count, limited }` | Post selection finished. `count` is the actual number selected. This does **not** mean every remote iframe or video has loaded. |
| `bluesky-error` | `{ code }` | Configuration or feed loading failed. Codes: `configuration`, `network`, `timeout`, `rateLimit`. |

`reload()` schedules work and returns no promise; use these events if you need to observe completion. The host exposes `data-state`: `idle`, `disabled`, `loading`, `ready`, `empty`, or `error`.

## Performance

The default is designed for around five posts:

- No SDK, UI framework, bundler output, or runtime npm dependencies.
- No profile-info API request and no external script running in the host page.
- The feed request waits until the component is within 200 pixels of the viewport.
- A post iframe is created only when its placeholder reaches that same margin. Previously loaded frames stay mounted to avoid interrupting interactions and replaying media.
- One stylesheet, cached normally by the browser, is shared by all instances through its URL.
- A 360-pixel placeholder reduces movement while a post loads. The final height comes from the official embed, so some layout shift can still occur.
- Feed selection has a 15-second total timeout and bounded pagination.

The official iframes still load their own documents, scripts, media, and post data. This is a tradeoff for less rendering code and maintenance, not a guarantee of minimal network traffic. Separate instances make separate feed requests. Browsers without `IntersectionObserver` fall back to immediate loading.

## Styling and accessibility

An open shadow root isolates the component's surrounding layout from site-wide CSS. Add the following rules to your **normal website stylesheet**. No JavaScript changes are needed.

### Post size and spacing

The default maximum width is 600 pixels. For narrower posts, use a responsive width limit and the existing spacing variable:

```css
bluesky-brandnew {
  inline-size: 100%;
  max-inline-size: 420px;
  margin-inline: auto;
  --bluesky-gap: 1.5rem;
}
```

This makes the posts at most 420 pixels wide, centers the component, and leaves 1.5rem between posts. On smaller screens the component follows the available container width. Omit `margin-inline: auto` for the normal alignment of your page.

**Height follows the post content automatically.** Narrowing a post may make it taller because text wraps. A fixed iframe height can clip content; `transform: scale(...)` also leaves the original layout space and is not a suitable sizing control. The official embed is designed for roughly 300–600 pixels of usable width. Additional padding around a post reduces the width available to its iframe.

| Setting | Default | Scope |
| --- | --- | --- |
| `max-inline-size` on `bluesky-brandnew` | `600px` | Maximum width of the whole component and its posts. |
| `--bluesky-gap` | `1rem` | Space between the posts. |
| `margin-inline` on `bluesky-brandnew` | Normal page layout | Outer spacing and alignment. |
| `theme` attribute | `auto` | The official embed's color modes: `auto`, `light`, or `dark`. |

### Exposed parts

| Selector | What it styles |
| --- | --- |
| `bluesky-brandnew` | The whole component's width, outer spacing, and inherited wrapper typography. |
| `bluesky-brandnew::part(list)` | The post list and its layout. |
| `bluesky-brandnew::part(post)` | Each post's outer container. |
| `bluesky-brandnew::part(embed)` | The iframe element from outside, for example an outer shadow. |
| `bluesky-brandnew::part(status)` | Loading, empty, and error messages. |
| `bluesky-brandnew::part(retry)` | The retry button. |
| `bluesky-brandnew::part(post-link)` | The fallback link to a post. |

```css
bluesky-brandnew::part(post) {
  padding: 0.5rem;
  background: #f3f4f6;
  border-radius: 1rem;
}

bluesky-brandnew::part(status) {
  font-size: 0.95rem;
}

bluesky-brandnew::part(retry) {
  background: #0059b5;
  color: white;
}
```

A default slot accepts fallback content. **The text size, font, internal spacing, image layout, author display, and arbitrary colors inside a post cannot be changed through these selectors.** They belong to the separate Bluesky document. `::part(embed)` styles the iframe element, not its contents. These boundaries also apply when you supply a custom component stylesheet.

Use the supported theme attribute for light or dark posts:

```html
<bluesky-brandnew profile="bsky.app" count="5" theme="dark"></bluesky-brandnew>
```

For `theme="auto"`, Bluesky follows the system color preference. The surrounding wrappers still use your page's CSS. Width, spacing, and part-style changes apply to existing frames without another feed request.

### Accessibility

The wrapper provides a named list, titled iframes, live loading/error messages, visible keyboard focus, and a native retry button. Direct post links remain available until a valid size message arrives. A focused fallback link is retained. The wrapper adds no animation. Accessibility inside the remote posts depends on Bluesky; automated wrapper tests are not a screen-reader audit of those embeds.

## Security and external connections

- API requests always go to `https://public.api.bsky.app`. User input only supplies an encoded query parameter and never selects a fetch destination.
- Iframes always use `https://embed.bsky.app`, with validated AT post URIs.
- No remote HTML is inserted, and no credentials, tokens, cookies, or local storage are used by the component's feed request.
- Size messages must match the exact iframe origin, window, and ID. Heights must be finite numbers between 0 and 10,000 pixels, excluding 0.
- Frames are sandboxed with scripts, their own origin, and external popup links enabled. They cannot navigate the top-level page. Fullscreen and picture-in-picture are permitted for media.
- Feed requests and iframe navigation use `no-referrer`. The host page URL is not added as a `ref_url` parameter.

**This is a direct third-party integration, not a privacy proxy.** Visitors' browsers contact Bluesky, and the remote embeds may contact media services. The sandbox does not prevent those network connections. If your website requires activation first, render the component with `disabled` and remove that attribute only after your existing activation flow permits loading:

```html
<bluesky-brandnew id="posts" profile="bsky.app" count="5" disabled>
  <a href="https://bsky.app/profile/bsky.app">View posts on Bluesky</a>
</bluesky-brandnew>
```

```js
// Run from the site's existing activation handler.
document.querySelector('#posts').removeAttribute('disabled');
```

Removing `disabled` does not persist consent. Setting it again removes embeds and cancels pending work; it cannot undo earlier network requests.

For a Content Security Policy, the host page needs these sources alongside its existing requirements:

```text
script-src 'self';
style-src 'self';
connect-src https://public.api.bsky.app;
frame-src https://embed.bsky.app;
```

No `unsafe-inline` or `unsafe-eval` is required. The remote iframe has its own document policy; its internal media hosts do not need to be added to the parent page's `img-src` or `media-src`. If you host the two component files elsewhere, allow that origin for scripts and styles as appropriate.

## Development and tests

Only contributors running tests need Node.js and npm. Deploying the component requires just the two runtime files.

The component targets current Chrome, Edge, Firefox, and Safari. The automated test suite runs in Chromium; it is not a claim that every browser or assistive technology has been manually verified. Tests require Node.js 20 or newer.

```sh
npm ci
npx playwright install chromium
npm test
```

The tests use Node's test runner and a real Chromium browser through Playwright. API and embed responses are controlled fixtures, so tests do not depend on live Bluesky availability. They cover selection, pagination, lazy loading, hostile input and messages, lifecycle races, errors, retry, stylesheet paths, external styling, and a strict host CSP.

You can use an existing compatible Chromium binary by setting `BROWSER_EXECUTABLE_PATH`. Browser automation covers platform behavior; manual checks with your target browsers and assistive technology remain part of integrating the component into your site.

## Upstream references

- [Official embed documentation](https://bsky.network/docs/oembed/)
- [Official iframe loader](https://embed.bsky.app/static/embed.js)
- [Official embed height messages](https://github.com/bluesky-social/social-app/blob/main/bskyembed/src/components/container.tsx)
- [Author-feed pagination](https://github.com/bluesky-social/bsky-docs/blob/main/docs/tutorials/viewing-feeds.mdx)

This component uses the same official iframe endpoint and size-message protocol as Bluesky's loader, but creates frames itself for controlled loading and message validation. A change to that upstream protocol can require a component update. Keep direct post links as a fallback and check the example after updating.
