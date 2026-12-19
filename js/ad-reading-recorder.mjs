import { MAX_READING_BYTES, MAX_READING_SECONDS, VOICE_READING } from './ad-voice-guide.mjs';

/** The source stays in this modal's memory; only the two explicit provider actions send it. */
export function openReadingRecorder({ label, line, narrator, hasVoice, sample = false, send }) {
  const dialog = document.createElement('dialog');
  dialog.className = 'ad-studio ads-mic';
  dialog.setAttribute('aria-label', 'Record a reading');
  dialog.innerHTML = `<section class="ads-card">
    <h3>🎙️ Record a reading</h3><strong data-label></strong><blockquote data-line></blockquote>
    <details><summary>Need a longer accent sample?</summary><p>For a reusable voice, aim for 1–2 minutes. Read this passage in the same accent and pace, without music. Use a short beat-only read for Re-voice.</p><p class="ads-reading-script" data-passage></p></details>
    <div class="ads-row"><button type="button" class="ads-btn" data-record>Record</button>
      <button type="button" class="ads-btn" data-stop disabled>Stop</button></div>
    <div data-source hidden><strong>Your reading · local preview</strong><audio data-local controls></audio></div>
    <div data-result hidden><strong>Re-voiced beat</strong><audio data-take controls></audio></div>
    <p class="ads-meta">Record only your own voice. Re-voice sends this reading to ElevenLabs for this beat. Lock creates a reusable ElevenLabs voice from the original reading. Neither publishes your mic sample to IPFS.</p>
    <div class="ads-row"><button type="button" class="ads-btn" data-revoice disabled>Re-voice this reading</button>
      <button type="button" class="ads-btn" data-lock disabled>Lock my reading for this ad</button>
      <button type="button" class="ads-btn ads-ghost" data-close-recorder>Close</button></div>
    <p data-message role="status"></p></section>`;
  const $ = sel => dialog.querySelector(sel);
  $('[data-label]').textContent = `${label} · ${narrator}`;
  $('[data-line]').textContent = line;
  $('[data-passage]').textContent = VOICE_READING;
  if (sample) {
    $('details').hidden = $('[data-revoice]').hidden = true;
    $('.ads-meta').textContent = 'Record only your own voice. Listen locally first. Lock sends this sample to ElevenLabs to create a reusable voice. It is not published to IPFS.';
  }
  document.body.append(dialog);
  let stream, recorder, timer, url, clip, requestId, waiting = false, sending = false, closed = false, locked = false;
  const message = text => { $('[data-message]').textContent = text; };
  const controls = () => {
    $('[data-record]').disabled = waiting || !!recorder || sending;
    $('[data-stop]').disabled = recorder?.state !== 'recording';
    $('[data-revoice]').disabled = !hasVoice || !clip || !!recorder || waiting || sending;
    $('[data-lock]').disabled = !clip || !!recorder || waiting || sending || locked;
    $('[data-close-recorder]').disabled = sending;
  };
  const release = () => { clearTimeout(timer); stream?.getTracks().forEach(t => t.stop()); stream = null; };
  const stop = () => {
    if (recorder?.state === 'recording') recorder.stop();
    release();
    controls();
  };
  const close = () => {
    if (closed) return;
    closed = true;
    stop();
    if (url) URL.revokeObjectURL(url);
    clip = null;
    window.removeEventListener('pagehide', close);
    dialog.close();
    dialog.remove();
  };
  $('[data-close-recorder]').onclick = close;
  dialog.oncancel = event => { event.preventDefault(); if (!sending) close(); };
  window.addEventListener('pagehide', close);
  $('[data-stop]').onclick = stop;
  $('[data-record]').onclick = async () => {
    waiting = true;
    controls();
    try {
      if (!navigator.mediaDevices?.getUserMedia || !globalThis.MediaRecorder) throw new Error('Mic recording needs a secure browser with microphone support. Upload an existing take instead.');
      message('Allow microphone access in your browser.');
      const acquired = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      if (closed) { acquired.getTracks().forEach(t => t.stop()); return; }
      stream = acquired;
      const type = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus'].find(t => MediaRecorder.isTypeSupported(t));
      if (!type) throw new Error('This browser cannot record a supported audio format. Upload an existing take instead.');
      const capture = new MediaRecorder(stream, { mimeType: type, audioBitsPerSecond: 128000 });
      recorder = capture;
      const chunks = [];
      let bytes = 0, failure = '';
      capture.ondataavailable = ({ data }) => {
        bytes += data.size;
        if (bytes > MAX_READING_BYTES) { failure = 'Reading exceeded 4 MB. Record a shorter sample.'; stop(); }
        else if (data.size) chunks.push(data);
      };
      capture.onerror = event => { failure = event.error?.message || 'Microphone recording failed.'; stop(); message(failure); };
      capture.onstop = () => {
        release();
        recorder = null;
        if (closed) return;
        if (!failure && bytes) {
          if (url) URL.revokeObjectURL(url);
          clip = new Blob(chunks, { type: capture.mimeType.split(';')[0] });
          requestId = crypto.randomUUID();
          locked = false;
          url = URL.createObjectURL(clip);
          $('[data-local]').src = url;
          $('[data-source]').hidden = false;
          $('[data-result]').hidden = true;
          $('[data-record]').textContent = 'Record again';
          message('Listen first. Nothing has been sent yet.');
        } else message(failure || 'The microphone returned no audio. Try recording again.');
        controls();
      };
      capture.start(1000);
      timer = setTimeout(stop, MAX_READING_SECONDS * 1000);
      message('Recording on this device. Press Stop when finished (2-minute limit).');
    } catch (error) {
      recorder = null;
      release();
      message(error.name === 'NotAllowedError' ? 'Microphone access was not granted. Allow it in your browser or upload an existing take.' : error.message);
    } finally { waiting = false; controls(); }
  };
  const submit = async action => {
    sending = true;
    controls();
    try {
      message(action === 'lock-reading' ? 'Creating your reusable voice in ElevenLabs…' : 'Re-voicing just this beat…');
      const result = await send(action, clip, requestId);
      if (closed) return;
      if (action === 'lock-reading') {
        locked = true;
        message(result.pending ? 'Voice saved. Verify it in ElevenLabs before generating any lines.' :
          'Voice locked. Hear one beat or a test line in Voice before voicing the rest.');
      } else {
        $('[data-take]').src = result.url;
        $('[data-result]').hidden = false;
        message('Listen to the re-voiced beat. Lock uses your original reading as the reference for new lines.');
      }
    } catch (error) { message(error.message); }
    finally { sending = false; controls(); }
  };
  $('[data-revoice]').onclick = () => void submit('revoice-reading');
  $('[data-lock]').onclick = () => void submit('lock-reading');
  message(sample ? 'Read in a quiet room at your natural pace. Aim for 1–2 minutes.' :
    hasVoice ? 'Read the line in the accent and pace you want.' : 'Record and lock a reading, or choose a voice first to use Re-voice.');
  dialog.showModal();
  return close;
}
