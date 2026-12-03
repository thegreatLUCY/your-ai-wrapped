// Frame-perfect MP4 export in the browser: render each frame, encode H.264 with
// WebCodecs, mix audio offline, encode AAC, mux with Mediabunny. Nothing is uploaded.
import { Output, Mp4OutputFormat, BufferTarget, CanvasSource, AudioBufferSource, QUALITY_HIGH, canEncodeVideo, canEncodeAudio } from '../vendor/mediabunny.min.mjs';

export async function exportSupport() {
  if (typeof VideoEncoder === 'undefined') return { ok: false, reason: 'This browser cannot encode video. Use Chrome, Edge or Safari 26+.' };
  const v = await canEncodeVideo('avc', { width: 1080, height: 1920 });
  const a = await canEncodeAudio('aac');
  if (!v) return { ok: false, reason: 'H.264 encoding is not available here. Use Chrome, Edge or Safari 26+.' };
  return { ok: true, audio: a };
}

export async function exportMp4({ renderer, audio, canvas, fps = 30, withCursor = true, onProgress = () => {}, signal }) {
  const support = await exportSupport();
  if (!support.ok) throw new Error(support.reason);
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target: new BufferTarget() });
  const video = new CanvasSource(canvas, { codec: 'avc', bitrate: 6e6, keyFrameInterval: 2 });
  output.addVideoTrack(video, { frameRate: fps });
  let audioSrc = null;
  if (support.audio && audio) { audioSrc = new AudioBufferSource({ codec: 'aac', bitrate: 192e3 }); output.addAudioTrack(audioSrc); }
  await output.start();

  if (audioSrc) {
    onProgress(0, 'Mixing sound');
    const buf = await audio.renderOffline(renderer.total, renderer.cues());
    await audioSrc.add(buf);
    audioSrc.close();
  }
  const frames = Math.ceil(renderer.total * fps), dt = 1 / fps;
  for (let f = 0; f < frames; f++) {
    if (signal?.aborted) { await output.cancel(); throw new Error('cancelled'); }
    const t = f * dt;
    const input = withCursor ? renderer.scripted(t) : {};
    renderer.frame(t, { ...input, fps });
    await video.add(t, dt);
    if (f % 10 === 0) { onProgress(f / frames, 'Rendering'); await new Promise((r) => setTimeout(r, 0)); }
  }
  video.close();
  await output.finalize();
  onProgress(1, 'Done');
  return new Blob([output.target.buffer], { type: 'video/mp4' });
}
