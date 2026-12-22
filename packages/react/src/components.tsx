import { createElement, useContext, type ReactNode, type Ref } from 'react';
import { openURL } from 'soundor:host';
import {
  type FocusEvent,
  type InputEvent,
  type KeyboardEvent,
  type PointerEvent,
  type Style,
  type UiNode,
  type AnimationOptions,
  type AnimationKeyframe,
  type AnimationDescription,
  type WheelEvent,
  type Asset,
} from 'soundor:ui';

import {
  type AccessibilityActionEvent,
  type AccessibilityProps,
} from './accessibility';
import { ScopeContext } from './focus';
import { TRANSITION_PROP, ANIMATION_PROP } from './host';
import { HostTypes, LINK_PROP, SCOPE_PROP } from './host';
import {
  usePressable,
  type PressableOptions,
  type PressableState,
} from './pressable';
import type { StyleProp } from './style';

/** Event props for node components; `…Capture` runs in the capture phase. */
export interface EventProps {
  /** A button went down over the node (mouse, pen or touch). */
  onPointerDown?: (event: PointerEvent) => void;
  onPointerDownCapture?: (event: PointerEvent) => void;
  /** The pointer moved over the node, or anywhere while the node captures it. */
  onPointerMove?: (event: PointerEvent) => void;
  onPointerMoveCapture?: (event: PointerEvent) => void;
  /** A button went up. */
  onPointerUp?: (event: PointerEvent) => void;
  onPointerUpCapture?: (event: PointerEvent) => void;
  /** A press ended without a release: the platform cancelled the pointer. */
  onPointerCancel?: (event: PointerEvent) => void;
  /** The pointer entered the node's box; does not bubble. */
  onPointerEnter?: (event: PointerEvent) => void;
  /** The pointer left the node's box; does not bubble. */
  onPointerLeave?: (event: PointerEvent) => void;
  /**
   * The primary button went down and up on the node. `event.detail` says
   * which click of a series it is: 2 for the second of a double click.
   */
  onClick?: (event: PointerEvent) => void;
  onClickCapture?: (event: PointerEvent) => void;
  /**
   * The node was double-clicked, as the platform counts clicks (its
   * double-click time and distance): right after the second click's
   * `onClick`.
   */
  onDoubleClick?: (event: PointerEvent) => void;
  onDoubleClickCapture?: (event: PointerEvent) => void;
  /**
   * A request for a context menu: a secondary click (Control-click on
   * macOS), Shift+F10 or the Context Menu key on the focused node, a touch
   * long press, or the `showContextMenu` accessibility action. Open a menu
   * at `event.pageX/pageY`; preventDefault() keeps a browser's own away.
   * It does not offer `showContextMenu` to assistive technology: declare
   * that in `accessibilityActions`.
   */
  onContextMenu?: (event: PointerEvent) => void;
  onContextMenuCapture?: (event: PointerEvent) => void;
  /**
   * The primary pointer held still on the node, or the `longpress`
   * accessibility action (`pointerType` `''`). preventDefault() on a touch
   * long press keeps the `contextmenu` that would follow it away.
   */
  onLongPress?: (event: PointerEvent) => void;
  onLongPressCapture?: (event: PointerEvent) => void;
  /** A wheel or trackpad scrolled over the node. */
  onWheel?: (event: WheelEvent) => void;
  onWheelCapture?: (event: WheelEvent) => void;
  /** A key went down while the node, or a node in it, had focus. */
  onKeyDown?: (event: KeyboardEvent) => void;
  onKeyDownCapture?: (event: KeyboardEvent) => void;
  /** A key went up while the node, or a node in it, had focus. */
  onKeyUp?: (event: KeyboardEvent) => void;
  /** The node took keyboard focus; does not bubble. */
  onFocus?: (event: FocusEvent) => void;
  /** The node lost keyboard focus; does not bubble. */
  onBlur?: (event: FocusEvent) => void;
  /**
   * Whether the node shows its focus changed (`event.focusVisible`, as
   * CSS's `:focus-visible`): it took focus from the keyboard, lost it, or a
   * key was pressed while a press had given it focus. Draw a focus ring
   * from this rather than from onFocus; does not bubble.
   */
  onFocusVisibleChange?: (event: FocusEvent) => void;
}

