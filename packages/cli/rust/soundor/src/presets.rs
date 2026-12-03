//! The plugin's presets, as a controller reaches them (`ctx.presets`): the
//! same list, loads and selection as `soundor:presets`, through the
//! runtime's presets service.

use crate::error::Error;
use crate::json::{self, Json, JsonError};

/// Where a preset comes from.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum PresetSource {
    /// The config's factory presets, built into the plugin.
    Factory,
    /// The user's preset files.
    User,
}

impl PresetSource {
    fn as_str(self) -> &'static str {
        match self {
            PresetSource::Factory => "factory",
            PresetSource::User => "user",
        }
    }
}

/// A preset's identity: its source and its id there, never its name.
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub struct PresetRef {
    /// Where it comes from.
    pub source: PresetSource,
    /// Its id there: a factory preset's config id, a user preset's file id.
    pub id: String,
}

impl PresetRef {
    /// The factory preset `id`.
    pub fn factory(id: impl Into<String>) -> Self {
        Self {
            source: PresetSource::Factory,
            id: id.into(),
        }
    }

    /// The user preset `id`.
    pub fn user(id: impl Into<String>) -> Self {
        Self {
            source: PresetSource::User,
            id: id.into(),
        }
    }

    pub(crate) fn to_json(&self) -> String {
        let mut out = String::from("{\"source\":");
        json::write_string(self.source.as_str(), &mut out);
        out.push_str(",\"id\":");
        json::write_string(&self.id, &mut out);
        out.push('}');
        out
    }

    pub(crate) fn from_json(value: &Json) -> Result<Self, JsonError> {
        let Json::Object(members) = value else {
            return Err(JsonError("a preset ref is an object".into()));
        };
        let source = match json::member(members, "source")? {
            Json::String(source) if source == "factory" => PresetSource::Factory,
            Json::String(source) if source == "user" => PresetSource::User,
            _ => return Err(JsonError("unknown preset source".into())),
        };
        match json::member(members, "id")? {
            Json::String(id) => Ok(Self {
                source,
                id: id.clone(),
            }),
            _ => Err(JsonError("a preset id is a string".into())),
        }
    }
}

/// One preset of [`PresetsAccess::list`](crate::PresetsAccess::list).
#[derive(Clone, Debug, PartialEq)]
pub struct Preset {
    /// Its identity.
    pub preset: PresetRef,
    /// Its name.
    pub name: String,
    /// The plugin's own information about it: a JSON object.
    pub metadata: Json,
}

/// Which preset is selected, as `presets.getSnapshot()` says.
#[derive(Clone, Debug, PartialEq, Eq, Default)]
pub struct PresetSelection {
    /// The selected preset, or `None` (custom).
    pub selected: Option<PresetRef>,
    /// Its name; for a missing preset, the name it was saved with.
    pub name: Option<String>,
    /// Whether what presets carry differs from the preset's values.
    pub modified: bool,
    /// The selected preset is not in the list any more.
    pub missing: bool,
}

/// The presets operations of the runtime's service (`PRESET_OPERATIONS` in
/// `@soundor/core`).
#[repr(u32)]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PresetOperation {
    /// → the list, as JSON.
    List = 0,
    /// A ref (and History options) → nothing.
    Load = 1,
    /// → the selection, as JSON.
    Selection = 2,
    /// `{ name, metadata? }` → the new user preset's ref.
    Save = 3,
    /// A ref with `name?` and `metadata?` → its ref.
    Overwrite = 4,
    /// A ref with `name` → its new ref.
    Rename = 5,
    /// A ref → nothing.
    Delete = 6,
    /// A ref → its file text, as a JSON string.
    Export = 7,
}

fn string(members: &[(String, Json)], name: &str) -> Result<Option<String>, JsonError> {
    match json::member(members, name) {
        Ok(Json::String(text)) => Ok(Some(text.clone())),
        Ok(Json::Null) | Err(_) => Ok(None),
        Ok(_) => Err(JsonError(format!("{name} is a string"))),
    }
}

fn boolean(members: &[(String, Json)], name: &str) -> bool {
    matches!(json::member(members, name), Ok(Json::Bool(true)))
}

