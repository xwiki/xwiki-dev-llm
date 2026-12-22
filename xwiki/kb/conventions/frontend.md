---
title: Front-end conventions (JavaScript, HTML/CSS, accessibility)
stability: durable
summary: JavaScript must be AMD/RequireJS modules prefixed xwiki-, shipped as WebJars or JSX, never
  inline; XWiki custom events (prefixed `xwiki:`) go through jQuery, native ones through the DOM
  API; server-side scripting must not be mixed into minified JavaScript; deprecated JavaScript APIs
  live in compatibility.js; CSS ships as a Skin Extension and takes themed values from style
  variables; XWiki commits to WCAG 2.2 level AA.
sources:
  - https://dev.xwiki.org/xwiki/bin/view/Community/DevelopmentPractices#HFrontendDevelopmentPractices
  - https://dev.xwiki.org/xwiki/bin/view/Community/DevelopmentPractices#HJavaScriptBestPractices
  - https://dev.xwiki.org/xwiki/bin/view/Community/SupportStrategy/BrowserSupportStrategy
  - https://dev.xwiki.org/xwiki/bin/view/Community/CodeStyle/XhtmlCssCodeStyle/
  - https://dev.xwiki.org/xwiki/bin/view/Community/Accessibility/
  - https://www.xwiki.org/xwiki/bin/view/Documentation/DevGuide/FrontendResources/
  - https://www.xwiki.org/xwiki/bin/view/Documentation/DevGuide/FrontendResources/Icons/
  - https://www.xwiki.org/xwiki/bin/view/documentation/xs/dev/flamingo-skin/style-variables/use-css-properties/
  - https://www.xwiki.org/xwiki/bin/view/Documentation/DevGuide/Tutorials/SkinExtensionsTutorial/
  - https://www.xwiki.org/xwiki/bin/view/documentation/xs/dev/front-end/test/mock-dependencies/
  - https://www.npmjs.com/package/vitest-mock-extended
provenance: official
last-confirmed: 2026-12-22
related: [conventions/server-side-rendering.md, conventions/backward-compatibility.md, conventions/naming.md, conventions/translations.md]
applies-to: ["**/src/main/webjar/**/*.js", "**/src/main/webapp/**/*.js", "**/src/main/resources/**/*.js", "**/*.vm", "**/*.less", "**/*.css", "xwiki-platform-core/xwiki-platform-node/src/main/node/**/*.test.ts"]
---

# Front-end conventions

## JavaScript modules

- Write JavaScript as **AMD modules loaded by RequireJS**, with the module name prefixed `xwiki-`
  (e.g. `define('xwiki-diff', ['jquery', 'xwiki-events-bridge'], …)`) so it cannot clash with an
  external module.
