// --- DOM Elements ---
const chatForm = document.getElementById('chat-form');
const messageInput = document.getElementById('message-input');
const sendButton = document.getElementById('send-button');
const chatMessages = document.getElementById('chat-messages');
const loadingIndicator = document.getElementById('loading-indicator');
const loadingText = document.getElementById('loading-text');
const errorBanner = document.getElementById('error-banner');
const errorText = document.getElementById('error-text');
const closeErrorBtn = document.getElementById('close-error-btn');
const statusBadge = document.getElementById('status-badge');
const statusText = document.getElementById('status-text');

// Image Elements
const attachImageBtn = document.getElementById('attach-image-btn');
const imageInput = document.getElementById('image-input');
const imagePreviewBar = document.getElementById('image-preview-bar');
const imagePreviewImg = document.getElementById('image-preview-img');
const previewFilename = document.getElementById('preview-filename');
const previewFilesize = document.getElementById('preview-filesize');
const removeImageBtn = document.getElementById('remove-image-btn');

// Audio Elements (Step 3)
const attachAudioBtn = document.getElementById('attach-audio-btn');
const audioInput = document.getElementById('audio-input');
const audioPreviewBar = document.getElementById('audio-preview-bar');
const audioFilename = document.getElementById('audio-filename');
const audioFilesize = document.getElementById('audio-filesize');
const audioPreviewPlayer = document.getElementById('audio-preview-player');
const audioPreviewNote = document.getElementById('audio-preview-note');
const removeAudioBtn = document.getElementById('remove-audio-btn');

// Live Voice Recording Elements
const recordAudioBtn = document.getElementById('record-audio-btn');
const micIcon = document.getElementById('mic-icon');
const stopIcon = document.getElementById('stop-icon');
const recordingBar = document.getElementById('recording-bar');
const recordingTimer = document.getElementById('recording-timer');
const cancelRecordBtn = document.getElementById('cancel-record-btn');
const stopRecordBtn = document.getElementById('stop-record-btn');
const sendRecordBtn = document.getElementById('send-record-btn');

let selectedImageFile = null;
let selectedAudioFile = null;
let currentImagePreviewUrl = null;
let currentAudioPreviewUrl = null;

// Recorder state
let mediaRecorder = null;
let recordingStream = null;
let recordingChunks = [];
let recordingTimerId = null;
let recordingSeconds = 0;
let recordingAction = 'preview'; // 'preview', 'send', or 'cancel'
const MAX_RECORDING_SECONDS = 300; // 5-minute safety limit

function setAudioModeRadio(modeValue) {
  const radio = document.querySelector(`input[name="audio-mode"][value="${modeValue}"]`);
  if (radio) radio.checked = true;
}

function stageAudioFile(file, preferredMode = 'answer') {
  if (currentAudioPreviewUrl) {
    URL.revokeObjectURL(currentAudioPreviewUrl);
  }

  selectedAudioFile = file;
  currentAudioPreviewUrl = URL.createObjectURL(file);
  audioFilename.textContent = file.name;
  audioFilesize.textContent = formatFileSize(file.size);
  audioPreviewNote.classList.add('hidden');
  audioPreviewNote.textContent = '';
  audioPreviewPlayer.src = currentAudioPreviewUrl;
  audioPreviewPlayer.load();
  if (preferredMode) {
    setAudioModeRadio(preferredMode);
  }
  audioPreviewBar.classList.remove('hidden');
  messageInput.focus();
}

function formatFileSize(bytes) {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }
  return `${(bytes / 1024).toFixed(1)} KB`;
}

// --- 1. Check Server Status on Startup ---
async function checkServerStatus() {
  try {
    const res = await fetch('/api/status');
    if (!res.ok) throw new Error('Status endpoint returned an error');
    const data = await res.json();

    if (data.mode === 'live') {
      statusBadge.className = 'badge badge-live';
      statusText.textContent = 'Gemini AI Connected';
    } else {
      statusBadge.className = 'badge badge-mock';
      statusText.textContent = 'Mock Mode (UI Testing)';
    }
  } catch (err) {
    statusBadge.className = 'badge badge-connecting';
    statusText.textContent = 'Server Offline';
    console.warn('Could not connect to /api/status:', err);
  }
}

checkServerStatus();

// --- 2. Error Banner Helpers ---
function showError(msg) {
  errorText.textContent = msg;
  errorBanner.classList.remove('hidden');
}

