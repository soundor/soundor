---
'@soundor/engine': patch
'@soundor/react': patch
---

A scroll view as long as its content no longer shows a scrollbar at fractional editor scales, where rounding to device pixels leaves it one shorter: scroll indicators and `useScrollbar` now count an overflow of more than one device pixel at the view's scale, instead of half a logical pixel.