/** Props for developer tools: DevTools and Soundor Driver. */
export interface DebugProps {
  /**
   * A name DevTools shows and Soundor Driver finds the node by
   * (`getByDebugId`); at most 128 characters. Not shown, nor read to
   * assistive technology.
   */
  debugId?: string;
}

export interface ViewProps extends EventProps, AccessibilityProps, DebugProps {
  /** Layout and paint: flexbox (a column by default), spacing, colors. */
  style?: StyleProp;
  /** Takes focus when pressed or tabbed to. */
  focusable?: boolean;
  /**
   * Whether Tab and Shift+Tab stop at it when it is focusable; true by
   * default. `false` keeps it focusable by a press, `focus()` and
   * assistive technology, while Tab skips it: for the items of a composite
   * widget that moves focus among them with the arrow keys and keeps one
   * of them a Tab stop.
   */
  tabStop?: boolean;
  /** The view's `soundor:ui` node: its layout, bounds, focus, animations. */
  ref?: Ref<UiNode>;
  /**
   * It scrolled (a view whose style has `overflow: 'scroll'`, or
   * `overflowX`/`overflowY`); read the node's `scrollTop`/`scrollLeft`.
   */
  onScroll?: (event: Event) => void;
  /**
   * Whether a view that scrolls draws its own scroll indicators; true by
   * default. Without them it scrolls just the same: for no bar at all, or
   * your own with `useScrollbar`.
   */
  scrollIndicators?: boolean;
  children?: ReactNode;
}

/** Props for a host element: with the FocusScope it is rendered in. */
function useHostProps<P extends object>(props: P): P {
  return { ...props, [SCOPE_PROP]: useContext(ScopeContext) };
}

/** A box laid out with flexbox: the building block. */
export function View(props: ViewProps) {
  return createElement(HostTypes.View, useHostProps(props));
}

export type TimingTransition = AnimationOptions & { type?: 'timing' };
export type SpringTransition = AnimationOptions & { type: 'spring' };
export type AnimationTransition = TimingTransition | SpringTransition;
export interface AnimatedViewProps extends ViewProps {
  /**
   * How opacity and transform changes animate: timing (300 ms linear by
   * default) or `type: 'spring'`; and the playback of `animation`.
   */
  transition?: AnimationTransition;
  /** Keyframes or a composed description, submitted when its contents change. */
  animation?: readonly AnimationKeyframe[] | AnimationDescription;
}
function AnimatedView({
  transition = {},
  animation,
  ...props
}: AnimatedViewProps) {
  return createElement(
    HostTypes.View,
    useHostProps({
      ...props,
      [TRANSITION_PROP]: transition,
      [ANIMATION_PROP]: animation,
    }),
  );
}
/** Declarative transitions: only target changes reach the reconciler. */
export const Animated = Object.freeze({ View: AnimatedView });

/**
 * Accessibility props of a <Text> nested in another apply to neither: the
 * outermost <Text> is read as one text.
 */
export interface TextProps extends EventProps, AccessibilityProps, DebugProps {
  /** Font, color and alignment, besides a view's layout and paint. */
  style?: StyleProp;
  /** At most this many lines. */
  numberOfLines?: number;
  /**
   * How a text that does not fit its `numberOfLines` shows it is cut:
   * `'tail'` ends the cut line with "…", `'clip'` (the default) shows
   * nothing. Without `numberOfLines` it does nothing.
   */
  ellipsizeMode?: 'clip' | 'tail';
  /** The text's `soundor:ui` node. */
  ref?: Ref<UiNode>;
  /** Strings, numbers and nested <Text>, shown as one run of text. */
  children?: ReactNode;
}

