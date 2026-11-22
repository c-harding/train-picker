import { state } from './state';
import { renderer } from './scene';
import { cameraView, DRIVER_LEAN_TIME, driverLean, flight, frameCamera, setFlight, setInStationView, setLeanBackThen, setOnFlightLanded, setUserMovedCamera } from './camera';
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
const recordBtn = document.getElementById('record') as HTMLButtonElement;
const cancelRecordBtn = document.getElementById('record-cancel') as HTMLButtonElement;

function startRecording(): void {
  if (recording) return;
  const types = ['video/mp4;codecs=avc1', 'video/webm;codecs=vp9', 'video/webm'];
  const mimeType = types.find((t) => MediaRecorder.isTypeSupported(t));
  const rec = new MediaRecorder(renderer.domElement.captureStream(60), {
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
  setLeanBackThen(null);
  state.winner = null;
  refreshStations();
  hideBanner();
  setInStationView(false);
  setUserMovedCamera(false);
  setFlight(null);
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
    const stop = () => setTimeout(stopRecording, 1000 + (cameraView === 'driver' ? (1 - driverLean) * DRIVER_LEAN_TIME * 1000 : 0));
    if (!flight) stop();
    else
      setOnFlightLanded(() => {
        setOnFlightLanded(null);
        stop();
      });
  },
  nowhereToGo: stopRecording,
});

recordBtn.addEventListener('click', startRecording);
cancelRecordBtn.addEventListener('click', cancelRecording);
