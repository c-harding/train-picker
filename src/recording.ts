import { state } from './state';
import { renderer, REVERSED } from './scene';
import { frameCamera } from './camera';
import { view } from './cameraState';
import { driver, DRIVER_LEAN_TIME, setDriverLook } from './firstPerson';
import { refreshStations } from './stations';
import { placeTrain, train } from './trains/train';
import { hideBanner, pickBtn } from './hud';
import { pick, setQueuedTrip, setRunListener, startOpeningRun } from './trip';

// ---------------------------------------------------------------------------
// Recording a clip: back to the tunnel, out to the home station, a second's
// stop, off to a random station, and a second after the camera has landed there
// the recording stops and downloads (the 3D view only, recorded natively).
// ---------------------------------------------------------------------------

export let recording: { rec: MediaRecorder; chunks: Blob[] } | null = null;
/**
 * (?reverse) What's recorded: the canvas is only shown flipped (see REVERSED), so each frame is
 * copied flipped onto this one, which is recorded instead.
 */
const mirror = REVERSED ? document.createElement('canvas') : null;
/** Called after each frame is drawn (while its pixels are still there to copy). */
export function recordFrame(): void {
  if (!recording || !mirror) return;
  const src = renderer.domElement;
  if (mirror.width !== src.width || mirror.height !== src.height) [mirror.width, mirror.height] = [src.width, src.height];
  const g = mirror.getContext('2d')!;
  g.setTransform(-1, 0, 0, 1, src.width, 0);
  g.drawImage(src, 0, 0);
}
const recordBtn = document.getElementById('record') as HTMLButtonElement;
const cancelRecordBtn = document.getElementById('record-cancel') as HTMLButtonElement;

function startRecording(): void {
  if (recording) return;
  const types = ['video/mp4;codecs=avc1', 'video/webm;codecs=vp9', 'video/webm'];
  const mimeType = types.find((t) => MediaRecorder.isTypeSupported(t));
  if (mirror) [mirror.width, mirror.height] = [renderer.domElement.width, renderer.domElement.height];
  const rec = new MediaRecorder((mirror ?? renderer.domElement).captureStream(60), {
    ...(mimeType ? { mimeType } : {}),
    videoBitsPerSecond: 10_000_000,
  });
  const chunks: Blob[] = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  rec.onstop = () => {
    if (rec === cancelledRec) return; // cancelled: nothing to save
    const type = rec.mimeType || 'video/webm';
    const url = URL.createObjectURL(new Blob(chunks, { type }));
    const ext = type.includes('mp4') ? 'mp4' : 'webm';
    Object.assign(document.createElement('a'), { href: url, download: `train.${ext}` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };
  recording = { rec, chunks };
  recordBtn.disabled = true;
  cancelRecordBtn.hidden = false;
  pickBtn.disabled = true;
  // Back to the start: the train in the tunnel, no one picked, the overview
  setQueuedTrip(null);
  driver.leanBackThen = null;
  // (the driver, if leaning out at a station, back in at once and looking straight ahead)
  driver.lean = 0;
  setDriverLook(null);
  state.winner = null;
  refreshStations();
  hideBanner();
  view.inStation = false;
  view.userMoved = false;
  view.flight = null;
  frameCamera();
  startOpeningRun();
  placeTrain(train);
  rec.start();
}

function stopRecording(): void {
  if (!recording) return;
  recording.rec.stop();
  recording = null;
  recordBtn.disabled = false;
  pickBtn.disabled = false;
  cancelRecordBtn.hidden = true;
}

/** The recorder last cancelled (its clip is thrown away, not saved). */
let cancelledRec: MediaRecorder | null = null;
/** Stop recording without saving; the train carries on as it is. */
function cancelRecording(): void {
  if (!recording) return;
  cancelledRec = recording.rec;
  stopRecording();
}

setRunListener({
  home: () => {
    if (!recording) return false;
    // Stand at the home station for a second, then set off for the draw
    pickBtn.disabled = true;
    setTimeout(() => {
      pickBtn.disabled = false;
      pick();
      pickBtn.disabled = true;
    }, 1000);
    return true;
  },
  arrived: () => {
    if (!recording) return;
    // A second after the camera has landed (in the driver's view, after leaning out), stop recording
    const stop = () => setTimeout(stopRecording, 1000 + (view.mode === 'driver' ? (1 - driver.lean) * DRIVER_LEAN_TIME * 1000 : 0));
    if (!view.flight) stop();
    else
      view.onFlightLanded = () => {
        view.onFlightLanded = null;
        stop();
      };
  },
  nowhereToGo: stopRecording,
});

recordBtn.addEventListener('click', startRecording);
cancelRecordBtn.addEventListener('click', cancelRecording);