/** Text. Strings must be inside a <Text>. */
export function Text(props: TextProps) {
  return createElement(HostTypes.Text, useHostProps(props));
}

/**
 * Images are decorative to assistive technology unless given a label (or
 * made accessible, or given a role).
 */
export interface ImageProps extends EventProps, AccessibilityProps, DebugProps {
  /** A bundled image: `import logo from './logo.png'`. */
  source: Asset;
  /** Its box; `resizeMode` says how the image fills it. */
  style?: StyleProp;
  /** The image's `soundor:ui` node. */
  ref?: Ref<UiNode>;
}

/** A bundled image, sized by its pixels unless styled. */
export function Image(props: ImageProps) {
  return createElement(HostTypes.Image, useHostProps(props));
}

/**
 * Canvases are decorative to assistive technology unless given a label (or
 * made accessible, or given a role), like images.
 */
export interface CanvasProps
  extends EventProps, AccessibilityProps, DebugProps {
  /**
   * The drawing buffer's size in pixels (300 by 150 by default). Changing
   * either clears the canvas; draw again after (e.g. in an effect that
   * depends on them).
   */
  width?: number;
  /** The drawing buffer's height in pixels: see `width`. */
  height?: number;
  /** Its box, which the buffer is scaled to: the buffer's size unless set. */
  style?: StyleProp;
  /** The canvas node: draw with `ref.current.getContext('2d')`. */
  ref?: Ref<UiNode>;
}

/** A canvas code draws on, sized by its drawing buffer unless styled. */
export function Canvas(props: CanvasProps) {
  return createElement(HostTypes.Canvas, useHostProps(props));
}

export interface TextInputProps
  extends EventProps, AccessibilityProps, DebugProps {
  /** Controlled text; pair it with onChangeText. */
  value?: string;
  /** The initial text of an uncontrolled input. */
  defaultValue?: string;
  /** Shown, dimmed, while the text is empty. */
  placeholder?: string;
  /** Its box and its text's font and color. */
  style?: StyleProp;
  /** After every edit, with the new text. */
  onChangeText?: (text: string) => void;
  /** On Enter, with the text. */
  onSubmitEditing?: (text: string) => void;
  /** After every edit: the `soundor:ui` event onChangeText comes from. */
  onInput?: (event: InputEvent) => void;
  /** The text was committed: Enter, or losing focus. */
  onChange?: (event: Event) => void;
  /** The input's `soundor:ui` node: focus() it, read its value. */
  ref?: Ref<UiNode>;
}

/** A single-line text input. */
export function TextInput(props: TextInputProps) {
  return createElement(HostTypes.TextInput, useHostProps(props));
}

export interface PressableProps
  extends Omit<ViewProps, 'style' | 'children'>, PressableOptions {
  /**
   * A style, or a function of its state: pressed, hovered, focused,
   * focusVisible.
   */
  style?: StyleProp | ((state: PressableState) => StyleProp);
  /**
   * Children, or a function of its state: pressed, hovered, focused,
   * focusVisible.
   */
  children?: ReactNode | ((state: PressableState) => ReactNode);
}

/**
 * A view that responds to presses: a click, or Enter/Space while focused,
 * and long presses. `style` and `children` may depend on whether it is
 * pressed, hovered or focused, and whether it shows its focus.
 * `usePressable` does the same for a component of your own.
 *
 * To assistive technology it is one element, a button unless given another
 * role, labelled by its text; it offers 'activate' (onPress) and, with
 * onLongPress, 'longpress', and is disabled while `disabled`.
 */
