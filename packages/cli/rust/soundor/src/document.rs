//! A saved document, as a plugin's `migrate` function rewrites it: the
//! parameters and the persistent state a project or a preset holds, written
//! with an earlier version of the plugin's `schema`.
//!
//! ```
//! use soundor::Document;
//!
//! // Schema 2 replaced 24 `bandNSolo` parameters with one `soloBand` field.
//! pub fn migrate(from: u32, doc: &mut Document) {
//!     if from < 2 {
//!         let soloed = (1..=24).find(|slot| doc.parameter_bool(&format!("band{slot}Solo")) == Some(true));
//!         doc.set_state("soloBand", soloed.map_or(0u8, |slot| slot as u8));
//!         for slot in 1..=24 {
//!             doc.remove_parameter(&format!("band{slot}Solo"));
//!         }
//!         doc.remove_state_member("compareOther", "bands[].solo");
//!     }
//! }
//!
//! let mut doc = Document::from_json(r#"{"version":1,"parameters":{"band3Solo":true}}"#).unwrap();
//! migrate(1, &mut doc);
//! assert_eq!(doc.state_value::<u8>("soloBand"), Some(3));
//! assert_eq!(doc.parameter("band3Solo"), None);
//! ```
//!
//! `migrate` runs on the project, then on each `preset` value of an earlier
//! schema in it (a compare side, a slot), from that value's own version, and
//! on each preset file: leave the `preset` values in a document alone. What
//! had another type before becomes one with [`Document::preset`]:
//!
//! ```
//! # use soundor::Document;
//! // Schema 2 keeps compare's other side as a `preset`, not a struct.
//! fn migrate(from: u32, doc: &mut Document) {
//!     if from < 2 {
//!         if let Some(soundor::json::Json::Object(old)) = doc.remove_state("compareOther") {
//!             let mut preset = Document::preset(2);
//!             for (name, value) in old {
//!                 preset.set_parameter(&name, value);
//!             }
//!             doc.set_state("compareOther", preset);
//!         }
//!     }
//! }
//! # let mut doc = Document::from_json(r#"{"version":1,"state":{"compareOther":{"gain":0.5}}}"#).unwrap();
//! # migrate(1, &mut doc);
//! # assert_eq!(doc.state_value::<Document>("compareOther").unwrap().parameter_f64("gain"), Some(0.5));
//! ```
//!
//! The document is JSON, as the runtimes save it: a parameter's value is a
//! number, a boolean or a choice's option value; a state field's is its
//! [state JSON](crate::json). Nothing here checks values against the
//! schema: what `migrate` leaves is restored as far as it fits, as any
//! document is.

use crate::json::{self, Json, JsonError, StateValue};

/// A saved document being migrated. See the [module](self).
#[derive(Clone, Debug, PartialEq)]
pub struct Document {
    // The envelope's members, in order: `parameters` and `state` objects
    // among them once edited.
    members: Vec<(String, Json)>,
}

impl Document {
    /// An empty preset document, to set as the value of a state field of
    /// type `preset`. `schema` is the schema version whose parameter ids and
    /// state names the code gives it: the one `migrate` moves to here, never
    /// the config's current one, or a later migration would skip it. What it
    /// is not given takes its default.
    pub fn preset(schema: u32) -> Self {
        let mut document = Self::empty_preset();
        document
            .members
            .push(("schema".into(), Json::Number(schema.to_string())));
        document
    }

    /// A preset document that says no schema: the plugin's current one.
    pub(crate) fn empty_preset() -> Self {
        Self {
            members: vec![
                ("version".into(), Json::Number("1".into())),
                ("kind".into(), Json::String("preset".into())),
            ],
        }
    }

    pub(crate) fn member(&self, name: &str) -> Option<&Json> {
        get(&self.members, name)
    }

    /// Reads a document's JSON.
    pub fn from_json(text: &str) -> Result<Self, JsonError> {
        match json::parse(text)? {
            Json::Object(members) => Ok(Self { members }),
            _ => Err(JsonError("a Soundor document is an object".into())),
        }
    }

    /// The document's JSON.
    pub fn to_json(&self) -> String {
        let mut out = String::new();
        json::write(&Json::Object(self.members.clone()), &mut out);
        out
    }

    /// Parameter `id`'s value, as the document holds it.
    pub fn parameter(&self, id: &str) -> Option<&Json> {
        get(self.section("parameters")?, id)
    }

    /// Parameter `id`'s number.
    pub fn parameter_f64(&self, id: &str) -> Option<f64> {
        match self.parameter(id)? {
            Json::Number(text) => text.parse().ok(),
            _ => None,
        }
    }

    /// Boolean parameter `id`'s value.
    pub fn parameter_bool(&self, id: &str) -> Option<bool> {
        match self.parameter(id)? {
            Json::Bool(value) => Some(*value),
            _ => None,
        }
    }

