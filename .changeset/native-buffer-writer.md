---
'@soundor/web-runtime': patch
---

In the browser, `soundor:native` arguments are written straight into bytes: a large `buffer<T>` is only copied, and one of 128 MiB no longer fails with `Invalid array length`.
