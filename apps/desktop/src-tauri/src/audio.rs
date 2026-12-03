use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use std::{
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering},
        mpsc, Arc, Mutex,
    },
    time::{Duration, Instant},
};

pub enum Command {
    Finish,
    Discard,
    /// Tap-to-talk: keep listening and stop automatically once speech is followed by silence.
    HandsFree,
}
pub struct Recording {
    pub id: String,
    pub commands: mpsc::Sender<Command>,
}
const MIN_RECORDING: Duration = Duration::from_secs(1);
const SILENCE_STOP: Duration = Duration::from_millis(1200);
const NO_SPEECH_STOP: Duration = Duration::from_secs(8);
/// Voice activity derived in the input callback and read by the control loop.
#[derive(Default)]
struct Activity {
    level: AtomicU32,
    heard: AtomicBool,
    last_voice_ms: AtomicU64,
}
/// Energy gate over an adaptive noise floor, so steady background hum does not count as speech.
struct Vad {
    noise: f32,
    started: Instant,
}
impl Vad {
    fn new() -> Self {
        Self {
            noise: 0.005,
            started: Instant::now(),
        }
    }
    fn observe(&mut self, rms: f32, activity: &Activity) {
        let voiced = rms > (self.noise * 3.0).max(0.015);
        if voiced {
            activity.heard.store(true, Ordering::Relaxed);
            activity
                .last_voice_ms
                .store(self.started.elapsed().as_millis() as u64, Ordering::Relaxed);
        } else {
            self.noise = self.noise * 0.95 + rms * 0.05;
        }
        activity.level.store(rms.to_bits(), Ordering::Relaxed);
    }
}
fn should_auto_stop(elapsed: Duration, heard: bool, last_voice: Duration) -> Option<bool> {
    if heard && elapsed.saturating_sub(last_voice) >= SILENCE_STOP {
        Some(true)
    } else if !heard && elapsed >= NO_SPEECH_STOP {
        Some(false)
    } else {
        None
    }
}
fn sample_to_i16(sample: f32) -> i16 {
    (sample.clamp(-1.0, 1.0) * i16::MAX as f32).round() as i16
}
fn input<T>(
    device: &cpal::Device,
    config: &cpal::StreamConfig,
    samples: Arc<Mutex<Vec<i16>>>,
    failed: Arc<AtomicBool>,
    activity: Arc<Activity>,
) -> Result<cpal::Stream, cpal::BuildStreamError>
where
    T: cpal::SizedSample + cpal::Sample,
    f32: cpal::FromSample<T>,
{
    let channels = config.channels as usize;
    let limit = config.sample_rate.0 as usize * 30;
    let mut vad = Vad::new();
    device.build_input_stream(
        config,
        move |data: &[T], _| {
            let (mut energy, mut frames) = (0.0f32, 0usize);
            if let Ok(mut buffer) = samples.try_lock() {
                for frame in data.chunks(channels) {
                    if buffer.len() >= limit {
                        break;
                    }
                    let mono = frame.iter().map(|s| s.to_sample::<f32>()).sum::<f32>()
                        / frame.len() as f32;
                    energy += mono * mono;
                    frames += 1;
                    buffer.push(sample_to_i16(mono));
                }
            }
            if frames > 0 {
                vad.observe((energy / frames as f32).sqrt(), &activity);
            }
        },
        move |_| {
            failed.store(true, Ordering::SeqCst);
        },
        None,
    )
}

