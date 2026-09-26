use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use std::{
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc, Arc, Mutex,
    },
    time::{Duration, Instant},
};

pub struct Recording {
    pub id: String,
    pub stop: mpsc::Sender<bool>,
}
fn sample_to_i16(sample: f32) -> i16 {
    (sample.clamp(-1.0, 1.0) * i16::MAX as f32).round() as i16
}
fn input<T>(
    device: &cpal::Device,
    config: &cpal::StreamConfig,
    samples: Arc<Mutex<Vec<i16>>>,
    failed: Arc<AtomicBool>,
) -> Result<cpal::Stream, cpal::BuildStreamError>
where
    T: cpal::SizedSample + cpal::Sample,
    f32: cpal::FromSample<T>,
{
    let channels = config.channels as usize;
    let limit = config.sample_rate.0 as usize * 30;
    device.build_input_stream(
        config,
        move |data: &[T], _| {
            if let Ok(mut buffer) = samples.try_lock() {
                for frame in data.chunks(channels) {
                    if buffer.len() >= limit {
                        break;
                    }
                    let mono = frame.iter().map(|s| s.to_sample::<f32>()).sum::<f32>()
                        / frame.len() as f32;
                    buffer.push(sample_to_i16(mono));
                }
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
    completed: impl FnOnce(String, Result<Option<PathBuf>, String>) + Send + 'static,
) -> Result<Recording, String> {
    let id = uuid::Uuid::new_v4().to_string();
    let filename = root.join(format!("recording-{id}.wav"));
    let (stop, commands) = mpsc::channel();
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
            let stream = match supported.sample_format() {
                cpal::SampleFormat::F32 => {
                    input::<f32>(&device, &config, samples.clone(), failed.clone())
                }
                cpal::SampleFormat::I16 => {
                    input::<i16>(&device, &config, samples.clone(), failed.clone())
                }
                cpal::SampleFormat::U16 => {
                    input::<u16>(&device, &config, samples.clone(), failed.clone())
                }
                cpal::SampleFormat::I32 => {
                    input::<i32>(&device, &config, samples.clone(), failed.clone())
                }
                _ => return Err("microphone_format".into()),
            }
            .map_err(|_| "microphone_unavailable")?;
            stream.play().map_err(|_| "microphone_unavailable")?;
            let _ = ready_tx.send(Ok(()));
            let deadline = Instant::now() + Duration::from_secs(30);
            let save = loop {
                if failed.load(Ordering::SeqCst) {
                    return Err("microphone_disconnected".into());
                }
                if Instant::now() >= deadline {
                    break true;
                }
                match commands.recv_timeout(Duration::from_millis(50)) {
                    Ok(save) => break save,
                    Err(mpsc::RecvTimeoutError::Disconnected) => break false,
                    Err(_) => {}
                }
            };
            drop(stream);
            if !save {
                return Ok(None);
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
        Ok(Ok(())) => Ok(Recording { id, stop }),
        Ok(Err(e)) => Err(e),
        Err(_) => {
            let _ = stop.send(false);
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
}
