import { CONFIG } from "./config.js";

let stream;
let preview;

function getPreview() {
  if (!preview) {
    preview = document.createElement("video");
    preview.className = "camera-preview";
    preview.autoplay = true;
    preview.playsInline = true;
    preview.muted = true;
    preview.hidden = true;
  }
  return preview;
}

function videoTrack() {
  return stream?.getVideoTracks()[0];
}

export async function openCamera() {
  const activeTrack = videoTrack();
  if (activeTrack && activeTrack.readyState === "live") {
    const video = getPreview();
    video.hidden = false;
    const gates = document.getElementById("gates");
    if (video.nextElementSibling !== gates) {
      gates.before(video);
    }
    return;
  }

  await closeCamera();
  stream = await navigator.mediaDevices.getUserMedia({
    video: {
      facingMode: { ideal: "environment" },
      width: { ideal: 1280 },
      height: { ideal: 720 }
    },
    audio: false
  });

  const video = getPreview();
  video.srcObject = stream;
  video.hidden = false;
  document.getElementById("gates").before(video);
  await video.play();
  await new Promise((resolve) => window.setTimeout(resolve, CONFIG.cameraWarmupMs));
}

export async function captureFrames(n, gapMs) {
  const video = getPreview();
  if (!stream || video.videoWidth === 0 || video.videoHeight === 0) {
    throw new Error();
  }

  const frames = [];
  for (let index = 0; index < n; index += 1) {
    const frame = document.createElement("canvas");
    frame.width = video.videoWidth;
    frame.height = video.videoHeight;
    frame.getContext("2d").drawImage(video, 0, 0, frame.width, frame.height);
    frames.push(frame);
    if (index + 1 < n) {
      await new Promise((resolve) => window.setTimeout(resolve, gapMs));
    }
  }
  return frames;
}

export async function frameFromFile(file) {
  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
    const frame = document.createElement("canvas");
    frame.width = bitmap.width;
    frame.height = bitmap.height;
    frame.getContext("2d").drawImage(bitmap, 0, 0);
    return frame;
  } catch (error) {
    console.error(error);
    throw error;
  } finally {
    bitmap?.close();
  }
}

export async function closeCamera() {
  if (stream) {
    for (const track of stream.getTracks()) {
      track.stop();
    }
    stream = undefined;
  }
  if (preview) {
    preview.pause();
    preview.srcObject = null;
    preview.hidden = true;
  }
}

export async function setTorch(on) {
  const track = videoTrack();
  if (!track || !torchSupported()) {
    throw new Error();
  }
  await track.applyConstraints({ advanced: [{ torch: on }] });
}

export function torchSupported() {
  const track = videoTrack();
  return Boolean(track && typeof track.getCapabilities === "function" && track.getCapabilities().torch);
}
