// Video introductions on proposals (20261202130000_video_introductions.sql).
// The client sets jobs.video_intro to off, welcome or required. The
// freelancer records up to two minutes in the browser (or uploads a file)
// while writing a proposal; the client watches it on the proposal review.

export const VIDEO_INTRO_MODES = [
  ['off', 'Off'],
  ['welcome', 'Welcome: invite a short video'],
  ['required', 'Required: no proposal without a video'],
];
export const MAX_VIDEO_SECONDS = 120;
export const MAX_VIDEO_BYTES = 200 * 1024 * 1024;
const TYPES = { 'video/webm': 'webm', 'video/mp4': 'mp4', 'video/quicktime': 'mov' };

export const videoIntroMode = (job) => (['welcome', 'required'].includes(job?.video_intro) ? job.video_intro : 'off');

/** The line shown on the task post and the proposal form. */
export function videoIntroNote(mode) {
  if (mode === 'required') return 'This client asks every applicant for a short video introduction (up to 2 minutes).';
  if (mode === 'welcome') return 'This client welcomes a short video introduction (up to 2 minutes).';
  return '';
}

export const clockLabel = (seconds) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

/** Base content type of a recording or file, or '' when it isn't a supported video. */
export function videoType(type) {
  const base = String(type || '').split(';')[0].trim().toLowerCase();
  return TYPES[base] ? base : '';
}

/** Why a chosen file can't be used, or ''. */
export function videoFileProblem(file, seconds) {
  if (!file) return 'Choose a video file.';
  if (!videoType(file.type)) return 'Use an MP4, MOV or WebM video.';
  if (file.size > MAX_VIDEO_BYTES) return 'That video is larger than 200 MB. Record a shorter one.';
  if (Number.isFinite(seconds) && seconds > MAX_VIDEO_SECONDS + 2) return 'Keep the video to 2 minutes or less.';
  return '';
}

/** The task-editor setting. */
export function videoIntroEditorMarkup(mode, esc, number = '07') {
  const options = VIDEO_INTRO_MODES.map(([value, label]) => `<option value="${value}" ${value === mode ? 'selected' : ''}>${esc(label)}</option>`).join('');
  return `<header><span>${esc(number)}</span><div><h2>Video introduction</h2><p>Ask applicants for a short video so you can see and hear them before you shortlist. Freelancers record it in the browser, up to 2 minutes.</p></div></header><div class="editor-grid"><label class="job-field"><span>Video from applicants</span><select id="wj-video-intro">${options}</select></label></div>`;
}

/** The recorder block inside the proposal form. */
export function proposalVideoMarkup({ mode, hasVideo = false, esc }) {
  const note = videoIntroNote(mode) || 'Optional: add a short video introduction (up to 2 minutes). Clients see you before they read.';
  return `<section class="pv-block${mode === 'required' ? ' is-required' : ''}" id="pv-block" aria-label="Video introduction"><header><span>Video introduction${mode === 'required' ? ' · required' : ' · optional'}</span><p>${esc(note)}</p></header><div class="pv-stage"><video id="pv-preview" playsinline ${hasVideo ? 'controls' : 'muted'} hidden></video><div class="pv-empty" id="pv-empty"${hasVideo ? ' hidden' : ''}><strong>No video yet</strong><small>Say who you are, why you fit this task and how you'd approach it.</small></div><span class="pv-timer" id="pv-timer" hidden>0:00 / 2:00</span></div><div class="pv-actions"><button type="button" class="btn btn-dark" id="pv-record">Record video</button><button type="button" class="btn btn-outline" id="pv-stop" hidden>Stop</button><button type="button" class="btn btn-outline" id="pv-upload">Upload a video</button><input type="file" id="pv-file" accept="video/mp4,video/quicktime,video/webm" hidden><button type="button" class="text-button" id="pv-remove"${hasVideo ? '' : ' hidden'}>Remove video</button></div><p class="pv-status" id="pv-status" role="status" aria-live="polite"></p></section>`;
}

/** The player on the proposal review. */
export function proposalVideoPlayerMarkup(proposal, esc) {
  if (!proposal?.video_path) return '';
  return `<section class="pv-review"><h2>Video introduction</h2><video controls playsinline preload="metadata" data-proposal-video="${esc(proposal.video_path)}"></video><small>${esc(clockLabel(Number(proposal.video_duration_seconds) || 0))} · recorded for this task</small></section>`;
}

/** Loads signed URLs into the review players on the page. */
export async function loadProposalVideos(supabase, root = document) {
  for (const player of root.querySelectorAll('[data-proposal-video]')) {
    const signed = await supabase.storage.from('proposal-videos').createSignedUrl(player.dataset.proposalVideo, 3600);
    if (signed.data?.signedUrl) player.src = signed.data.signedUrl;
    else player.insertAdjacentHTML('afterend', '<p class="pv-status">The video could not be loaded.</p>');
  }
}

function pickRecorderType() {
  const recorder = globalThis.MediaRecorder;
  if (!recorder?.isTypeSupported) return '';
  return ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4'].find((type) => recorder.isTypeSupported(type)) || '';
}

function readDuration(blob) {
  return new Promise((resolve) => {
    const probe = document.createElement('video');
    probe.preload = 'metadata';
    probe.onloadedmetadata = () => { const value = probe.duration; URL.revokeObjectURL(probe.src); resolve(Number.isFinite(value) ? value : NaN); };
    probe.onerror = () => resolve(NaN);
    probe.src = URL.createObjectURL(blob);
  });
}