- Store/load modules from a **WebJar** installable by the Extension Manager, a **JSX** (JavaScript
  Skin Extension, usually packaged in a XAR), or the skin via `$xwiki.getSkinFile(…)`. External
  JavaScript libraries are integrated **only** through WebJars (a CDN fails behind a firewall). Reuse
  what XWiki ships — jQuery, jQuery UI, Bootstrap 3 (the skin's base), Live Data, pickers, suggest,
  modal, … — never a second copy.
- Inject the entry-point module either with `$xwiki.jsx.use(…)` server-side or by declaring it a
  dependency of another module. Set a JSX to **"On demand only"**, not "On this wiki".
- **No inline `<script>` and no inline handlers** (`onclick`, …): they break event handling and are
  often WCAG-invalid.
- Localize through the dedicated i18n module and its loader (see the `xwiki-translations` skill).
- **Await; never chain promises** (mandatory in new code, encouraged when modifying old code): no
  `.then()`/`.catch()`/`.finally()`, nor jQuery `.done()`/`.fail()`/`$.Deferred()` (jQuery promises
  are awaitable); errors go through `try`/`catch`. Allowed: `new Promise` only to wrap a callback API;
  `Promise.all`/`allSettled`/`race` for independent operations, never awaited one by one; and, each
  with a comment saying why, a fire-and-forget call ending in `.catch()` or a queue chained on the
  previous promise.
- Enable strict mode. Rewrite Prototype.js code to jQuery or plain JavaScript, and when touching
  non-AMD code convert it to AMD instead of mixing both styles in one file.
- Native events (`click`, …) use the DOM API; XWiki custom events (prefixed `xwiki:`, e.g.
  `xwiki:dom:refresh`) are fired and listened to with jQuery (`trigger`/`on`). Keep the prefix:
  `xwiki-events-bridge` forwards only `xwiki:` events, and only between Prototype.js and jQuery:
  `addEventListener` hears neither, and a `document.fire` rewritten to `dispatchEvent` misses
  Prototype listeners and passes jQuery ones no data.
- Use modern syntax (`const`/`let`, arrow functions, `?.`) and the DOM API in every line you add or
  change, even in an old file or a `.vm` template: never copy the `var` / Prototype.js style around
  it. Only the latest Chrome, Firefox, Edge and Safari are supported; check MDN / caniuse for a very
  recent API, as the minifier may not down-level it.
- JavaScript modules should have unit-like automated tests, and pass the jsHint/ESLint limits, which
  mirror the Java ones: **max line length 120**, max 5 parameters, max depth 3, max 20 statements,
  max complexity 10, camelCase.

## Never mix server-side scripting into JavaScript

Especially in a WebJar: the Velocity is evaluated long after the JavaScript was minified, and the
minifier can rewrite the code in a way that breaks the embedded scripts. When it cannot be avoided,
separate the two halves with the documented wrapper:

```js
/*!
## Velocity code here.
#set ($paths = ...)
#[[*/
(function(paths, l10n) {
  "use strict";
  require(...);
}).apply(']]#', $jsontool.serialize([$paths, $l10n]));
```

## JavaScript backward compatibility

Applications built on XWiki use its JavaScript APIs, so a JavaScript object/method is deprecated with
the same care as a Java API: keep the old name working from **`compatibility.js`** (in the `xwiki`
folder of the skin resources), wrapping it so a call logs a deprecation warning naming the
replacement and the version. Before deprecating, check the old API is no longer used anywhere in the
XWiki Standard distribution — **XWiki Standard must keep working with `compatibility.js` absent**.

## Mocks in TypeScript unit tests

The Vitest tests of `xwiki-platform-node` mock their dependencies with typed `vitest-mock-extended`
mocks, never an object literal cast `as unknown as T`. How, and the traps (`fallbackMockImplementation`
on a Vue prop, `mockDeep` and a provider): the
[mock-dependencies page](https://www.xwiki.org/xwiki/bin/view/documentation/xs/dev/front-end/test/mock-dependencies/)
on xwiki.org.

## HTML, CSS, accessibility

- HTML and CSS follow the HTML & CSS code style on the dev wiki: `class` and `id` values, custom CSS
  property and LESS variable names are **kebab-case**. Render an icon with the Icon macro
  or `$services.icon.renderHTML(…)`, carets too (`caret-down`, not Bootstrap's `.caret`) — never
  `image:icon:` or a CSS background image, which ignore the icon theme ([[naming]] has the icon
  set's rules).
- Ship CSS as a **Skin Extension** (`XWiki.StyleSheetExtension`, "On demand only", injected with
  `$xwiki.ssx.use(…)`) — the CSS counterpart of a JSX.
- **Colours and font weights must come from style variables**, never be hard-coded. Prefer the CSS
  properties (`var(--brand-primary)`, since 17.3.0) in plain CSS: LESS is costlier to compile. In
  LESS write `~"var(--x)"`; `var()` does not work in a media query; XWiki Standard declares
  its own in `variablelist.vm`. LESS variables (`@xwiki-border-color`, …) need a **LESS**-typed SSX.
  `$theme` is *not* bound in wiki-page Velocity, a Velocity-parsed (`parse=1`) SSX included, so
  reaching for it there fails silently: the stylesheet compiles and emits only whatever fallbacks
  were written around it.
- XWiki has committed to **WCAG 2.2 at level AA**. All features, new ones especially, must comply;
  the Accessibility Statement on xwiki.org tracks the current state.
- Three traps specific to markup emitted from a **wiki page or sheet** (whose rendering side is
  [[server-side-rendering]]):
  - A control inside `{{html}}` needs a programmatically associated name — a `<label for>` bound to
    the generated field id. A definition-list term (the `; label` / `: $doc.display(…)` idiom) is not
    one, and neither is prompt text put in the input's `value`: that also *submits* as data when the
    field is untouched, so use `placeholder`.
  - `[[image:…]]` takes its alt text from the attachment filename unless given one. Pass
    `||alt="…"`, and `alt=""` for an image that is decorative or a layout placeholder.
  - `col-xs-*` never stacks, so it is not a responsive layout, and a fixed pixel width on media in
    page content breaks SC 1.4.10 Reflow at 320px. Cap media with `max-width: 100%`.
