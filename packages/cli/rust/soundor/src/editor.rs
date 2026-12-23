//! The plugin's open editors, as its controller sees them: [`Editor`], what
//! [`TaskContext::editors`](crate::TaskContext::editors) returns and the
//! controller's editor hooks receive, and the registry behind it.
//!
//! The registry belongs to one controller and to its control thread. It
//! changes only between the controller's calls, right before the hook that
//! tells of the change: during a call, every look at it agrees. An editor's
//! identity is the runtime's engine's, and its window the runtime's: what is
//! here is what the engine last said of it.

use std::cell::{Cell, RefCell};
use std::rc::{Rc, Weak};

use crate::host::Host;

/// The editor's size, as `soundor:ui`'s `editorSize()` has it: the plugin's
/// window in a DAW, the plugin's viewport on a Web host's page.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct EditorSize {
    /// Its width, in its logical pixels (before display density).
    pub width: f64,
    /// Its height, in its logical pixels.
    pub height: f64,
    /// Whether [`Editor::request_size`] can ask for another size: a
    /// resizable editor whose limits allow one. Not that the host will agree.
    pub resizable: bool,
}

/// A rectangle in the view's logical pixels, from its top-left corner.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct LayoutRect {
    /// Its left edge.
    pub x: f64,
    /// Its top edge.
    pub y: f64,
    /// Its width.
    pub width: f64,
    /// Its height.
    pub height: f64,
}

/// The view's size, as `soundor:ui`'s `viewSize()` has it: what the UI is
/// laid out at inside the editor. The editor's own size in layout mode;
/// another one in an editor that scales.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct ViewSize {
    /// Its width, in logical pixels (the units of styles).
    pub width: f64,
    /// Its height, in logical pixels.
    pub height: f64,
    /// Device pixels per logical pixel: the display's density, times any
    /// scaling of the view.
    pub scale: f64,
    /// The part of the view always shown whole: all of it, unless the
    /// editor has `fit: 'cover'` and a window it was not made for.
    pub safe_area: LayoutRect,
}

/// Why [`Editor::request_size`] asked nothing of the host.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[non_exhaustive]
pub enum EditorError {
    /// A side is not a finite number of at least one logical pixel.
    InvalidSize,
    /// The editor's size cannot be asked for: soundor.config fixes it, or
    /// its container owns it (see [`EditorSize::resizable`]).
    NotResizable,
    /// The editor closed, or its plugin instance shut down.
    Closed,
    /// This runtime cannot resize its editors.
    Unsupported,
}

impl std::fmt::Display for EditorError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(match self {
            Self::InvalidSize => {
                "an editor's width and height are finite numbers of at least one pixel"
            }
            Self::NotResizable => "the editor's size cannot be asked for",
            Self::Closed => "the editor is closed",
            Self::Unsupported => "this runtime cannot resize its editors",
        })
    }
}

impl std::error::Error for EditorError {}

/// One open editor of the plugin instance.
///
/// Its properties are a snapshot, all as of one moment: they never change
/// under the code that holds it. A later one comes from
/// [`TaskContext::editor`](crate::TaskContext::editor) or the next hook.
///
/// It also refers to the editor, for [`request_size`](Self::request_size),
/// without owning it: it may be kept (in the local store) after the editor
/// closed or the plugin instance was destroyed, when requests fail with
/// [`EditorError::Closed`]. It stays on the control thread: it is not `Send`.
///
/// ```compile_fail
/// fn send(editor: soundor::Editor) {
///     std::thread::spawn(move || editor.request_size(900, 600));
/// }
/// ```
#[derive(Clone, Debug)]
pub struct Editor {
    /// Its identity in this controller: never another editor's, not even
    /// after it closed. An editor closed and opened again is a new one.
    /// Not saved, and not unique among plugin instances.
    pub id: u64,
    /// Whether it is shown, as far as the runtime can tell: `isVisible()`
    /// of `soundor:ui`.
    pub visible: bool,
    /// Whether the keyboard focus is in it, on any of its controls:
    /// `isFocused()` of `soundor:ui`.
    pub focused: bool,
    /// The editor's own size.
    pub size: EditorSize,
    /// The size its UI is laid out at.
    pub view_size: ViewSize,
    registry: Weak<Editors>,
}

/// The largest side a runtime is asked for, as `requestEditorSize()`.
const LARGEST_SIDE: f64 = 0x3FFF_FFFF as f64;

fn side(value: f64) -> Option<f64> {
    let rounded = value.round();
    (rounded.is_finite() && rounded >= 1.0).then(|| rounded.min(LARGEST_SIDE))
}