pub fn start(
    root: &Path,
    level: impl Fn(f32) + Send + 'static,
    completed: impl FnOnce(String, Result<Option<PathBuf>, String>) + Send + 'static,
) -> Result<Recording, String> {
    let id = uuid::Uuid::new_v4().to_string();
    let filename = root.join(format!("recording-{id}.wav"));
    let (commands, received) = mpsc::channel();
    let (ready_tx, ready_rx) = mpsc::sync_channel(1);
    let task_id = id.clone();
    std::thread::spawn(move || {
        let run = || -> Result<Option<PathBuf>, String> {
            let device = cpal::default_host()
                .default_input_device()
                .ok_or("microphone_unavailable")?;
            let supported = device
                .default_input_config()
                .map_err(|_| "microphone_unavailable")?;
            let config: cpal::StreamConfig = supported.clone().into();
            let samples = Arc::new(Mutex::new(Vec::with_capacity(
                config.sample_rate.0 as usize * 30,
            )));
            let failed = Arc::new(AtomicBool::new(false));
            let activity = Arc::new(Activity::default());
            let stream = match supported.sample_format() {
                cpal::SampleFormat::F32 => input::<f32>(
                    &device,
                    &config,
                    samples.clone(),
                    failed.clone(),
                    activity.clone(),
                ),
                cpal::SampleFormat::I16 => input::<i16>(
                    &device,
                    &config,
                    samples.clone(),
                    failed.clone(),
                    activity.clone(),
                ),
                cpal::SampleFormat::U16 => input::<u16>(
                    &device,
                    &config,
                    samples.clone(),
                    failed.clone(),
                    activity.clone(),
                ),
                cpal::SampleFormat::I32 => input::<i32>(
                    &device,
                    &config,
                    samples.clone(),
                    failed.clone(),
                    activity.clone(),
                ),
                _ => return Err("microphone_format".into()),
            }
            .map_err(|_| "microphone_unavailable")?;
            stream.play().map_err(|_| "microphone_unavailable")?;
            let _ = ready_tx.send(Ok(()));
            let started = Instant::now();
            let mut hands_free = false;
            let save = loop {
                if failed.load(Ordering::SeqCst) {
                    return Err("microphone_disconnected".into());
                }
                let elapsed = started.elapsed();
                if elapsed >= Duration::from_secs(30) {
                    break true;
                }
                if hands_free {
                    let last_voice =
                        Duration::from_millis(activity.last_voice_ms.load(Ordering::Relaxed));
                    match should_auto_stop(
                        elapsed,
                        activity.heard.load(Ordering::Relaxed),
                        last_voice,
                    ) {
                        Some(true) => break true,
                        Some(false) => return Err("no_speech".into()),
                        None => {}
                    }
                }
                level(f32::from_bits(activity.level.load(Ordering::Relaxed)));
                match received.recv_timeout(Duration::from_millis(50)) {
                    Ok(Command::Finish) => break true,
                    Ok(Command::Discard) | Err(mpsc::RecvTimeoutError::Disconnected) => {
                        break false
                    }
                    Ok(Command::HandsFree) => hands_free = true,
                    Err(_) => {}
                }
            };
            let duration = started.elapsed();
            drop(stream);
            if !save {
                return Ok(None);
            }
            if duration < MIN_RECORDING {
                return Err("recording_too_short".into());
            }
            let data = samples.lock().map_err(|_| "audio_failed")?;
            let spec = hound::WavSpec {
                channels: 1,
                sample_rate: config.sample_rate.0,
                bits_per_sample: 16,
                sample_format: hound::SampleFormat::Int,
            };
            let mut writer =
                hound::WavWriter::create(&filename, spec).map_err(|_| "audio_failed")?;
            for sample in data.iter() {
                writer.write_sample(*sample).map_err(|_| "audio_failed")?;
            }
            writer.finalize().map_err(|_| "audio_failed")?;
            Ok(Some(filename.clone()))
        };
        let result = run();
        if let Err(error) = &result {
            let _ = ready_tx.try_send(Err(error.clone()));
            let _ = std::fs::remove_file(&filename);
        }
        completed(task_id, result);
    });
    match ready_rx.recv_timeout(Duration::from_secs(30)) {
        Ok(Ok(())) => Ok(Recording { id, commands }),
        Ok(Err(e)) => Err(e),
        Err(_) => {
            let _ = commands.send(Command::Discard);
            Err("microphone_unavailable".into())
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn clamps_samples() {
        assert_eq!(sample_to_i16(2.0), 32767);
        assert_eq!(sample_to_i16(-2.0), -32767);
        assert_eq!(sample_to_i16(0.0), 0);
    }
    #[test]
    fn auto_stops_after_silence_following_speech() {
        let ms = Duration::from_millis;
        assert_eq!(should_auto_stop(ms(2000), true, ms(1500)), None);
        assert_eq!(should_auto_stop(ms(2700), true, ms(1500)), Some(true));
        assert_eq!(should_auto_stop(ms(5000), false, ms(0)), None);
        assert_eq!(should_auto_stop(ms(8000), false, ms(0)), Some(false));
    }
    #[test]
    fn noise_floor_adapts_but_speech_still_registers() {
        let activity = Activity::default();
        let mut vad = Vad::new();
        for _ in 0..200 {
            vad.observe(0.01, &activity);
        }
        assert!(!activity.heard.load(Ordering::Relaxed));
        vad.observe(0.2, &activity);
        assert!(activity.heard.load(Ordering::Relaxed));
    }
}
