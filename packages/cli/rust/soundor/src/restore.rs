//! What restoring a saved document did: [`RestoreReport`], which
//! [`Controller::restored`](crate::Controller::restored) receives.
//!
//! A document that no longer fits the plugin's declarations (a project saved
//! by an earlier release, before a parameter or a struct member changed)
//! loads as far as it can, by the same rules in every runtime: an unusable
//! value is replaced, and what the plugin no longer declares is ignored.

use crate::json::{self, Json, JsonError};

/// Why restoring a document replaced a value.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum RestoreReason {
    /// The document has no value for it: the default (a struct member: its
    /// type's zero value).
    Missing,
    /// A value of another type: the default.
    WrongType,
    /// A number outside the range: clamped.
    OutOfRange,
    /// A parameter's number between its steps: snapped.
    OffTheStepGrid,
    /// A fraction for an integer type: rounded.
    NotAnInteger,
    /// A choice, or an enum value, no longer declared: the default.
    UnknownValue,
    /// An array with more elements than its `maxLength`: truncated.
    TooLong,
    /// A string with a NUL character or invalid Unicode: the default.
    InvalidString,
    /// A `preset` value of an older schema that `migrate` failed on: read as
    /// it was saved.
    NotMigrated,
    /// A reason a later runtime gives, as it says it.
    Other(String),
}

impl RestoreReason {
    fn parse(text: &str) -> Self {
        match text {
            "missing" => Self::Missing,
            "wrong type" => Self::WrongType,
            "out of range" => Self::OutOfRange,
            "off the step grid" => Self::OffTheStepGrid,
            "not an integer" => Self::NotAnInteger,
            "unknown value" => Self::UnknownValue,
            "too long" => Self::TooLong,
            "invalid string" => Self::InvalidString,
            "not migrated" => Self::NotMigrated,
            other => Self::Other(other.to_owned()),
        }
    }

    /// As the report's JSON, and `@soundor/core`, say it.
    pub fn as_str(&self) -> &str {
        match self {
            Self::Missing => "missing",
            Self::WrongType => "wrong type",
            Self::OutOfRange => "out of range",
            Self::OffTheStepGrid => "off the step grid",
            Self::NotAnInteger => "not an integer",
            Self::UnknownValue => "unknown value",
            Self::TooLong => "too long",
            Self::InvalidString => "invalid string",
            Self::NotMigrated => "not migrated",
            Self::Other(text) => text,
        }
    }
}

/// A value restoring replaced.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Replaced {
    /// Where: `parameters.gain`, `state.bands[2].gain`.
    pub path: String,
    /// Why.
    pub reason: RestoreReason,
}

/// What restoring a saved document did. A current document's report has
/// both lists empty.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RestoreReport {
    /// The schema version the document was written with (1 when it has none).
    pub saved_version: u32,
    /// The plugin's schema version (`schema.version`).
    pub current_version: u32,
    /// Written with a newer schema: a project saved by a later release,
    /// loaded as far as this one can.
    pub newer: bool,
    /// The plugin's `migrate` function rewrote the document first.
    pub migrated: bool,
    /// Why `migrate` failed, when it did: the document was restored as it was.
    pub migration_error: Option<String>,
    /// Saving returns the document as it was loaded, until the first edit.
    pub preserved: bool,
    /// Values that were clamped, snapped, rounded, truncated or defaulted.
    pub replaced: Vec<Replaced>,
    /// Parameters, state fields and struct members the plugin does not
    /// declare, by path.
    pub ignored: Vec<String>,
}

impl Default for RestoreReport {
    fn default() -> Self {
        Self {
            saved_version: 1,
            current_version: 1,
            newer: false,
            migrated: false,
            migration_error: None,
            preserved: false,
            replaced: Vec::new(),
            ignored: Vec::new(),
        }
    }
}

impl RestoreReport {
    /// Whether the document fit: nothing replaced, nothing ignored.
    pub fn is_clean(&self) -> bool {
        self.replaced.is_empty() && self.ignored.is_empty()
    }