export function Pressable({
  onPress,
  onLongPress,
  delayLongPress,
  onPressIn,
  onPressOut,
  onHoverIn,
  onHoverOut,
  disabled,
  style,
  children,
  ref,
  accessible = true,
  accessibilityRole = 'button',
  accessibilityState,
  accessibilityActions,
  ...props
}: PressableProps) {
  const { pressableProps, ...state } = usePressable({
    onPress,
    onLongPress,
    delayLongPress,
    onPressIn,
    onPressOut,
    onHoverIn,
    onHoverOut,
    disabled,
    accessibilityState,
    accessibilityActions,
    ref,
  });
  return createElement(
    HostTypes.View,
    {
      ...useHostProps(props),
      ...pressableProps,
      accessible,
      accessibilityRole,
      style: typeof style === 'function' ? style(state) : style,
    },
    typeof children === 'function' ? children(state) : children,
  );
}

export interface LinkProps
  extends
    Omit<TextProps, 'style' | 'children'>,
    Omit<PressableOptions, 'onPress' | 'onLongPress' | 'delayLongPress'> {
  /**
   * The page it opens, outside the plugin: an absolute `http:`, `https:` or
   * `mailto:` URL, with `openURL()` from `soundor:host`.
   */
  href: string;
  /**
   * Called on a press, as the page opens. For a press that decides whether
   * to open it, use a `Pressable` that calls `openURL()` itself.
   */
  onPress?: (
    event: PointerEvent | KeyboardEvent | AccessibilityActionEvent,
  ) => void;
  /**
   * Called when the page could not be opened (an invalid `href`, or the
   * system could not), with the error `openURL()` rejected with. Reported
   * as an uncaught error by default.
   */
  onOpenError?: (error: unknown) => void;
  /** Takes focus when pressed or tabbed to; true unless disabled. */
  focusable?: boolean;
  /**
   * Whether Tab and Shift+Tab stop at it; true by default, as for a `View`.
   */
  tabStop?: boolean;
  /**
   * A style, or a function of its state: pressed, hovered, focused,
   * focusVisible. The pointer is a hand (`cursor: 'pointer'`) unless the
   * style says otherwise.
   */
  style?: StyleProp | ((state: PressableState) => StyleProp);
  /**
   * Its text: strings, numbers and nested `<Text>`, or a function of its
   * state.
   */
  children?: ReactNode | ((state: PressableState) => ReactNode);
}

const POINTER = { cursor: 'pointer' } as const;

/** Reports an error as uncaught, as the runtimes report one from a listener. */
function report(error: unknown): void {
  if (typeof reportError === 'function') reportError(error);
  else console.error(error);
}

/**
 * Text that opens a web page in the user's browser when pressed: a click,
 * Enter or Space while focused, or assistive technology's 'activate'.
 * `style` and `children` may depend on its state, as Pressable's.
 *
 *   <Link href="https://soundor.dev">soundor.dev</Link>
 *
 * A text node of its own, beside other text rather than inside a `<Text>`.
 * To assistive technology it is a link, labelled by its text.
 */
export function Link({
  href,
  onPress,
  onOpenError,
  onPressIn,
  onPressOut,
  onHoverIn,
  onHoverOut,
  disabled,
  style,
  children,
  ref,
  focusable,
  accessible = true,
  accessibilityRole = 'link',
  accessibilityState,
  accessibilityActions,
  ...props
}: LinkProps) {
  const { pressableProps, ...state } = usePressable({
    onPress: (event) => {
      // Before the handler, which might throw: the press asked for the page.
      openURL(href).catch(onOpenError ?? report);
      onPress?.(event);
    },
    onPressIn,
    onPressOut,
    onHoverIn,
    onHoverOut,
    disabled,
    accessibilityState,
    accessibilityActions,
    ref,
  });
  const own = typeof style === 'function' ? style(state) : style;
  return createElement(
    HostTypes.Text,
    {
      ...useHostProps(props),
      [LINK_PROP]: true,
      ...pressableProps,
      ...(focusable !== undefined && !disabled && { focusable }),
      accessible,
      accessibilityRole,
      style: own === undefined ? POINTER : [POINTER, own],
    },
    typeof children === 'function' ? children(state) : children,
  );
}

export type { Style };
