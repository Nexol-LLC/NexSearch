use crate::error::{ApiError, Result};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

#[derive(Clone, Default, Deserialize, Serialize)]
#[serde(default)]
pub(super) struct Cargo {
    pub name: Option<String>,
    pub quantity: Option<u32>,
    pub length_mm: Option<u32>,
    pub width_mm: Option<u32>,
    pub height_mm: Option<u32>,
    pub weight_kg: Option<f64>,
}

impl Cargo {
    pub fn merge(&mut self, change: &Self) -> Result<()> {
        if let Some(name) = &change.name {
            self.name = Some(name.trim().chars().take(100).collect());
        }
        for (target, update, max) in [
            (&mut self.quantity, change.quantity, 500),
            (&mut self.length_mm, change.length_mm, 30000),
            (&mut self.width_mm, change.width_mm, 30000),
            (&mut self.height_mm, change.height_mm, 10000),
        ] {
            if let Some(value) = update {
                if value == 0 || value > max {
                    return Err(ApiError::invalid(
                        "Проверьте размеры и количество грузовых мест.",
                    ));
                }
                *target = Some(value);
            }
        }
        if let Some(weight) = change.weight_kg {
            if !weight.is_finite() || weight <= 0. || weight > 100_000. {
                return Err(ApiError::invalid("Проверьте массу одного грузового места."));
            }
            self.weight_kg = Some(weight);
        }
        Ok(())
    }

    pub fn missing(&self) -> Option<&'static str> {
        if self.quantity.is_none() {
            return Some("Сколько грузовых мест нужно разместить?");
        }
        if self.length_mm.is_none() || self.width_mm.is_none() || self.height_mm.is_none() {
            return Some("Какие длина, ширина и высота одного места в упаковке?");
        }
        None
    }

    pub fn fits(&self, length: u32, width: u32, height: u32, payload: f64) -> bool {
        let (Some(n), Some(l), Some(w), Some(h)) =
            (self.quantity, self.length_mm, self.width_mm, self.height_mm)
        else {
            return false;
        };
        if l == 0
            || w == 0
            || h.saturating_add(50) > height
            || self
                .weight_kg
                .is_some_and(|unit| unit * f64::from(n) > payload)
        {
            return false;
        }
        (length / l).saturating_mul(width / w) >= n || (length / w).saturating_mul(width / l) >= n
    }

    pub fn example(&self) -> Option<Value> {
        let (n, l, w, h) = (
            self.quantity?,
            self.length_mm?,
            self.width_mm?,
            self.height_mm?,
        );
        let (id, label, tonnage, _, _, _, _) = [
            (
                "gazelle",
                "Малотоннажная машина",
                1.5,
                3000,
                1900,
                1600,
                1500.,
            ),
            ("truck5t", "Кузов класса 5 т", 5., 6100, 2450, 2400, 5000.),
            ("tent82", "Тент 20 т", 20., 13600, 2450, 2450, 22000.),
        ]
        .into_iter()
        .find(|&(_, _, _, l, w, h, payload)| self.fits(l, w, h, payload))?;
        Some(
            json!({"vehicle":id,"vehicle_label":label,"tonnage":tonnage,"cargo":self,
          "floor_m2":f64::from(n)*f64::from(l)*f64::from(w)/1_000_000.,
          "volume_m3":f64::from(n)*f64::from(l)*f64::from(w)*f64::from(h)/1_000_000_000.}),
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn tall_cartons_use_template_with_loading_clearance() {
        let cargo = Cargo {
            quantity: Some(3),
            length_mm: Some(2000),
            width_mm: Some(400),
            height_mm: Some(1600),
            ..Cargo::default()
        };
        assert!(!cargo.fits(3000, 1900, 1600, 1500.));
        assert_eq!(cargo.example().unwrap()["vehicle"], "truck5t");
        assert_eq!(cargo.example().unwrap()["volume_m3"], 3.84);
    }
}