    /// Reads the report's JSON, as the runtimes write it:
    /// `{"replaced":[{"path":…,"reason":…}],"ignored":[…]}`.
    pub fn from_json(text: &str) -> Result<Self, JsonError> {
        let Json::Object(members) = json::parse(text)? else {
            return Err(JsonError("a restore report is an object".into()));
        };
        let string = |value: &Json| match value {
            Json::String(text) => Ok(text.clone()),
            _ => Err(JsonError("expected a string".into())),
        };
        let array = |name: &str| match json::member(&members, name)? {
            Json::Array(items) => Ok(items.clone()),
            _ => Err(JsonError(format!("{name}: expected an array"))),
        };
        let replaced = array("replaced")?
            .iter()
            .map(|entry| {
                let Json::Object(fields) = entry else {
                    return Err(JsonError("replaced: expected objects".into()));
                };
                Ok(Replaced {
                    path: string(json::member(fields, "path")?)?,
                    reason: RestoreReason::parse(&string(json::member(fields, "reason")?)?),
                })
            })
            .collect::<Result<_, _>>()?;
        let ignored = array("ignored")?
            .iter()
            .map(string)
            .collect::<Result<_, _>>()?;
        let version = |name: &str| match json::member(&members, name) {
            Ok(Json::Number(text)) => text
                .parse()
                .map_err(|_| JsonError(format!("{name}: expected a version"))),
            _ => Ok(1),
        };
        let flag = |name: &str| matches!(json::member(&members, name), Ok(Json::Bool(true)));
        Ok(Self {
            saved_version: version("savedVersion")?,
            current_version: version("currentVersion")?,
            newer: flag("newer"),
            migrated: flag("migrated"),
            migration_error: match json::member(&members, "migrationError") {
                Ok(Json::String(text)) => Some(text.clone()),
                _ => None,
            },
            preserved: flag("preserved"),
            replaced,
            ignored,
        })
    }

    /// The report's JSON, as [`from_json`](Self::from_json) reads it.
    pub fn to_json(&self) -> String {
        let mut out = format!(
            "{{\"savedVersion\":{},\"currentVersion\":{},\"newer\":{},\"migrated\":{},",
            self.saved_version, self.current_version, self.newer, self.migrated
        );
        if let Some(error) = &self.migration_error {
            out.push_str("\"migrationError\":");
            json::write_string(error, &mut out);
            out.push(',');
        }
        out.push_str(&format!("\"preserved\":{},\"replaced\":[", self.preserved));
        for (index, entry) in self.replaced.iter().enumerate() {
            if index > 0 {
                out.push(',');
            }
            out.push_str("{\"path\":");
            json::write_string(&entry.path, &mut out);
            out.push_str(",\"reason\":");
            json::write_string(entry.reason.as_str(), &mut out);
            out.push('}');
        }
        out.push_str("],\"ignored\":[");
        for (index, path) in self.ignored.iter().enumerate() {
            if index > 0 {
                out.push(',');
            }
            json::write_string(path, &mut out);
        }
        out.push_str("]}");
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_and_writes_the_runtimes_json() {
        let text = r#"{"savedVersion":1,"currentVersion":2,"newer":false,"migrated":true,"preserved":false,"replaced":[{"path":"state.bands[1].solo","reason":"missing"},{"path":"parameters.gain","reason":"later"}],"ignored":["state.removed"]}"#;
        let report = RestoreReport::from_json(text).unwrap();
        assert_eq!(report.replaced[0].reason, RestoreReason::Missing);
        assert_eq!(
            report.replaced[1].reason,
            RestoreReason::Other("later".into())
        );
        assert_eq!(report.ignored, ["state.removed"]);
        assert_eq!((report.saved_version, report.current_version), (1, 2));
        assert!(report.migrated && !report.newer);
        assert!(!report.is_clean());
        assert_eq!(report.to_json(), text);
        assert!(RestoreReport::from_json(r#"{"replaced":[]}"#).is_err());
        let failed = RestoreReport {
            migration_error: Some("panicked: no band".into()),
            ..RestoreReport::default()
        };
        assert_eq!(RestoreReport::from_json(&failed.to_json()).unwrap(), failed);
        assert!(RestoreReport::default().is_clean());
    }
}
