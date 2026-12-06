//! The parameter table shared with the interface: `app/data/midi-spec.json`,
//! a transcription of the public KEMPER PROFILER MIDI Parameter Documentation.
//! Every write is checked against it here, whatever the interface sent.
use crate::midi::MAX_VALUE;
use serde::Deserialize;
use std::{collections::BTreeMap, sync::OnceLock};

const SOURCE: &str = include_str!("../../../app/data/midi-spec.json");

#[derive(Deserialize)]
struct RawParameter {
    n: u8,
    #[serde(default)]
    switch: bool,
    min: Option<u16>,
    max: Option<u16>,
}
#[derive(Deserialize)]
struct RawModule {
    id: String,
    page: u8,
    cc: u8,
}
#[derive(Deserialize)]
struct RawGroup {
    page: u8,
    parameters: Vec<RawParameter>,
}
#[derive(Deserialize)]
struct RawOption {
    value: u16,
}
#[derive(Deserialize)]
struct RawTag {
    n: u8,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawSpec {
    modules: Vec<RawModule>,
    groups: Vec<RawGroup>,
    module_parameters: Vec<RawParameter>,
    effect_types: Vec<RawOption>,
    tags: Vec<RawTag>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Module {
    pub id: String,
    /// Address of the module's effect type; its other parameters follow on the same page.
    pub base: u16,
    /// Controller that switches the module on and off.
    pub cc: u8,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Parameter {
    pub address: u16,
    pub min: u16,
    pub max: u16,
    /// Index into [`Spec::modules`] for effect module parameters.
    pub module: Option<usize>,
    /// The module's effect type, which only accepts the listed type values.
    pub is_type: bool,
}

pub struct Spec {
    pub modules: Vec<Module>,
    pub effect_types: Vec<u16>,
    pub tags: Vec<u16>,
    parameters: BTreeMap<u16, Parameter>,
}

fn build() -> Spec {
    let raw: RawSpec = serde_json::from_str(SOURCE).expect("midi-spec.json is valid");
    let mut parameters = BTreeMap::new();
    let mut add = |page: u8, p: &RawParameter, module: Option<usize>| {
        let address = u16::from(page) * 128 + u16::from(p.n);
        let (min, max) = if p.switch {
            (0, 1)
        } else {
            (p.min.unwrap_or(0), p.max.unwrap_or(MAX_VALUE))
        };
        parameters.insert(
            address,
            Parameter {
                address,
                min,
                max,
                module,
                is_type: false,
            },
        );
    };
    for group in &raw.groups {
        for p in &group.parameters {
            add(group.page, p, None);
        }
    }
    for (index, module) in raw.modules.iter().enumerate() {
        for p in &raw.module_parameters {
            add(module.page, p, Some(index));
        }
    }
    let effect_types: Vec<u16> = raw.effect_types.iter().map(|t| t.value).collect();
    let modules: Vec<Module> = raw
        .modules
        .iter()
        .map(|m| Module {
            id: m.id.clone(),
            base: u16::from(m.page) * 128,
            cc: m.cc,
        })
        .collect();
    for (index, module) in modules.iter().enumerate() {
        parameters.insert(
            module.base,
            Parameter {
                address: module.base,
                min: 0,
                max: effect_types.iter().copied().max().unwrap_or(0),
                module: Some(index),
                is_type: true,
            },
        );
    }
    Spec {
        modules,
        effect_types,
        tags: raw.tags.iter().map(|t| u16::from(t.n)).collect(),
        parameters,
    }
}

pub fn spec() -> &'static Spec {
    static SPEC: OnceLock<Spec> = OnceLock::new();
    SPEC.get_or_init(build)
}

impl Spec {
    pub fn parameter(&self, address: u16) -> Option<&Parameter> {
        self.parameters.get(&address)
    }
    pub fn addresses(&self) -> impl Iterator<Item = u16> + '_ {
        self.parameters.keys().copied()
    }
    /// Checks a value against the documented parameter at `address`.
    pub fn validate(&self, address: u16, value: u16) -> Result<&Parameter, String> {
        let parameter = self
            .parameter(address)
            .ok_or("This address is not in the public MIDI parameter list")?;
        let allowed = if parameter.is_type {
            self.effect_types.contains(&value)
        } else {
            (parameter.min..=parameter.max).contains(&value)
        };
        if value > MAX_VALUE || !allowed {
            return Err("This value is outside the documented range".into());
        }
        Ok(parameter)
    }
    /// Read keys are `n:<address>` for a documented parameter or `s:<number>` for a documented tag.
    pub fn parse_key(&self, key: &str) -> Result<(bool, u16), String> {
        let invalid = || format!("Invalid read key: {key}");
        let (kind, number) = key.split_once(':').ok_or_else(invalid)?;
        let address: u16 = number.parse().map_err(|_| invalid())?;
        match kind {
            "n" if self.parameters.contains_key(&address) => Ok((false, address)),
            "s" if self.tags.contains(&address) => Ok((true, address)),
            _ => Err(invalid()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_table_covers_the_documented_pages() {
        let spec = spec();
        assert_eq!(spec.modules.len(), 8);
        assert_eq!(spec.modules[0].base, 50 * 128);
        assert_eq!(spec.modules[7].base, 61 * 128);
        assert_eq!(spec.effect_types.len(), 95);
        // Generic Gain, module A Mix, Main Output Volume, and the cabinet
        // resonance parameters added in revision 14.1.
        for address in [10 * 128 + 4, 50 * 128 + 4, 127 * 128, 12 * 128 + 11, 12 * 128 + 12] {
            assert!(spec.parameter(address).is_some(), "{address}");
        }
        // Not listed: module A numbers 1 and 2, page 13, and the looper page left out of the table.
        // A unit marker without a parameter (Fixed Transpose at page 5, number 0) is not writable either.
        for address in [50 * 128 + 1, 50 * 128 + 2, 13 * 128, 125 * 128 + 88, 5 * 128] {
            assert!(spec.parameter(address).is_none(), "{address}");
        }
    }

    #[test]
    fn values_are_limited_to_the_documented_ranges() {
        let spec = spec();
        // Continuous parameters cover the whole 14-bit range.
        assert!(spec.validate(10 * 128 + 4, 0).is_ok());
        assert!(spec.validate(10 * 128 + 4, 16383).is_ok());
        assert!(spec.validate(10 * 128 + 4, 16384).is_err());
        // Switches are 0 or 1.
        assert!(spec.validate(50 * 128 + 3, 1).is_ok());
        assert!(spec.validate(50 * 128 + 3, 2).is_err());
        // "Transpose Pitch range 28 - 100".
        assert!(spec.validate(4 * 128 + 4, 28).is_ok());
        assert!(spec.validate(4 * 128 + 4, 27).is_err());
        assert!(spec.validate(4 * 128 + 4, 101).is_err());
        // "Key range 0 - 11" and the voice intervals "range 42 - 95".
        assert!(spec.validate(50 * 128 + 64, 11).is_ok());
        assert!(spec.validate(50 * 128 + 64, 12).is_err());
        assert!(spec.validate(50 * 128 + 62, 42).is_ok());
        assert!(spec.validate(50 * 128 + 62, 41).is_err());
        assert!(spec.validate(50 * 128 + 92, 96).is_err());
        // Effect types accept only the listed values: 5 is absent between 4 and 6.
        assert!(spec.validate(50 * 128, 4).is_ok());
        assert!(spec.validate(50 * 128, 5).is_err());
        assert!(spec.validate(50 * 128, 193).is_ok());
        assert!(spec.validate(50 * 128, 194).is_err());
        assert!(spec.validate(13 * 128, 0).is_err());
    }

    #[test]
    fn read_keys_must_name_documented_parameters_or_tags() {
        let spec = spec();
        assert_eq!(spec.parse_key("n:1284"), Ok((false, 1284)));
        assert_eq!(spec.parse_key("s:1"), Ok((true, 1)));
        for key in ["n:6401", "s:5", "s:300", "x:1", "n:", "n:abc", "1284"] {
            assert!(spec.parse_key(key).is_err(), "{key}");
        }
    }
}
