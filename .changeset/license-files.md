---
'@soundor/core': patch
'@soundor/vst3-runtime': patch
'soundor': patch
'@soundor/devtools-client': patch
'@soundor/environment': patch
---

Plugin builds now also find notices named `ThirdPartyNotices.txt`, `ThirdPartyNoticeText.txt`, `CopyrightNotice.txt`, `THIRD-PARTY-LICENSE`, `MIT-LICENSE` or `UNLICENSE` in npm packages and crates. The `soundor` and `@soundor/devtools-client` packages carry their own `LICENSE`, and the WebGL declarations carry Khronos' notice.

A font license no longer hides a missing code license in the same package. Builds report missing UI manifests and missing VST3 engine and SDK notices.