function hideError() {
  errorBanner.classList.add('hidden');
}

closeErrorBtn.addEventListener('click', hideError);

// --- 3. Image Selection & Validation ---
attachImageBtn.addEventListener('click', () => {
  imageInput.click();
});

imageInput.addEventListener('change', (e) => {
  const file = e.target.files[0];
  if (!file) return;

  hideError();

  // Allowed formats
  const allowedTypes = ['image/png', 'image/jpeg', 'image/jpg', 'image/webp'];
  const hasExt = Boolean(file.name.match(/\.(png|jpe?g|webp)$/i));

  if (!allowedTypes.includes(file.type) && !hasExt) {
    showError('Unsupported format. Please select a PNG, JPG, or WEBP image.');
    imageInput.value = '';
    return;
  }

  // 15MB limit
  if (file.size > 15 * 1024 * 1024) {
    showError('Image is too large. Maximum size is 15 MB.');
    imageInput.value = '';
    return;
  }

  if (currentImagePreviewUrl) {
    URL.revokeObjectURL(currentImagePreviewUrl);
  }

  selectedImageFile = file;
  currentImagePreviewUrl = URL.createObjectURL(file);
  previewFilename.textContent = file.name;
  previewFilesize.textContent = formatFileSize(file.size);
  imagePreviewImg.src = currentImagePreviewUrl;
  imagePreviewBar.classList.remove('hidden');

  messageInput.focus();
});

function clearImageSelection() {
  selectedImageFile = null;
  imageInput.value = '';
  imagePreviewBar.classList.add('hidden');
  imagePreviewImg.removeAttribute('src');
  if (currentImagePreviewUrl) {
    URL.revokeObjectURL(currentImagePreviewUrl);
    currentImagePreviewUrl = null;
  }
}

removeImageBtn.addEventListener('click', clearImageSelection);

// --- 4. Audio Selection & Validation (Step 3) ---
attachAudioBtn.addEventListener('click', () => {
  audioInput.click();
});

// Show a non-blocking note if the browser cannot decode the audio locally for preview
audioPreviewPlayer.addEventListener('error', () => {
  if (!selectedAudioFile) return;
  audioPreviewNote.textContent = 'Preview playback is not supported for this audio codec in your browser, but you can still send it for AI transcription or summarization.';
  audioPreviewNote.classList.remove('hidden');
});

audioPreviewPlayer.addEventListener('loadedmetadata', () => {
  audioPreviewNote.classList.add('hidden');
  audioPreviewNote.textContent = '';
});

audioInput.addEventListener('change', (e) => {
  const file = e.target.files[0];
  if (!file) return;

  hideError();

  // Validate audio formats: mp3, wav, m4a, mp4, aac, ogg, opus, webm, flac, aiff
  const cleanMime = (file.type || '').split(';')[0].trim().toLowerCase();
  const isAudioType = cleanMime.startsWith('audio/') || cleanMime === 'application/ogg';
  const hasAudioExt = Boolean(file.name.match(/\.(mp3|wav|m4a|mp4|aac|ogg|opus|webm|flac|aiff?)$/i));

  if (!isAudioType && !hasAudioExt) {
    showError('Unsupported audio format. Supported files: MP3, WAV, M4A, MP4, AAC, OGG, OPUS, WEBM, FLAC, and AIFF.');
    audioInput.value = '';
    return;
  }

  // Max size: 15MB
  if (file.size === 0) {
    showError('The selected audio file is empty. Please choose a valid recording.');
    audioInput.value = '';
    return;
  }

  if (file.size > 15 * 1024 * 1024) {
    showError('Audio file is too large. Maximum size is 15 MB.');
    audioInput.value = '';
    return;
  }

  stageAudioFile(file, 'answer');
});

function clearAudioSelection() {
  selectedAudioFile = null;
  audioInput.value = '';
  audioPreviewPlayer.pause();
  audioPreviewPlayer.removeAttribute('src');
  audioPreviewPlayer.load();
  audioPreviewNote.classList.add('hidden');
  audioPreviewNote.textContent = '';
  audioPreviewBar.classList.add('hidden');
  if (currentAudioPreviewUrl) {
    URL.revokeObjectURL(currentAudioPreviewUrl);
    currentAudioPreviewUrl = null;
  }
}