/**
 * Wires the recorder. Returns { hasVideo(), stop(), save() }: save() uploads a
 * new video and resolves to the proposal columns to write (or null for "no change").
 */
export function bindProposalVideo({ supabase, job, user, proposal }) {
  const $ = (id) => document.getElementById(id);
  const preview = $('pv-preview'), empty = $('pv-empty'), timer = $('pv-timer'), status = $('pv-status');
  const recordButton = $('pv-record'), stopButton = $('pv-stop'), fileInput = $('pv-file'), removeButton = $('pv-remove');
  if (!preview) return null;
  let existing = proposal?.video_path ? { path: proposal.video_path } : null;
  let pending = null; // { blob, type, seconds }
  let removed = false;
  let stream = null, recorder = null, chunks = [], started = 0, tick = null, objectUrl = null;
  const say = (text) => { status.textContent = text; };
  const show = (url, { live = false } = {}) => {
    empty.hidden = true; preview.hidden = false;
    preview.controls = !live; preview.muted = live;
    if (live) { preview.srcObject = stream; preview.play().catch(() => {}); }
    else { preview.srcObject = null; preview.src = url; }
  };
  const clearLive = () => { stream?.getTracks().forEach((track) => track.stop()); stream = null; clearInterval(tick); timer.hidden = true; };
  const setPending = (blob, type, seconds) => {
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    objectUrl = URL.createObjectURL(blob);
    pending = { blob, type, seconds: Math.max(1, Math.round(seconds)) };
    removed = false;
    show(objectUrl);
    removeButton.hidden = false;
    recordButton.textContent = 'Record again';
  };

  if (existing) {
    supabase.storage.from('proposal-videos').createSignedUrl(existing.path, 3600).then((signed) => { if (signed.data?.signedUrl && !pending) show(signed.data.signedUrl); });
    recordButton.textContent = 'Record again';
  }

  recordButton.onclick = async () => {
    const type = pickRecorderType();
    if (!navigator.mediaDevices?.getUserMedia || !type) { say('Recording isn’t available in this browser. Upload a video instead.'); return; }
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 } }, audio: true });
    } catch {
      say('Allow camera and microphone access to record, or upload a video instead.');
      return;
    }
    chunks = [];
    recorder = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 1_500_000 });
    recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
    recorder.onstop = () => {
      const seconds = (Date.now() - started) / 1000;
      clearLive();
      const blob = new Blob(chunks, { type: videoType(type) });
      setPending(blob, videoType(type), seconds);
      recordButton.hidden = false; stopButton.hidden = true;
      say(`Recorded ${clockLabel(seconds)}. Watch it back, record again, or save your proposal to keep it.`);
    };
    show('', { live: true });
    recorder.start(1000);
    started = Date.now();
    timer.hidden = false;
    timer.textContent = `0:00 / ${clockLabel(MAX_VIDEO_SECONDS)}`;
    tick = setInterval(() => {
      const seconds = (Date.now() - started) / 1000;
      timer.textContent = `${clockLabel(seconds)} / ${clockLabel(MAX_VIDEO_SECONDS)}`;
      if (seconds >= MAX_VIDEO_SECONDS && recorder.state === 'recording') recorder.stop();
    }, 250);
    recordButton.hidden = true; stopButton.hidden = false;
    say('Recording… press Stop when you’re done.');
  };
  stopButton.onclick = () => { if (recorder?.state === 'recording') recorder.stop(); };

  $('pv-upload').onclick = () => fileInput.click();
  fileInput.onchange = async () => {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (!file) return;
    const seconds = await readDuration(file);
    const problem = videoFileProblem(file, seconds);
    if (problem) { say(problem); return; }
    setPending(file, videoType(file.type), Number.isFinite(seconds) ? seconds : MAX_VIDEO_SECONDS);
    say(`Added ${file.name}. Save your proposal to keep it.`);
  };

  removeButton.onclick = () => {
    pending = null; removed = Boolean(existing);
    preview.hidden = true; preview.removeAttribute('src'); empty.hidden = false;
    removeButton.hidden = true; recordButton.textContent = 'Record video';
    say(existing ? 'The video will be removed when you save.' : '');
  };

  return {
    hasVideo: () => Boolean(pending || (existing && !removed)),
    stop: () => { if (recorder?.state === 'recording') recorder.stop(); clearLive(); },
    async save() {
      if (pending) {
        if (pending.blob.size > MAX_VIDEO_BYTES) throw new Error('That video is larger than 200 MB. Record a shorter one.');
        const path = `${job.id}/${user.id}/${crypto.randomUUID()}.${TYPES[pending.type]}`;
        say('Uploading your video…');
        const upload = await supabase.storage.from('proposal-videos').upload(path, pending.blob, { contentType: pending.type, upsert: false });
        if (upload.error) throw new Error('Your video could not be uploaded. Check your connection and try again.');
        const old = existing?.path;
        const columns = { video_path: path, video_duration_seconds: Math.min(MAX_VIDEO_SECONDS, pending.seconds), video_content_type: pending.type, video_size_bytes: pending.blob.size };
        existing = { path }; pending = null; removed = false;
        say('Video saved.');
        return { columns, replaced: old };
      }
      if (removed && existing) {
        const old = existing.path; existing = null; removed = false;
        return { columns: { video_path: null, video_duration_seconds: null, video_content_type: null, video_size_bytes: null }, replaced: old };
      }
      return null;
    },
    pendingInfo: () => pending,
  };
}
