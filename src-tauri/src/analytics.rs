use crate::models::{BatterySample, DeviceBattery};
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;

const MAX_SAMPLES_PER_DEVICE: usize = 288; // ~24h at 5-min intervals or dense recent history

pub struct AnalyticsStore {
    history: HashMap<String, Vec<BatterySample>>,
    storage_path: Option<PathBuf>,
}

impl AnalyticsStore {
    pub fn new(app_data_dir: Option<PathBuf>) -> Self {
        let storage_path = app_data_dir.map(|dir| {
            let _ = fs::create_dir_all(&dir);
            dir.join("battery_history.json")
        });

        let history = storage_path
            .as_ref()
            .and_then(|p| fs::read_to_string(p).ok())
            .and_then(|raw| serde_json::from_str::<HashMap<String, Vec<BatterySample>>>(&raw).ok())
            .unwrap_or_default();

        Self {
            history,
            storage_path,
        }
    }

    pub fn record_and_enrich(&mut self, devices: &mut [DeviceBattery], now_ts: i64) {
        let mut changed = false;

        for dev in devices.iter_mut() {
            let samples = self.history.entry(dev.id.clone()).or_default();

            let should_push = match samples.last() {
                None => true,
                Some(last) => {
                    last.percentage != dev.percentage
                        || last.is_charging != dev.is_charging
                        || (now_ts - last.timestamp) >= 120
                }
            };

            if should_push {
                samples.push(BatterySample {
                    timestamp: now_ts,
                    percentage: dev.percentage,
                    is_charging: dev.is_charging,
                });
                if samples.len() > MAX_SAMPLES_PER_DEVICE {
                    let excess = samples.len() - MAX_SAMPLES_PER_DEVICE;
                    samples.drain(0..excess);
                }
                changed = true;
            }

            let (rate, eta) = compute_discharge_metrics(samples, dev.percentage, dev.is_charging);
            dev.discharge_rate_per_hour = rate;
            dev.estimated_minutes_remaining = eta;
        }

        if changed {
            self.persist();
        }
    }

    pub fn get_history(&self, device_id: &str) -> Vec<BatterySample> {
        self.history.get(device_id).cloned().unwrap_or_default()
    }

    fn persist(&self) {
        if let Some(path) = &self.storage_path {
            if let Ok(json) = serde_json::to_string(&self.history) {
                let _ = fs::write(path, json);
            }
        }
    }
}

fn compute_discharge_metrics(
    samples: &[BatterySample],
    current_pct: u8,
    is_charging: bool,
) -> (Option<f32>, Option<u32>) {
    if is_charging || samples.len() < 2 {
        return (None, None);
    }

    // Look at the most recent non-charging segment
    let recent: Vec<&BatterySample> = samples
        .iter()
        .rev()
        .take_while(|s| !s.is_charging)
        .collect();

    if recent.len() < 2 {
        return (None, None);
    }

    let newest = recent.first().unwrap();
    let oldest = recent.last().unwrap();
    let elapsed_secs = newest.timestamp - oldest.timestamp;

    if elapsed_secs < 180 {
        return (None, None);
    }

    let drop = oldest.percentage as f32 - newest.percentage as f32;
    if drop <= 0.5 {
        return (None, None);
    }

    let hours = elapsed_secs as f32 / 3600.0;
    let rate_per_hour = (drop / hours).clamp(0.1, 100.0);
    let hours_left = current_pct as f32 / rate_per_hour;
    let mins_left = (hours_left * 60.0).round().clamp(1.0, 9999.0) as u32;

    (Some((rate_per_hour * 10.0).round() / 10.0), Some(mins_left))
}