removeAudioBtn.addEventListener('click', clearAudioSelection);

// --- 4b. Live Voice Recording (Record & Ask) ---
function getPreferredRecorderMimeType() {
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
    'audio/ogg'
  ];
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return '';
  }
  return candidates.find((type) => MediaRecorder.isTypeSupported(type)) || '';
}

function getExtensionForMime(mimeType) {
  const clean = (mimeType || '').split(';')[0].trim().toLowerCase();
  if (clean.includes('mp4') || clean.includes('m4a')) return 'm4a';
  if (clean.includes('ogg')) return 'ogg';
  if (clean.includes('wav')) return 'wav';
  if (clean.includes('mpeg') || clean.includes('mp3')) return 'mp3';
  return 'webm';
}

function formatDuration(totalSeconds) {
  const mins = String(Math.floor(totalSeconds / 60)).padStart(2, '0');
  const secs = String(totalSeconds % 60).padStart(2, '0');
  return `${mins}:${secs}`;
}

function cleanupRecordingUI() {
  if (recordingTimerId) {
    clearInterval(recordingTimerId);
    recordingTimerId = null;
  }
  if (recordingStream) {
    recordingStream.getTracks().forEach((track) => track.stop());
    recordingStream = null;
  }
  mediaRecorder = null;
  recordingChunks = [];
  recordingSeconds = 0;
  recordingTimer.textContent = '00:00';
  recordingBar.classList.add('hidden');
  recordAudioBtn.classList.remove('recording');
  recordAudioBtn.setAttribute('aria-pressed', 'false');
  recordAudioBtn.title = 'Record your voice question';
  micIcon.classList.remove('hidden');
  stopIcon.classList.add('hidden');
  attachImageBtn.disabled = false;
  attachAudioBtn.disabled = false;
  sendButton.disabled = false;
}

async function startVoiceRecording() {
  hideError();

  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || typeof MediaRecorder === 'undefined') {
    showError('Voice recording is not supported in this browser. Please use Chrome or Edge on localhost, or upload an audio file instead.');
    return;
  }

  try {
    // Clear any previous audio recording/file while keeping any attached image so user can ask about the image by voice
    clearAudioSelection();

    recordingStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const mimeType = getPreferredRecorderMimeType();
    mediaRecorder = mimeType
      ? new MediaRecorder(recordingStream, { mimeType })
      : new MediaRecorder(recordingStream);

    recordingChunks = [];
    recordingAction = 'preview';

    mediaRecorder.addEventListener('dataavailable', (event) => {
      if (event.data && event.data.size > 0) {
        recordingChunks.push(event.data);
      }
    });

    mediaRecorder.addEventListener('stop', () => {
      const action = recordingAction;
      const actualMime = mediaRecorder?.mimeType || mimeType || 'audio/webm';
      const chunks = recordingChunks;
      cleanupRecordingUI();

      if (action === 'cancel') {
        return;
      }

      if (!chunks || chunks.length === 0) {
        showError('Recording was too short. Please speak for at least a second and try again.');
        return;
      }

      const blob = new Blob(chunks, { type: actualMime });
      if (blob.size === 0) {
        showError('Recorded audio is empty. Please check your microphone and try again.');
        return;
      }
      if (blob.size > 15 * 1024 * 1024) {
        showError('Recording exceeded the 15 MB limit. Please record a shorter question.');
        return;
      }

      const ext = getExtensionForMime(actualMime);
      const file = new File([blob], `voice-question.${ext}`, { type: actualMime });

      // Stage with "Answer Question" mode selected by default
      stageAudioFile(file, 'answer');

      if (action === 'send') {
        chatForm.requestSubmit();
      }
    });

    mediaRecorder.addEventListener('error', (event) => {
      console.error('MediaRecorder error:', event.error);
      cleanupRecordingUI();
      showError('Microphone recording failed. Please check your microphone and try again.');
    });

    mediaRecorder.start(250);

    // Show live recording UI
    recordingSeconds = 0;
    recordingTimer.textContent = '00:00';
    recordingBar.classList.remove('hidden');
    recordAudioBtn.classList.add('recording');
    recordAudioBtn.setAttribute('aria-pressed', 'true');
    recordAudioBtn.title = 'Stop recording';
    micIcon.classList.add('hidden');
    stopIcon.classList.remove('hidden');
    attachImageBtn.disabled = true;
    attachAudioBtn.disabled = true;
    sendButton.disabled = true;

    recordingTimerId = setInterval(() => {
      recordingSeconds += 1;
      recordingTimer.textContent = formatDuration(recordingSeconds);
      if (recordingSeconds >= MAX_RECORDING_SECONDS) {
        stopVoiceRecording('preview');
        showError('Maximum recording length (5 minutes) reached. Review your recording and click Send.');
      }
    }, 1000);
  } catch (err) {
    cleanupRecordingUI();
    console.error('Microphone access error:', err);
    if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
      showError('Microphone permission was denied. Click the lock/mic icon in your browser address bar to allow microphone access, then try again.');
    } else if (err.name === 'NotFoundError' || err.name === 'DevicesNotFoundError') {
      showError('No microphone was found on this device. Connect a microphone or upload an audio file instead.');
    } else {
      showError(`Could not start microphone recording: ${err.message || err.name}`);
    }
  }
}

