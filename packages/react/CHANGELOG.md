# @soundor/react

## 0.26.4

No changes in this release.

## 0.26.3

No changes in this release.

## 0.26.2

No changes in this release.

## 0.26.1

No changes in this release.

## 0.26.0

### Minor Changes

- [#535](https://github.com/soundor/soundor/pull/535) [`9317a0b`](https://github.com/soundor/soundor/commit/9317a0bd788352779eb2c5050a1f91aa2d8886a3) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Audition a preset: the user hears it, and the plugin's settings stay as they are.

  ```ts
  presets.audition.start({ source: 'factory', id: 'warm' });
  presets.audition.start(state.compareOther.get()!, { name: 'B' }); // or a `preset` value
  presets.audition.stop();
  ```

  The processor gets the preset's parameters and state in `ctx.params` and `ctx.state`, with no code of its own. The controls, the host, automation, saved projects, History, the selection and `modified` keep the plugin's settings. An audition ends with `stop()`, a load, an edit of a value it replaces, a restored project, or when the editor that started it closes. Offline renders ignore it.

  In React, `useAudition(presets)` returns what plays. The Rust controller has the same in `ctx.presets` (`start_audition()`, `start_audition_value()`, `stop_audition()`, `audition()`), and a hook, `audition_changed`, to load what the processor cannot get from its state, such as a file. DevTools shows an active audition.

## 0.25.0

No changes in this release.

## 0.24.0

### Minor Changes

- [#508](https://github.com/soundor/soundor/pull/508) [`d466545`](https://github.com/soundor/soundor/commit/d466545cd1aa1076e76cbc543841ceebe83a6714) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Add `ellipsizeMode` to `Text` (and to a text node's style): with `'tail'`, a text that does not fit its `numberOfLines` ends with "…", cut between characters at the same place in every runtime. The node's `text` and its accessible name stay whole. `'clip'`, the default, cuts without a sign, as before.

### Patch Changes

- [#509](https://github.com/soundor/soundor/pull/509) [`9ee8d0a`](https://github.com/soundor/soundor/commit/9ee8d0a4fc0970b75c594eadb6e0d69641f9e668) Thanks [@dm-balakin](https://github.com/dm-balakin)! - A scroll view as long as its content no longer shows a scrollbar at fractional editor scales, where rounding to device pixels leaves it one shorter: scroll indicators and `useScrollbar` now count an overflow of more than one device pixel at the view's scale, instead of half a logical pixel.

## 0.23.0

### Minor Changes

- [#483](https://github.com/soundor/soundor/pull/483) [`ccbe0b1`](https://github.com/soundor/soundor/commit/ccbe0b1432846f9a63b76ebcc6f763539c7cf53a) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Add `openURL(url)` to `soundor:host`, which opens an `http:`, `https:` or `mailto:` URL outside the plugin in response to user input, and the `Link` primitive to `@soundor/react`: `<Link href="https://soundor.dev">soundor.dev</Link>`. In tests nothing opens: `testHost.openedURLs()` lists what was.

## 0.22.2

No changes in this release.

## 0.22.1

No changes in this release.

## 0.22.0

### Minor Changes

- [#438](https://github.com/soundor/soundor/pull/438) [`8693e5a`](https://github.com/soundor/soundor/commit/8693e5ab117761a242cc2400aa42929228030aba) Thanks [@dm-balakin](https://github.com/dm-balakin)! - A saved project that no longer fits the plugin's declarations loads as far as it can instead of being rejected whole. Unknown parameters, state fields and struct members are ignored; a missing parameter or field takes its default and a missing struct member its type's zero value; numbers out of range are clamped, parameters off their step grid snapped, fractions for integer types rounded, arrays longer than their `maxLength` truncated; an unknown choice or enum value, or a value of the wrong type, takes the default. Unknown snapshot envelope keys are ignored. Only a document that is not a Soundor snapshot is still rejected. The VST3 adapter and `@soundor/core` (the Web runtime and the test runtime) follow the same rules, checked against one corpus.

  Each restore reports what it replaced and ignored: `state.onRestored` listeners receive the report, `state.lastRestore()` returns the last one, React's `useLastRestore(state)` re-renders with it, and a Rust controller receives it in the new `Controller::restored(ctx, report)` (a default method that does nothing), also when it is created after the restore. Testing Library's `testState.restore(document)` restores a saved document in a test and returns the report; `TestController::restored` runs the hook in Rust tests.

  Breaking: the Rust controller ABI is version 3 (the `soundor_controller_restored` export). Rebuild a plugin's `lib/` with `soundor build`; a runtime refuses a controller built for version 2. `lastRestore` is now a reserved state field name.

- [#450](https://github.com/soundor/soundor/pull/450) [`4a3aa9b`](https://github.com/soundor/soundor/commit/4a3aa9bfe345266b12c1d56248fd89f8cf1d0e72) Thanks [@dm-balakin](https://github.com/dm-balakin)! - `soundor:presets` names presets by ref, `{ source: 'factory' | 'user', id }`, and has one list: `presets.list()` returns every preset with its `ref`, `name` and `metadata`, and `presets.load(ref, options)` loads one. `presets.getSnapshot()` (and `usePresetSelection`) returns `{ selected, name, modified, missing }`. Factory presets take `metadata`, the plugin's own JSON object about them (at most 16 KiB), which Soundor returns and gives no meaning.

  The selection is saved with the instance: saved documents carry `"preset"` (`{ source, id, name }`, or `null` for none) and restore it exactly, so a project whose view settings changed comes back with its preset. A selected preset that is no longer in the list keeps its saved name and is `missing`. A document without a selection (saved earlier) selects the first factory preset its values match, as before. Documents also carry `"kind"` (`project`; a `preset` document, one of the plugin's preset files, is never restored as an instance) and `"plugin"` (its id and release).

  The Rust controller's `ctx.presets` has the same list, loads and selection: `list()`, `load(&PresetRef)`, `load_recorded(&PresetRef, label)` and `selection()`.

  Breaking: `presets.factory.list()`, `presets.factory.load(id)` and the selection's `factoryId` are gone, with no aliases: use `presets.list()`, `presets.load({ source: 'factory', id })` and `selected`. The Rust controller's `ctx.presets.ids()` and `load(id)` became `list()` and `load(&PresetRef::factory(id))`. The controller ABI 4 replaces the presets callback: rebuild `lib/` with `soundor build`. The basic example's `presetName` state became a session note.

## 0.21.1

### Patch Changes

- [#407](https://github.com/soundor/soundor/pull/407) [`fa075ce`](https://github.com/soundor/soundor/commit/fa075ce7b067bc1e4847f94f70d59673b07026d6) Thanks [@dm-balakin](https://github.com/dm-balakin)! - A focusable node can leave the Tab order and stay focusable, for roving focus in composite widgets (lists, radio groups, toolbars): `tabStop={false}` on a `View` or `Pressable`, and `node.tabStop` in `soundor:ui`. A press, `focus()` and assistive technology still focus it, it still receives keys and has `focusVisible`, and its semantics are unchanged; Tab and Shift+Tab skip it in every runtime and in a `FocusScope`, and from it go on to the next Tab stop in tree order. `FocusScope`'s `autoFocus` focuses the first Tab stop.

## 0.21.0

### Minor Changes

- [#399](https://github.com/soundor/soundor/pull/399) [`dd95f57`](https://github.com/soundor/soundor/commit/dd95f571502f6856d9711b6c7168e3839bd33381) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Make `contextmenu` a semantic request that the engine recognizes on every view: a secondary click (Control-click on macOS), Shift+F10 or the Context Menu key on the focused node (the default of its `keydown`), a touch long press (the default of its `longpress`), and the new predefined `showContextMenu` accessibility action (the default of its `accessibilityaction`), presented as AXShowMenu, UI Automation's `ShowContextMenu`, AT-SPI's `popup` and a VoiceOver action. A listener never advertises the action: declare it in `accessibilityActions`. Long presses are now a `longpress` event on any view (`onLongPress` and `onLongPressCapture`), recognized once by the engine for views and `Pressable` alike. `Pressable`'s `onLongPress` now receives that `longpress` event (`pointerType` `''` for the accessibility action) rather than the `pointerdown` or `accessibilityaction` event. An uncanceled context menu key now goes on to the plugin's host. On the web, text in the view is no longer selectable (text inputs still are), as in a plugin's editor, so a touch hold does not start a selection.

## 0.20.0

### Minor Changes

- [#372](https://github.com/soundor/soundor/pull/372) [`9ee70c5`](https://github.com/soundor/soundor/commit/9ee70c51428c98939957f3f2c96e458a32cbc141) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Honor `accessibilityState.disabled` for pointer activation, wheel, keyboard and focus across runtimes. Disabled subtrees still receive hover, but lose focus and cancel active presses. Use `accessibilityState.readOnly` to describe a read-only value without blocking input such as a “Copy value” context menu.

- [#374](https://github.com/soundor/soundor/pull/374) [`453d4fe`](https://github.com/soundor/soundor/commit/453d4fe5661821ff20aebed3d6267980dba71b34) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Add `KeyboardEvent.code`, the physical key (`KeyS`, `Digit1`), in every runtime, so shortcuts such as Option+S on macOS or Shift+1 match whatever the key types. Natively it comes from the scan code, virtual key code or X11 keycode; Soundor Driver's keys and `user.keyboard` have the US key that types them.

  Add `accessibilityKeyShortcuts` (`accessibility.keyShortcuts`), the shortcuts that act on an element as `aria-keyshortcuts` writes them: `aria-keyshortcuts` on the web, UI Automation's `AcceleratorKey`, AT-SPI's `keyshortcuts` attribute, and the help text on macOS and iOS.

  Add `announce(message, { priority })` to `soundor:ui`, for a screen reader to speak what an action did: an ARIA live region on the web, UI Automation notification events, AT-SPI `object:announcement`, and AppKit's and UIKit's announcement notifications. `testView.announcements()` lists them in tests.

### Patch Changes

- [#363](https://github.com/soundor/soundor/pull/363) [`885400d`](https://github.com/soundor/soundor/commit/885400dce7fa7a057428db5ea291dc4a243fc74c) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Point the README's SVG link at the renamed Primitives docs.

## 0.19.0

No changes in this release.

## 0.18.0

### Minor Changes

- [#306](https://github.com/soundor/soundor/pull/306) [`84678d1`](https://github.com/soundor/soundor/commit/84678d157ca75d9cfa125d784c0ad07df3c7a5a6) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Rename `soundor:state-history` to `soundor:history`, its `stateHistory` export to `history`, and its `StateHistory` interface to `History`. Rename the React hook to `useHistory` and the generated JUCE processor member to `history`. Update imports, hook calls, and native member access to the new names.

- [#339](https://github.com/soundor/soundor/pull/339) [`dbb5055`](https://github.com/soundor/soundor/commit/dbb5055d43ebdff4a6fd2c62050561375124c05f) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Add hooks for the external state a plugin UI reads, so a component no longer calls `useSyncExternalStore` on a `soundor:*` module: `useEditorVisibility()`, `useEditorFocus()`, `useEditorSize()` (the editor's own size, beside `useViewSize()`), `useHostState()`, `usePresetSelection(presets)` and `useNativeStream(stream)`. `usePresetSelection()` takes `presets` from `soundor:presets` instead of importing it, so a plugin that shows no presets needs nothing from that module. Each takes the same stable snapshots the modules already supplied, so it re-renders once per change and subscribes while the component is mounted. `useParameter()`, `useStateValue()` and `useNativeStream()` now subscribe once for as long as their source stays the same, where `useParameter()` and `useStateValue()` subscribed again on every render. The docs, examples and `soundor:*` declarations use the hooks.

### Patch Changes

- [#301](https://github.com/soundor/soundor/pull/301) [`523dacc`](https://github.com/soundor/soundor/commit/523dacc94f532d589600232df16e6b4fc7e0ef65) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Clean up lint warnings and update callback references after React commits, keeping installed listeners stable.

## 0.17.1

### Patch Changes

- [#298](https://github.com/soundor/soundor/pull/298) [`582aeec`](https://github.com/soundor/soundor/commit/582aeec3a8191fc664d4a426dd295557918be8ee) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Publish all packages through npm trusted publishing with GitHub Actions OIDC.

## 0.17.0

### Minor Changes

- [#254](https://github.com/soundor/soundor/pull/254) [`0ada0c5`](https://github.com/soundor/soundor/commit/0ada0c58f97b5a60ae76299895e98b0592051624) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Box shadows: `soundor:ui`'s `Style` declares `boxShadow`, a list of `BoxShadow` (`offsetX`, `offsetY`, `blur`, `spread`, `color`, `inset`), as CSS's `box-shadow`. `@soundor/react` nodes take it in `style` and compare it by value, so re-rendering the same shadows in a new array sets no style; the test runtime keeps it.

- [#252](https://github.com/soundor/soundor/pull/252) [`3275981`](https://github.com/soundor/soundor/commit/32759813fd8c6ef0f59fa10f7d2c2dc6e2f291a3) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Double clicks: `soundor:ui` declares the `dblclick` event and `PointerEvent.detail` (which click of a series a `click` is, as the platform counts them), and `@soundor/react` nodes take `onDoubleClick` and `onDoubleClickCapture`. The test runtime counts a press as its `detail` says (1 by default) and fires `dblclick` after a second click; Testing Library adds `user.dblClick()` and `fireEvent.dblClick()`, and `user.pointer` presses take a `detail`. Soundor Driver adds `locator.dblclick()`, `pointer.dblclick()` and a `clickCount` option for `pointer.down()` and `pointer.click()` (`Input.dispatchPointer`'s `clickCount`), and `soundor driver dblclick`.

- [#263](https://github.com/soundor/soundor/pull/263) [`14b7be0`](https://github.com/soundor/soundor/commit/14b7be04bb0262c6359ba08aac2087315f72d71f) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Add typed persistent application state through `soundor:state`, reusing native type declarations and validated defaults, with field subscriptions and React `useStateValue()`.

  JUCE owns state per processor, saves parameters and state together, accepts legacy APVTS projects, and calls the protected `stateRestored()` hook on the message thread after each complete restoration. Off-thread host restorations queue to that thread. Web hydrates before application startup and automatically saves snapshots to application-namespaced IndexedDB. Runtime API 2 gates state configuration for older runtimes.

- [#267](https://github.com/soundor/soundor/pull/267) [`553076d`](https://github.com/soundor/soundor/commit/553076ddfee437804ce959495d967af8bd9081d2) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Add processor-owned StateHistory with opt-in discrete edits, History-enabled parameter/state gestures, synchronous buffered transactions, undo/redo, subscriptions, and useStateHistory(). JavaScript and native C++ share one manager in JUCE; Web and simulated runtimes implement the same contract. History survives editor recreation and clears on project restoration. Runtime API 5 is now required so older runtimes cannot silently ignore History options.

## 0.16.0

### Minor Changes

- [#242](https://github.com/soundor/soundor/pull/242) [`1b4e0a0`](https://github.com/soundor/soundor/commit/1b4e0a056f32ad976429aa4b5be39fc52651c757) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Remove `ScrollView` and `ScrollViewProps`. Use `View` or `Animated.View` with `overflow: 'scroll'`, `overflowX: 'scroll'` or `overflowY: 'scroll'` in its style instead. Apply content styles to the view or an explicit child `View`; `contentContainerStyle` is no longer available. Scroll events, indicators, `useScrollbar` and the node's scrolling methods work with these views.

  The scrolling guide and live example now live on the View documentation page.

- [#238](https://github.com/soundor/soundor/pull/238) [`2daa8a0`](https://github.com/soundor/soundor/commit/2daa8a0a47aa8413d4e2d50fed3660e095080762) Thanks [@dm-balakin](https://github.com/dm-balakin)! - `ResizeObserver` is a global that observes nodes, as on the Web: its callback is told after a frame's `requestAnimationFrame` callbacks and layout of each node whose content, border or device-pixel content box changed size. In the web runtime it takes the browser's place for nodes, and passes DOM elements on to it. The simulated runtime's observes nodes and never calls back, as nothing is laid out there. `useScrollbar` no longer reads sizes every frame: it is told of changes by a `ResizeObserver` and by `scroll` events. New `useCanvasSize` keeps a canvas's drawing buffer exactly the device pixels its box covers.

- [#240](https://github.com/soundor/soundor/pull/240) [`ca0158b`](https://github.com/soundor/soundor/commit/ca0158b66bafff553e878c642f3b33aff25942c9) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Any view scrolls when its style says so, an `Animated.View` too: `overflow: 'scroll'` scrolls, as in CSS, and `overflowX` and `overflowY` scroll one axis (they win over `overflow`). `ScrollView` is now a view with that style, its children in a content container, and it always scrolls; `scrollIndicators` and `onScroll` are props of every `View`. Nodes scroll smoothly with `scrollTo()`/`scrollBy()` and `behavior: 'smooth'`, and `scrollIntoView()` brings a node into view in every view around it that scrolls.

  Breaking:

  - `createScrollView()` and the `'scroll'` node type are gone: create a view with `overflow: 'scroll'`.
  - `overflow: 'scroll'` on a view scrolls it; it used to only clip, as `'hidden'` still does.
  - `scrollTo()` on a node that does not scroll does nothing, as in browsers, instead of throwing.
  - `useScrollbar(ref)` returns `{ vertical, horizontal }`, a bar for each axis, and no longer takes `axis`: `useScrollbar(ref, { axis: 'horizontal' })` is `useScrollbar(ref).horizontal`.

- [#237](https://github.com/soundor/soundor/pull/237) [`f0cfe73`](https://github.com/soundor/soundor/commit/f0cfe73cab2daaf7e374c7269d82364077353a48) Thanks [@dm-balakin](https://github.com/dm-balakin)! - `usePressable` gives a component of your own what `Pressable` does: presses, long presses, and whether it is pressed, hovered or focused. `Pressable` is now made with it.

- [#235](https://github.com/soundor/soundor/pull/235) [`9110364`](https://github.com/soundor/soundor/commit/9110364ad76f83d4e4b9f428c7a52e72f8267837) Thanks [@dm-balakin](https://github.com/dm-balakin)! - `useScrollbar` makes a scrollbar of your own from ordinary nodes, and `ScrollView`'s `scrollIndicators={false}` leaves out the built-in one. Nodes gain `scrollIndicators`, `clientWidth` and `clientHeight`.

### Patch Changes

- [#243](https://github.com/soundor/soundor/pull/243) [`ede9005`](https://github.com/soundor/soundor/commit/ede90051c20216a7543fcf0b8336f3bf8630eec5) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Correct documentation for node components, event props, protocol version 2 and Apple accessibility integration. Runtime behavior and API signatures are unchanged.

## 0.15.0

### Minor Changes

- [#206](https://github.com/soundor/soundor/pull/206) [`2a5caa9`](https://github.com/soundor/soundor/commit/2a5caa9156a2335de3490835886d19734fd64e66) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Focus rings that show only for the keyboard, and outlines to draw them with. `node.focusVisible` (`soundor:ui`) is CSS's `:focus-visible`: focus a pointer press gave is not shown until a key is pressed (not a shortcut nor a modifier on its own), focus moved by Tab, assistive technology or code after a key is, and a text input's always is. Every runtime decides it by the same rules, the web runtime too rather than by the browser's. A `focusvisiblechange` event (React: `onFocusVisibleChange`) fires whenever it changes, `FocusEvent.focusVisible` says what it is, and `pressable()`'s state and React's `PressableState` have `focusVisible`. The new styles `outlineWidth`, `outlineColor` and `outlineOffset` draw a line around a node as CSS's `outline`: outside its border, following its corners, taking no room in layout and not hit, so a ring can appear without moving anything.

- [#194](https://github.com/soundor/soundor/pull/194) [`160322b`](https://github.com/soundor/soundor/commit/160322b55e64b29e545ec4c50fc0849dc525b598) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Add the @soundor/react/svg subpath with Svg, G, Path, Circle, Rect, Ellipse, Line, Polygon and Polyline. React reconciles logical vector children and publishes atomic scenes only for affected roots; only Svg participates in layout. Includes inherited presentation, viewBox mapping, numeric geometry, transforms, root refs/events/accessibility, examples and documentation. Requires the SVG scene protocol in @soundor/engine 0.6.0 or later. The API shares the React package version and does not provide third-party icon-library compatibility.

- [#186](https://github.com/soundor/soundor/pull/186) [`96ef938`](https://github.com/soundor/soundor/commit/96ef938d7c0fc4dc745168a7083566400250a4a8) Thanks [@dm-balakin](https://github.com/dm-balakin)! - `useViewSize()` in `@soundor/react` returns the plugin view's `{ width, height }` in logical pixels and its `scale` (device pixels per logical pixel), and re-renders when they change: the user resized the editor, a web host's embedding iframe changed size, or the view moved to a display of another density. It never re-renders for an unchanged size and does not poll. Underneath, `soundor:ui` has `subscribeViewSize(listener)`, and `viewSize()` is now the same frozen object until the size changes, so the pair works with `useSyncExternalStore`. The JUCE runtime tells subscribers once per change, on the editor's tick before the frame at the new size; the web runtime measures the view with the `ResizeObserver` that already updates hover, follows the page's pixel density and the host's scaling. In tests the view starts at the project's editor size, and `testView.resize()` changes it; the simulated `viewSize()` no longer throws.

## 0.14.0

### Minor Changes

- [#180](https://github.com/soundor/soundor/pull/180) [`938aa55`](https://github.com/soundor/soundor/commit/938aa559775f50ed7e493469e7da952bd43fe6ba) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Assets are plain strings. `soundor:ui` exports `Asset`, a bundled image's or font's id (a `string`), in place of the global, branded `SoundorAsset`. `Image`'s `source` takes an `Asset`. Image and font imports are declared in their own `assets.d.ts` in `.soundor/generated`, apart from the Web globals.

## 0.13.0

### Patch Changes

- [#172](https://github.com/soundor/soundor/pull/172) [`57cfc9f`](https://github.com/soundor/soundor/commit/57cfc9f06bc074ae820def8797a4f44963711f79) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Update dependencies: `@fastify/static` 10, React 19.3.1, Vite 8.3.5, Vitest 5.0.5 and rolldown 1.2.15.

## 0.12.0

### Minor Changes

- [#160](https://github.com/soundor/soundor/pull/160) [`4974b0d`](https://github.com/soundor/soundor/commit/4974b0dfbd49c801d61488341d6fa05d4c8b3239) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Soundor Driver: `@soundor/driver` connects to a running plugin's DevTools session as a control client and inspects its native UI (targets, the node tree, node details, and lazy locators by debug ID, role or text); `soundor driver targets|tree|inspect` does the same from the command line, with `--json` output and stable exit codes. Components take a `debugId` prop (`node.debugId` in `soundor:ui`), which DevTools shows and the Driver finds nodes by.

## 0.11.0

### Patch Changes

- [#154](https://github.com/soundor/soundor/pull/154) [`35b671b`](https://github.com/soundor/soundor/commit/35b671bfab1197431ead7d0b2c6e3f967462a86a) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Every component prop and `Style` property has a doc comment, which editors show on hover and soundor.dev's component pages list in their props tables.

## 0.10.1

### Patch Changes

- [#145](https://github.com/soundor/soundor/pull/145) [`1d7eb63`](https://github.com/soundor/soundor/commit/1d7eb63cc2c4288f05e34bdfe7cfc5af82ad4ccf) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Centralize guides and package references in `docs/`, with a documentation index,
  page navigation, and package README links that also work on npm. Add a project
  README and guides covering the idea, architecture, getting started, project
  lifecycle, parameters, and contributing.

## 0.10.0

No changes in this release.

## 0.9.0

### Patch Changes

- [#137](https://github.com/soundor/soundor/pull/137) [`ee85daa`](https://github.com/soundor/soundor/commit/ee85daa245fe5f71f2faa90eafb9b86db2f6026a) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Name the source repository and directory in every package, so npm links each package to its source and resolves its README's relative links.

## 0.8.0

### Patch Changes

- [#119](https://github.com/soundor/soundor/pull/119) [`5caf476`](https://github.com/soundor/soundor/commit/5caf476f4956e5e87f98fdad8ccdc97e187668a0) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Adopt Soundor Testing Library for the React renderer's tests, remove the temporary fake UI adapter, and document the public testing workflow. Add behavioral tests and explicit checks for the basic and primitives applications.

- [#113](https://github.com/soundor/soundor/pull/113) [`9d8474e`](https://github.com/soundor/soundor/commit/9d8474ebfd40028eca8193a2bacaa248d17e3e5e) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Extract an isolated, framework independent testing runtime with semantic trees,
  input, services and deterministic animation time. Share the analytic spring solver
  with the Web runtime and preserve React tests through a temporary adapter.

  Make modal focus eligibility and pointer ownership deterministic, bound animation
  ownership without losing fills or replay, and fix native and simulated target
  capture propagation so stopPropagation preserves same-target bubble listeners.

- [#115](https://github.com/soundor/soundor/pull/115) [`51d1f5d`](https://github.com/soundor/soundor/commit/51d1f5d012dab9e8cbc60c38fa74c2bde9e4d024) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Add the Soundor Vitest plugin and simulated environment with virtual modules,
  per-test runtime isolation, deterministic service configuration, and published
  package consumer validation. Make React focus scopes read the active roots.

## 0.7.0

### Minor Changes

- [#112](https://github.com/soundor/soundor/pull/112) [`2b03fd1`](https://github.com/soundor/soundor/commit/2b03fd19c2b52858b5f0b5573c5f483b64e17741) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Add native springs with velocity-continuous retargeting, sequences, parallel and staggered programs, delays, repetition, directional keyframes, seeking and paint animations. Extend the existing React animation API and browser-owned Web Animation implementation without per-frame JavaScript callbacks.

- [#111](https://github.com/soundor/soundor/pull/111) [`3fddefe`](https://github.com/soundor/soundor/commit/3fddefe972111f2948a684dca7d7bfc65a699a34) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Add native timing animations for opacity and ordered transforms, playback controls,
  completion promises, declarative Animated.View transitions and browser Web Animations.

### Patch Changes

- [#105](https://github.com/soundor/soundor/pull/105) [`a436b85`](https://github.com/soundor/soundor/commit/a436b858e0bd5680dc6b0b820769c6aa44dffb51) Thanks [@dm-balakin](https://github.com/dm-balakin)! - UI updates cost what changed. Assigning a style it already has does not reach native code. A change that only looks different (a color, opacity) is drawn again but not laid out, text is measured again only when its font changes, and reading a style natively looks up only the properties it has. A view drawing a single shape with opacity needs no offscreen layer, and others a layer only the size of their box: 500 animated cells went from 22 ms to under 1 ms of rendering. The React renderer compares styles with what it set, not through `node.style`, and re-binds listeners or recomputes accessibility only when those props change.

## 0.6.0

### Minor Changes

- [#87](https://github.com/soundor/soundor/pull/87) [`77a3db1`](https://github.com/soundor/soundor/commit/77a3db1c1079402db7f9b889ae797032e0284c6d) Thanks [@dm-balakin](https://github.com/dm-balakin)! - `Modal` with `onRequestClose` offers assistive technology's `escape` (VoiceOver's scrub), which asks the topmost modal to close as Escape does. Activating a `TextInput` through assistive technology starts editing it (keyboard focus). The README documents the accessibility architecture: the three trees, the backend matrix, framework independence and coordinates, with examples for a button, a toggle, an adjustable gain control, a text input and a modal. The `primitives` example gains an accessible knob.

- [#94](https://github.com/soundor/soundor/pull/94) [`d9df7bf`](https://github.com/soundor/soundor/commit/d9df7bf9539b1483fa9e172dd0111a77eac463d6) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Canvas nodes and a 2D context. `createCanvas()` (and `<Canvas>` in `@soundor/react`) makes a node code draws on, with `width`/`height` and `getContext('2d')` as on the Web, plus the `devicePixelRatio`, `ImageData` and canvas globals. The JUCE runtime draws with Skia on the CPU: state and compositing, transforms, paths, line styles, gradients and patterns, text, `drawImage` and `ImageData`; what it does not draw yet (shadows, filters, `Path2D`) throws instead of drawing something else. The web runtime's canvas is a real `<canvas>`.

- [#95](https://github.com/soundor/soundor/pull/95) [`8118dab`](https://github.com/soundor/soundor/commit/8118dabc143da1313ae1b81a12f91a5083bdc834) Thanks [@dm-balakin](https://github.com/dm-balakin)! - WebGL 2 on canvas nodes. `getContext('webgl2')` gives a `WebGL2RenderingContext` in both runtimes, typed from the Khronos IDL. The JUCE runtime runs it on the GPU through ANGLE's WebGL-compatible OpenGL ES 3.0 context, so calls are validated as in a browser. It returns null where there is no hardware GPU, and the log says why. What it draws is read back into the canvas for now. Texture uploads take arrays, `ImageData` and canvas nodes. `getContext()` now returns null for types other than `'2d'` and `'webgl2'` in both runtimes, and the web runtime's contexts take canvas and image nodes wherever they take an image.

## 0.5.0

### Minor Changes

- [#81](https://github.com/soundor/soundor/pull/81) [`4f6615b`](https://github.com/soundor/soundor/commit/4f6615bb0a027d16557721203f5efaa77b930d85) Thanks [@dm-balakin](https://github.com/dm-balakin)! - **Breaking:** `pressable()`'s and `Pressable`'s `onPress` and `onLongPress` may now receive an `AccessibilityActionEvent` (assistive technology's `activate` and `longpress`) besides pointer and keyboard events.

  Accessibility semantics owned by Soundor. Components take React Native's accessibility props (`accessible`, `accessibilityLabel`, `accessibilityHint`, `accessibilityRole` — including `dialog` — `accessibilityState`, `accessibilityValue` with fractional values, `accessibilityActions`, `onAccessibilityAction`). `Pressable` is a button by default, labelled by its text, offering `activate` and reflecting `disabled`; `Modal` is a modal dialog (`accessibilityLabel`), and overlays opened from inside an overlay belong to it.

  `soundor:ui` nodes gain `accessibility`, `accessibilityParent` and the `accessibilityaction` event (`AccessibilityActionEvent`). The JUCE runtime's native core builds a platform-neutral semantic tree from the view (`a11y::SurfaceSemantics`: stable ids, incremental updates, modal scoping, implicit labels, safe action routing) for platform adapters to present; the web runtime checks the same properties.

## 0.4.0

### Minor Changes

- [#74](https://github.com/soundor/soundor/pull/74) [`fce95b6`](https://github.com/soundor/soundor/commit/fce95b60716eda4ff949f52d667b56e412d8e8ae) Thanks [@dm-balakin](https://github.com/dm-balakin)! - `FocusScope`: a boundary for keyboard focus that adds no node, so layout is unchanged.

  - `trapped`: Tab and Shift+Tab cycle through the scope's focusable nodes (wrapping, skipping hidden and unfocusable ones) instead of the whole view, and focus moved outside, programmatically or by a press, is taken back. The innermost trapping scope wins.
  - `autoFocus`: on mount, focuses the first focusable node unless focus is already inside.
  - `restoreFocus`: on unmount, returns focus to the node that had it on mount when it is still connected and focusable; nested scopes each restore to where they were opened.
  - Membership follows React's tree rather than the node tree, so content a scope renders elsewhere in the view still belongs to it.

- [#75](https://github.com/soundor/soundor/pull/75) [`97db55f`](https://github.com/soundor/soundor/commit/97db55f43711e75a2e9886775aacf998c9f5b172) Thanks [@dm-balakin](https://github.com/dm-balakin)! - Portals, and an overlay layer to render them in, inside the plugin's one view.

  - `soundor:ui` adds `overlayRoot`: a second root that fills the view, laid out apart from `root`, drawn over all of root's content whatever its `zIndex`, and hit first, letting the pointer through where nothing in it takes it. Its events bubble up to it, not to `root`. Tab moves through the content, then the overlay. The JUCE runtime draws both trees on its one Skia surface; the Web runtime keeps both in the plugin viewport, in one isolated stacking context.
  - `@soundor/react` adds `Portal`, `Portal.Host` and `createPortalHost()`, built on the reconciler's portals: React context, state and effects survive. `<Portal>` renders into an overlay entry; entries stack in the order they open, so an overlay opened from another stacks above it. `<Portal host={host}>` renders exactly where `<Portal.Host host={host}>` is, inheriting its clipping and stacking; it renders nothing until the host mounts, follows it away and back, and showing one host in two places is an error.
  - `FocusScope` covers both trees, so portaled content that a scope renders belongs to it.

- [#76](https://github.com/soundor/soundor/pull/76) [`b7ff2ce`](https://github.com/soundor/soundor/commit/b7ff2ce383e1f15087199437511c1cf03636d4bd) Thanks [@dm-balakin](https://github.com/dm-balakin)! - `Modal`: an in-view modal layer, built on `Portal` and `FocusScope`. It is not a window: it is drawn in the plugin's one view.

  - A `Portal` entry with a backdrop over the whole view that blocks the pointer from everything below (transparent by default; `backdropStyle` styles it), and the children above it.
  - A trapped, autofocusing, focus-restoring `FocusScope`: focus goes to the first focusable child on open, Tab stays inside, focus returns on close. With nothing focusable inside, background focus is dropped so keys cannot reach it.
  - Escape, and with `dismissOnBackdropPress` a press on the backdrop itself, call `onRequestClose`; `visible` (default `true`) keeps control with the caller. Escape goes to the topmost modal.
  - Modals stack like portals: one opened from another is above it and owns focus, and portals opened from a modal show above it inside its focus trap.

  Also: a trapping `FocusScope` drops focus that is outside it when it starts, and `Pressable` callbacks update React at the same priority as event props, so a press renders before the next task.

- [#72](https://github.com/soundor/soundor/pull/72) [`64bdb5d`](https://github.com/soundor/soundor/commit/64bdb5d1b67ecc64e6c85d6f88c01ed44cf6c335) Thanks [@dm-balakin](https://github.com/dm-balakin)! - `soundor:ui` gets the coordinates, stacking and interaction that overlays and custom controls build on, the same in the JUCE and Web runtimes.

  - Pointer events add `pageX`/`pageY` (relative to the plugin view) and `locationX`/`locationY` (relative to the target), in logical pixels at any device or viewport scale. `clientX`/`clientY` and `offsetX`/`offsetY` stay, with the same values.
  - `style.zIndex`: an integer that stacks a node among its siblings for drawing and hit testing alike (equal values keep tree order, the later sibling on top). Every node stacks its own children; layout is not affected.
  - A `contextmenu` pointer event, which captures and bubbles, when the secondary button goes down. In the browser it bridges the DOM's `contextmenu`; preventing it keeps the browser's own menu away. `@soundor/react` adds `onContextMenu` and `onContextMenuCapture`.
  - `pressable()` and `Pressable` add `onLongPress` (the primary button held `delayLongPress` ms, 500 by default, without moving more than 10 px; no `onPress` follows it), and their state adds `focused`, from focus and blur.

## 0.3.0

### Minor Changes

- [#51](https://github.com/soundor/soundor/pull/51) [`f0218c6`](https://github.com/soundor/soundor/commit/f0218c64b04ce2f091229891a9a91493914f5efe) Thanks [@dm-balakin](https://github.com/dm-balakin)! - New projects and the example are React apps, and two Soundor plugins are proven to coexist in one host.

  - `create-soundor-app` scaffolds a `src/main.tsx` React UI with `@soundor/react`.
  - `soundor:host`'s `snapshot()` returns the same object until the host state changes, so it works with `useSyncExternalStore(subscribe, snapshot)`. A fresh object on every call made React loop.
  - A coexistence test loads two copies of the runtime under different ABI namespaces into one process and runs them interleaved, unloading and reloading them. A JUCE host test does the same with two real VST3s and their editors.

- [#50](https://github.com/soundor/soundor/pull/50) [`b2565bd`](https://github.com/soundor/soundor/commit/b2565bd3ed572c5e0460a52df1cb515c09e77e06) Thanks [@dm-balakin](https://github.com/dm-balakin)! - `@soundor/react`: React for plugin UIs, rendering into the plugin view.

  - A react-reconciler renderer for `soundor:ui`: `render()`, `createRoot()`, `flushSync()`.
  - React Native–style components: `View`, `Text` (strings and nested `<Text>` flattened), `Image`, `ScrollView` (`contentContainerStyle`), `TextInput` (`value`/`onChangeText`, `onSubmitEditing`), `Pressable` (state-dependent `style` and `children`), with Web-style event props and capture variants.
  - `StyleSheet`, style arrays, and hooks: `useParameter()` and `useAnimationFrame()`.
  - `@soundor/core` ships the project-independent runtime declarations (`@soundor/core/runtime/ui.d.ts`, `globals.d.ts`) for packages written against `soundor:ui`.
  - **Breaking:** the previous `@soundor/react` (hooks over the WebView bridge) is replaced entirely.
