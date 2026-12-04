---
'@soundor/vst3-host': patch
---

Preparing the host sends a request to the npm registry (the version's metadata, its tarball) again, up to three times in all, when it fails on the network, each time on a new connection: Node's `fetch` reuses kept-alive connections, and a server that closed one while it was idle fails the next request on it at once. Any response (an HTTP error included), an integrity failure and the timeout are still final, and a failure is still never taken for "not published".