function stopVoiceRecording(action = 'preview') {
  if (!mediaRecorder || mediaRecorder.state === 'inactive') return;
  recordingAction = action;
  mediaRecorder.stop();
}

recordAudioBtn.addEventListener('click', () => {
  if (mediaRecorder && mediaRecorder.state === 'recording') {
    stopVoiceRecording('preview');
  } else {
    startVoiceRecording();
  }
});

cancelRecordBtn.addEventListener('click', () => stopVoiceRecording('cancel'));
stopRecordBtn.addEventListener('click', () => stopVoiceRecording('preview'));
sendRecordBtn.addEventListener('click', () => stopVoiceRecording('send'));

// --- 5. Message Bubble Rendering ---
function appendMessage(sender, text, media = {}) {
  const isUser = sender === 'user';
  const row = document.createElement('div');
  row.className = `message-row ${isUser ? 'user-row' : 'bot-row'}`;

  const avatar = document.createElement('div');
  avatar.className = `avatar ${isUser ? 'user-avatar' : 'bot-avatar'}`;
  avatar.textContent = isUser ? '👤' : '🤖';

  const bubble = document.createElement('div');
  bubble.className = `message-bubble ${isUser ? 'user-bubble' : 'bot-bubble'}`;

  const header = document.createElement('div');
  header.className = 'bubble-header';
  header.textContent = isUser ? 'You' : 'Study Buddy';
  bubble.appendChild(header);

  // If user uploaded an image, display thumbnail
  if (media.imageUrl) {
    const imgWrapper = document.createElement('div');
    imgWrapper.className = 'bubble-image-wrapper';
    const img = document.createElement('img');
    img.src = media.imageUrl;
    img.alt = 'Uploaded study image';
    img.className = 'bubble-image';
    imgWrapper.appendChild(img);
    bubble.appendChild(imgWrapper);
  }

  // If user uploaded an audio file, display playable audio in chat history
  if (media.audioUrl) {
    const audioWrapper = document.createElement('div');
    audioWrapper.className = 'bubble-audio-wrapper';

    const audioTag = document.createElement('span');
    audioTag.className = 'bubble-audio-tag';
    if (media.mode === 'answer') {
      audioTag.textContent = '🎤 Voice Question';
    } else if (media.mode === 'transcribe') {
      audioTag.textContent = '🎙️ Audio (Verbatim Transcript Request)';
    } else {
      audioTag.textContent = '🎙️ Audio (Summarize & Study Guide Request)';
    }

    const audioPlayer = document.createElement('audio');
    audioPlayer.src = media.audioUrl;
    audioPlayer.controls = true;
    audioPlayer.className = 'bubble-audio-player';

    audioWrapper.appendChild(audioTag);
    audioWrapper.appendChild(audioPlayer);
    bubble.appendChild(audioWrapper);
  }

  if (text) {
    const content = document.createElement('div');
    content.className = 'bubble-content';
    content.textContent = text;
    bubble.appendChild(content);
  }

  row.appendChild(avatar);
  row.appendChild(bubble);

  chatMessages.appendChild(row);
  scrollToBottom();
}

function scrollToBottom() {
  chatMessages.scrollTop = chatMessages.scrollHeight;
}