    /// Choice parameter `id`'s option value.
    pub fn parameter_str(&self, id: &str) -> Option<&str> {
        match self.parameter(id)? {
            Json::String(value) => Some(value),
            _ => None,
        }
    }

    /// Sets parameter `id`: a number, a boolean or a choice's option value.
    pub fn set_parameter(&mut self, id: &str, value: impl Into<Json>) {
        set(self.section_mut("parameters"), id, value.into());
    }

    /// Removes parameter `id`, returning its value.
    pub fn remove_parameter(&mut self, id: &str) -> Option<Json> {
        remove(self.section_mut("parameters"), id)
    }

    /// Moves parameter `from`'s value to `to`.
    pub fn rename_parameter(&mut self, from: &str, to: &str) {
        if let Some(value) = self.remove_parameter(from) {
            self.set_parameter(to, value);
        }
    }

    /// State field `name`'s JSON.
    pub fn state(&self, name: &str) -> Option<&Json> {
        get(self.section("state")?, name)
    }

    /// State field `name`'s value, read as `T`.
    pub fn state_value<T: StateValue>(&self, name: &str) -> Option<T> {
        T::read_json(self.state(name)?).ok()
    }

    /// State field `name`'s JSON, to edit in place.
    pub fn state_mut(&mut self, name: &str) -> Option<&mut Json> {
        get_mut(self.section_mut("state"), name)
    }

    /// Sets state field `name` to `value`.
    pub fn set_state<T: StateValue>(&mut self, name: &str, value: T) {
        if let Ok(text) = json::to_json(&value) {
            if let Ok(value) = json::parse(&text) {
                self.set_state_json(name, value);
            }
        }
    }

    /// Sets state field `name` to `value`, as JSON.
    pub fn set_state_json(&mut self, name: &str, value: Json) {
        set(self.section_mut("state"), name, value);
    }

    /// Removes state field `name`, returning its JSON.
    pub fn remove_state(&mut self, name: &str) -> Option<Json> {
        remove(self.section_mut("state"), name)
    }

    /// Moves state field `from`'s value to `to`.
    pub fn rename_state(&mut self, from: &str, to: &str) {
        if let Some(value) = self.remove_state(from) {
            self.set_state_json(to, value);
        }
    }

    /// Removes a struct member from state field `field`, at `path`: member
    /// names separated by dots, `[]` after one that is an array to reach
    /// each of its elements (`"bands[].solo"`), or alone first when the
    /// field is an array (`"[].solo"`). A null or missing value on the way
    /// leaves the document as it is.
    pub fn remove_state_member(&mut self, field: &str, path: &str) {
        if let Some(value) = self.state_mut(field) {
            let segments: Vec<&str> = path.split('.').collect();
            remove_at(value, &segments);
        }
    }

    fn section(&self, name: &str) -> Option<&Vec<(String, Json)>> {
        match get(&self.members, name)? {
            Json::Object(members) => Some(members),
            _ => None,
        }
    }

    fn section_mut(&mut self, name: &str) -> &mut Vec<(String, Json)> {
        if !matches!(get(&self.members, name), Some(Json::Object(_))) {
            set(&mut self.members, name, Json::Object(Vec::new()));
        }
        match get_mut(&mut self.members, name) {
            Some(Json::Object(members)) => members,
            _ => unreachable!("the section was just made an object"),
        }
    }
}

/// A document held in a state field: a `preset` value.
impl StateValue for Document {
    fn write_json(&self, out: &mut String) -> Result<(), JsonError> {
        out.push_str(&self.to_json());
        Ok(())
    }
    fn read_json(value: &Json) -> Result<Self, JsonError> {
        match value {
            Json::Object(members) => Ok(Self {
                members: members.clone(),
            }),
            _ => Err(JsonError("a Soundor document is an object".into())),
        }
    }
}

fn get<'a>(members: &'a [(String, Json)], name: &str) -> Option<&'a Json> {
    members
        .iter()
        .find(|(key, _)| key == name)
        .map(|(_, value)| value)
}

fn get_mut<'a>(members: &'a mut [(String, Json)], name: &str) -> Option<&'a mut Json> {
    members
        .iter_mut()
        .find(|(key, _)| key == name)
        .map(|(_, value)| value)
}

fn set(members: &mut Vec<(String, Json)>, name: &str, value: Json) {
    match get_mut(members, name) {
        Some(existing) => *existing = value,
        None => members.push((name.to_owned(), value)),
    }
}

fn remove(members: &mut Vec<(String, Json)>, name: &str) -> Option<Json> {
    let index = members.iter().position(|(key, _)| key == name)?;
    Some(members.remove(index).1)
}

