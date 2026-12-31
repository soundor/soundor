---
'@soundor/engine': minor
---

Update ANGLE to M160 (`chromium/8195`), with upstream's fixes to its Metal, Direct3D 11 and Vulkan backends. In WebGL 2, primitive restart is always enabled, as the specification requires. The Vulkan backend now needs `VK_KHR_image_format_list`.
