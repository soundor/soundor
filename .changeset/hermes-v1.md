---
'@soundor/engine': minor
---

Run JavaScript on Hermes V1 (`260318099.0.9`, the release React Native ships), still interpreted only. In Soundor's benchmarks the UI's own JavaScript takes about 20% less time in React updates, 30% less in draw-call-heavy Three.js scenes and 70% less in JSON work, and a UI's bytecode is about 16% smaller. The engine's heap starts about 0.4 MB larger. UI bundles are compiled again by the next build.
