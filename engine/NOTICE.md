# Native dependency attribution

The engine's Soundor-owned code is MIT licensed; see LICENSE. Native dependency
revisions and archive hashes are pinned in cmake/SoundorDependencies.cmake.
Source mode fetches dependencies into the build/cache directories, outside this
npm package.

| Dependency            | License                                         | Use                                      |
| --------------------- | ----------------------------------------------- | ---------------------------------------- |
| Hermes                | MIT, plus compiled third-party notices          | JavaScript VM and host bytecode compiler |
| QuickJS-NG libunicode | MIT, Unicode-3.0                                | Linux Hermes Unicode tables              |
| Unicode data          | Unicode-3.0                                     | Hermes's and Ada's character tables      |
| Khronos WebGL IDL     | MIT                                             | Generated WebGL bindings                 |
| Babel helpers         | MIT                                             | The runtime's lowered JavaScript modules |
| Ada                   | MIT / Apache-2.0                                | URL parsing                              |
| Yoga                  | MIT                                             | Layout                                   |
| Skia                  | BSD-3-Clause, plus compiled third-party notices | Rasterization                            |
| ANGLE                 | BSD-3-Clause, plus compiled third-party notices | Graphics                                 |

Distributors must include applicable dependency license texts and attribution
notices from the exact fetched revisions, including compiled transitive code.
`licenses/` holds the notices the dependencies' own builds and archives leave
out (README.md there); prebuilt engine archives carry all of them, assembled
in their `licenses/` directory.
The dependency and redistribution sections of README.md describe the current
build graph. Building from source does not waive those redistribution duties.
Doctest and Three.js are test-only dependencies and are not shipped in this
source package. No compiled native libraries are included in this npm
package; they are published separately as prebuilt engine releases
(README.md, "Prebuilt engines").

Linux accessibility uses the system GIO/GDBus library dynamically
(`libgio-2.0.so.0`), with GLib/GObject. GIO and GLib are LGPL-2.1-or-later;
they are not bundled in the engine archive. Distributors bundling those
system libraries must provide their applicable LGPL notices and meet their
distribution requirements. Soundor-owned engine code remains MIT licensed.