impl Editor {
    /// Asks for the editor to be `width`×`height`, in its logical pixels
    /// (the units of [`size`](Self::size)), rounded to whole ones: what
    /// `soundor:ui`'s `requestEditorSize()` does, by the same path.
    ///
    /// The size is held to soundor.config's limits, and the host decides:
    /// it may give the editor this size, another one or none, later. `Ok`
    /// says it is going to be asked, not that it agreed. The size the editor
    /// then has reaches
    /// [`editor_geometry_changed`](crate::Controller::editor_geometry_changed);
    /// `size` is the old one until then, and there is no call when nothing
    /// changed. Of several requests before the host is asked, the last wins.
    pub fn request_size(
        &self,
        width: impl Into<f64>,
        height: impl Into<f64>,
    ) -> Result<(), EditorError> {
        let (Some(width), Some(height)) = (side(width.into()), side(height.into())) else {
            return Err(EditorError::InvalidSize);
        };
        let registry = self.registry.upgrade().ok_or(EditorError::Closed)?;
        registry.request_size(self.id, width, height)
    }
}

/// What the runtime says of an editor.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub(crate) struct EditorState {
    pub visible: bool,
    pub focused: bool,
    pub size: EditorSize,
    pub view_size: ViewSize,
}

/// What changed of an editor, each told by a hook of its own.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub(crate) struct EditorChanges {
    pub visibility: bool,
    pub focus: bool,
    pub geometry: bool,
}

/// One controller's open editors, in the order they opened.
pub(crate) struct Editors {
    host: Host,
    open: RefCell<Vec<(u64, EditorState)>>,
    shut_down: Cell<bool>,
}

impl Editors {
    pub fn new(host: Host) -> Rc<Self> {
        Rc::new(Self {
            host,
            open: RefCell::new(Vec::new()),
            shut_down: Cell::new(false),
        })
    }

    fn handle(self: &Rc<Self>, id: u64, state: &EditorState) -> Editor {
        Editor {
            id,
            visible: state.visible,
            focused: state.focused,
            size: state.size,
            view_size: state.view_size,
            registry: Rc::downgrade(self),
        }
    }

    pub fn list(self: &Rc<Self>) -> Vec<Editor> {
        self.open
            .borrow()
            .iter()
            .map(|(id, state)| self.handle(*id, state))
            .collect()
    }

    pub fn get(self: &Rc<Self>, id: u64) -> Option<Editor> {
        self.state(id).map(|state| self.handle(id, &state))
    }

    pub fn count(&self) -> usize {
        self.open.borrow().len()
    }

    pub fn any(&self, test: impl Fn(&EditorState) -> bool) -> bool {
        self.open.borrow().iter().any(|(_, state)| test(state))
    }

    fn state(&self, id: u64) -> Option<EditorState> {
        self.open
            .borrow()
            .iter()
            .find(|(open, _)| *open == id)
            .map(|(_, state)| *state)
    }

    /// Adds an editor; `None` for an id already open.
    pub fn insert(self: &Rc<Self>, id: u64, state: EditorState) -> Option<Editor> {
        if self.state(id).is_some() {
            return None;
        }
        self.open.borrow_mut().push((id, state));
        Some(self.handle(id, &state))
    }

    /// An editor's new state, and what differs from its last; `None` for an
    /// editor that is not open.
    pub fn update(self: &Rc<Self>, id: u64, state: EditorState) -> Option<(Editor, EditorChanges)> {
        let mut open = self.open.borrow_mut();
        let (_, known) = open.iter_mut().find(|(open, _)| *open == id)?;
        let before = std::mem::replace(known, state);
        Some((
            self.handle(id, &state),
            EditorChanges {
                visibility: before.visible != state.visible,
                focus: before.focused != state.focused,
                geometry: before.size != state.size || before.view_size != state.view_size,
            },
        ))
    }

    /// Takes an editor out: its last known state.
    pub fn remove(self: &Rc<Self>, id: u64) -> Option<Editor> {
        let mut open = self.open.borrow_mut();
        let index = open.iter().position(|(open, _)| *open == id)?;
        let (id, state) = open.remove(index);
        Some(self.handle(id, &state))
    }

    /// No request reaches the runtime from now on.
    pub fn shut_down(&self) {
        self.shut_down.set(true);
        self.open.borrow_mut().clear();
    }

    // No borrow is held while the runtime is called: it may resize the
    // editor, and tell of it, before it returns.
    fn request_size(&self, id: u64, width: f64, height: f64) -> Result<(), EditorError> {
        if self.shut_down.get() || self.state(id).is_none() {
            return Err(EditorError::Closed);
        }
        self.host.request_editor_size(id, width, height)
    }
}