fn remove_at(value: &mut Json, segments: &[&str]) {
    let Some((first, rest)) = segments.split_first() else {
        return;
    };
    let (name, each) = match first.strip_suffix("[]") {
        Some(name) => (name, true),
        None => (*first, false),
    };
    // `[]` alone: each element of this array.
    if name.is_empty() {
        if let (true, Json::Array(items)) = (each, value) {
            for item in items {
                remove_at(item, rest);
            }
        }
        return;
    }
    let Json::Object(members) = value else {
        return;
    };
    if rest.is_empty() && !each {
        remove(members, name);
        return;
    }
    let Some(child) = get_mut(members, name) else {
        return;
    };
    match (each, child) {
        (true, Json::Array(items)) => {
            for item in items {
                remove_at(item, rest);
            }
        }
        (false, child) => remove_at(child, rest),
        _ => {}
    }
}

impl From<f64> for Json {
    fn from(value: f64) -> Self {
        let mut out = String::new();
        // A non-finite number is not JSON: it reads as missing.
        if value.is_finite() {
            use std::fmt::Write as _;
            let _ = write!(out, "{value}");
            Json::Number(out)
        } else {
            Json::Null
        }
    }
}

impl From<f32> for Json {
    fn from(value: f32) -> Self {
        Json::from(f64::from(value))
    }
}

impl From<i32> for Json {
    fn from(value: i32) -> Self {
        Json::Number(value.to_string())
    }
}

impl From<bool> for Json {
    fn from(value: bool) -> Self {
        Json::Bool(value)
    }
}

impl From<&str> for Json {
    fn from(value: &str) -> Self {
        Json::String(value.to_owned())
    }
}

impl From<String> for Json {
    fn from(value: String) -> Self {
        Json::String(value)
    }
}

/// What a plugin's `migrate` function did to a document: its JSON when it
/// ran (the runtime then restores that), why it failed when it panicked.
pub(crate) fn run(
    migrate: fn(u32, &mut Document),
    from: u32,
    text: &str,
) -> Result<String, String> {
    let mut document = Document::from_json(text).map_err(|error| error.0)?;
    std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        migrate(from, &mut document);
    }))
    .map_err(|panic| format!("panicked: {}", crate::error::panic_message(&*panic)))?;
    Ok(document.to_json())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn edits_parameters_and_state_and_keeps_the_rest() {
        let mut doc = Document::from_json(
            r#"{"version":1,"written":"x","parameters":{"gain":0.5,"mode":"warm","on":true},"state":{"bands":[{"gain":1,"solo":true},{"gain":2,"solo":false}],"compare":null}}"#,
        )
        .unwrap();
        assert_eq!(doc.parameter_f64("gain"), Some(0.5));
        assert_eq!(doc.parameter_str("mode"), Some("warm"));
        assert_eq!(doc.parameter_bool("on"), Some(true));
        doc.rename_parameter("gain", "level");
        doc.set_parameter("mix", 0.25);
        doc.remove_state_member("bands", "[].solo");
        doc.remove_state_member("compare", "bands[].solo");
        doc.set_state("soloBand", 2u8);
        doc.rename_state("compare", "compareOther");
        assert_eq!(
            doc.to_json(),
            r#"{"version":1,"written":"x","parameters":{"mode":"warm","on":true,"level":0.5,"mix":0.25},"state":{"bands":[{"gain":1},{"gain":2}],"soloBand":2,"compareOther":null}}"#
        );
    }

    #[test]
    fn makes_preset_values_for_state() {
        let mut doc = Document::from_json(r#"{"version":1}"#).unwrap();
        let mut preset = Document::preset(2);
        preset.set_parameter("gain", 0.5);
        doc.set_state("slots", vec![preset.clone()]);
        doc.set_state("compareOther", Some(preset.clone()));
        let json = r#"{"version":1,"kind":"preset","schema":2,"parameters":{"gain":0.5}}"#;
        assert_eq!(
            doc.to_json(),
            format!(r#"{{"version":1,"state":{{"slots":[{json}],"compareOther":{json}}}}}"#)
        );
        assert_eq!(
            doc.state_value::<Vec<Document>>("slots"),
            Some(vec![preset])
        );
    }

    #[test]
    fn makes_the_sections_a_document_lacks() {
        let mut doc = Document::from_json(r#"{"version":1}"#).unwrap();
        assert_eq!(doc.state("missing"), None);
        doc.set_state("title", String::from("Init"));
        assert_eq!(doc.to_json(), r#"{"version":1,"state":{"title":"Init"}}"#);
        assert!(Document::from_json("[]").is_err());
    }

    #[test]
    fn reports_a_panic_and_leaves_the_text() {
        fn broken(_: u32, _: &mut Document) {
            panic!("no band");
        }
        fn fine(_: u32, doc: &mut Document) {
            doc.set_parameter("gain", 1.0);
        }
        assert_eq!(
            run(broken, 1, r#"{"version":1}"#),
            Err("panicked: no band".into())
        );
        assert_eq!(
            run(fine, 1, r#"{"version":1}"#),
            Ok(r#"{"version":1,"parameters":{"gain":1}}"#.into())
        );
        assert!(run(fine, 1, "{").is_err());
    }
}
