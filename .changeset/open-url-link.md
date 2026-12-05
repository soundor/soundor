---
'@soundor/environment': minor
'@soundor/react': minor
'@soundor/test-runtime': minor
'@soundor/testing-library': minor
'@soundor/vitest': minor
---

Add `openURL(url)` to `soundor:host`, which opens an `http:`, `https:` or `mailto:` URL outside the plugin in response to user input, and the `Link` primitive to `@soundor/react`: `<Link href="https://soundor.dev">soundor.dev</Link>`. In tests nothing opens: `testHost.openedURLs()` lists what was.