pub(crate) fn parse_list(text: &str) -> Result<Vec<Preset>, Error> {
    let error = |e: JsonError| Error::new(format!("the runtime's preset list: {}", e.0));
    let Json::Array(items) = json::parse(text).map_err(error)? else {
        return Err(Error::new("the runtime's preset list is not an array"));
    };
    items
        .iter()
        .map(|item| {
            let Json::Object(members) = item else {
                return Err(JsonError("a preset is an object".into()));
            };
            Ok(Preset {
                preset: PresetRef::from_json(json::member(members, "ref")?)?,
                name: string(members, "name")?.unwrap_or_default(),
                metadata: json::member(members, "metadata")
                    .cloned()
                    .unwrap_or(Json::Object(Vec::new())),
            })
        })
        .collect::<Result<_, _>>()
        .map_err(error)
}

pub(crate) fn parse_selection(text: &str) -> Result<PresetSelection, Error> {
    let error = |e: JsonError| Error::new(format!("the runtime's preset selection: {}", e.0));
    let Json::Object(members) = json::parse(text).map_err(error)? else {
        return Err(Error::new(
            "the runtime's preset selection is not an object",
        ));
    };
    let selected = match json::member(&members, "selected") {
        Ok(Json::Null) | Err(_) => None,
        Ok(value) => Some(PresetRef::from_json(value).map_err(error)?),
    };
    Ok(PresetSelection {
        selected,
        name: string(&members, "name").map_err(error)?,
        modified: boolean(&members, "modified"),
        missing: boolean(&members, "missing"),
    })
}

/// A ref with more members: `extra` is `,"name":…` and so on.
pub(crate) fn ref_request(preset: &PresetRef, extra: &str) -> String {
    let mut out = preset.to_json();
    out.pop();
    out.push_str(extra);
    out.push('}');
    out
}

/// `,"name":…` and `,"metadata":…` members, for those given.
pub(crate) fn details(name: Option<&str>, metadata: Option<&Json>) -> String {
    let mut out = String::new();
    if let Some(name) = name {
        out.push_str(",\"name\":");
        json::write_string(name, &mut out);
    }
    if let Some(metadata) = metadata {
        out.push_str(",\"metadata\":");
        json::write(metadata, &mut out);
    }
    out
}

pub(crate) fn parse_ref(text: &str) -> Result<PresetRef, Error> {
    json::parse(text)
        .and_then(|value| PresetRef::from_json(&value))
        .map_err(|e| Error::new(format!("the runtime's preset ref: {}", e.0)))
}

pub(crate) fn parse_string(text: &str) -> Result<String, Error> {
    match json::parse(text) {
        Ok(Json::String(text)) => Ok(text),
        _ => Err(Error::new("the runtime's answer is not a string")),
    }
}

/// A load request: the ref, with the History label when it is recorded.
pub(crate) fn load_request(preset: &PresetRef, history: Option<&str>) -> String {
    let mut out = preset.to_json();
    if let Some(label) = history {
        out.pop();
        out.push_str(",\"history\":{\"label\":");
        json::write_string(label, &mut out);
        out.push_str("}}");
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_runtimes_answers() {
        let list = parse_list(
            r#"[{"ref":{"source":"factory","id":"warm"},"name":"Warm","metadata":{"author":"A"}},{"ref":{"source":"user","id":"u1"},"name":"Mine","metadata":{}}]"#,
        )
        .unwrap();
        assert_eq!(list[0].preset, PresetRef::factory("warm"));
        assert_eq!(list[0].name, "Warm");
        assert_eq!(
            list[0].metadata,
            Json::Object(vec![("author".into(), Json::String("A".into()))])
        );
        assert_eq!(list[1].preset, PresetRef::user("u1"));
        assert_eq!(
            parse_selection(r#"{"selected":null,"name":null,"modified":false,"missing":false}"#)
                .unwrap(),
            PresetSelection::default()
        );
        assert_eq!(
            parse_selection(
                r#"{"selected":{"source":"user","id":"u1"},"name":"Mine","modified":true,"missing":false}"#
            )
            .unwrap(),
            PresetSelection {
                selected: Some(PresetRef::user("u1")),
                name: Some("Mine".into()),
                modified: true,
                missing: false,
            }
        );
        assert!(parse_list("{}").is_err());
    }

    #[test]
    fn writes_requests() {
        assert_eq!(
            load_request(&PresetRef::factory("warm"), None),
            r#"{"source":"factory","id":"warm"}"#
        );
        assert_eq!(
            load_request(&PresetRef::user("a\"b"), Some("Load")),
            r#"{"source":"user","id":"a\"b","history":{"label":"Load"}}"#
        );
    }
}