// --- 6. Loading State Controls ---
function setLoading(isLoading, statusMessage = 'Study Buddy is thinking') {
  if (isLoading) {
    if (loadingText) loadingText.textContent = statusMessage;
    loadingIndicator.classList.remove('hidden');
    sendButton.disabled = true;
    attachImageBtn.disabled = true;
    attachAudioBtn.disabled = true;
    recordAudioBtn.disabled = true;
    messageInput.disabled = true;
    scrollToBottom();
  } else {
    loadingIndicator.classList.add('hidden');
    if (loadingText) loadingText.textContent = 'Study Buddy is thinking';
    sendButton.disabled = false;
    attachImageBtn.disabled = false;
    attachAudioBtn.disabled = false;
    recordAudioBtn.disabled = false;
    messageInput.disabled = false;
    messageInput.focus();
  }
}

// --- 7. Auto-expand Textarea & Handle Enter Key ---
messageInput.addEventListener('input', () => {
  messageInput.style.height = 'auto';
  messageInput.style.height = `${Math.min(messageInput.scrollHeight, 120)}px`;
});

messageInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    chatForm.requestSubmit();
  }
});

// --- 8. Form Submission (Text, Image, and Audio) ---
chatForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  hideError();

  const text = messageInput.value.trim();
  const imageToSend = selectedImageFile;
  const audioToSend = selectedAudioFile;

  // Validation: Must have at least text OR an image OR an audio file
  if (!text && !imageToSend && !audioToSend) {
    showError('Please enter a question or upload a file (image or audio).');
    return;
  }

  // Get selected audio mode if audio is attached
  const selectedMode = document.querySelector('input[name="audio-mode"]:checked')?.value || 'answer';

  // Prepare display media for the user's bubble
  const mediaPayload = {};
  if (imageToSend) {
    mediaPayload.imageUrl = URL.createObjectURL(imageToSend);
  }
  if (audioToSend) {
    mediaPayload.audioUrl = URL.createObjectURL(audioToSend);
    mediaPayload.mode = selectedMode;
  }

  // Render user bubble in chat
  let defaultUserText = '';
  if (!text) {
    if (imageToSend && audioToSend) {
      defaultUserText = '(Answer my question about this image)';
    } else if (audioToSend) {
      if (selectedMode === 'answer') {
        defaultUserText = '(Answer my voice question)';
      } else if (selectedMode === 'transcribe') {
        defaultUserText = '(Transcribe uploaded audio)';
      } else {
        defaultUserText = '(Summarize uploaded audio lecture)';
      }
    } else if (imageToSend) {
      defaultUserText = '(Answer / explain this image)';
    }
  }

  appendMessage('user', text || defaultUserText, mediaPayload);

  // Clear inputs and previews immediately
  messageInput.value = '';
  messageInput.style.height = 'auto';
  clearImageSelection();
  clearAudioSelection();

  // Show loading indicator tailored to the selected input type
  let loadingMsg = 'Study Buddy is thinking';
  if (imageToSend && audioToSend) {
    loadingMsg = 'Listening & analyzing your image';
  } else if (audioToSend) {
    if (selectedMode === 'answer') {
      loadingMsg = 'Listening to your question & answering';
    } else if (selectedMode === 'transcribe') {
      loadingMsg = 'Listening to audio & transcribing';
    } else {
      loadingMsg = 'Listening to audio & creating study notes';
    }
  } else if (imageToSend) {
    loadingMsg = 'Reading & answering image';
  }
  setLoading(true, loadingMsg);

  try {
    // Build FormData
    const formData = new FormData();
    if (text) {
      formData.append('message', text);
    }
    if (imageToSend) {
      formData.append('image', imageToSend);
    }
    if (audioToSend) {
      formData.append('audio', audioToSend);
      formData.append('mode', selectedMode);
    }

    // Send request to server
    const response = await fetch('/api/chat', {
      method: 'POST',
      body: formData
    });

    const rawText = await response.text();
    let data = {};
    try {
      data = rawText ? JSON.parse(rawText) : {};
    } catch {
      throw new Error('The server returned an unexpected response. Please try again.');
    }

    if (!response.ok) {
      throw new Error(data.error || 'Server returned an error.');
    }

    // Display Study Buddy response
    appendMessage('bot', data.reply);

  } catch (err) {
    console.error('Chat error:', err);
    showError(err.message || 'Could not connect to the Study Buddy server.');
    appendMessage('bot', '⚠️ Sorry, I could not process your request. Please check the error message above.');
  } finally {
    setLoading(false);
  }
});

