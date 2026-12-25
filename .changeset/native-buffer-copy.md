---
'@soundor/web-runtime': patch
---

In the browser, large `buffer<T>` arguments, results and events cross `soundor:native` much faster: their numbers are no longer converted one at a time.
