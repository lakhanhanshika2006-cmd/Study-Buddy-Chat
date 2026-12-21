import express from 'express';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import multer from 'multer';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// 1. Load environment variables safely from project root .env file
dotenv.config({ path: path.join(__dirname, '../.env') });

const app = express();
const PORT = process.env.PORT || 3000;

// Supported file extensions and MIME normalization helpers
const IMAGE_EXT_REGEX = /\.(png|jpe?g|webp)$/i;
const AUDIO_EXT_REGEX = /\.(mp3|wav|m4a|mp4|aac|ogg|opus|webm|flac|aiff?)$/i;

const AUDIO_MIME_MAP = {
  '.mp3': 'audio/mp3',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.mp4': 'audio/mp4',
  '.aac': 'audio/aac',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/opus',
  '.webm': 'audio/webm',
  '.flac': 'audio/flac',
  '.aif': 'audio/aiff',
  '.aiff': 'audio/aiff'
};

function isAudioFile(file) {
  const cleanMime = (file.mimetype || '').split(';')[0].trim().toLowerCase();
  return cleanMime.startsWith('audio/') || cleanMime === 'application/ogg' || AUDIO_EXT_REGEX.test(file.originalname || '');
}

function normalizeImageMimeType(file) {
  const ext = path.extname(file.originalname || '').toLowerCase();
  if (ext === '.png') return 'image/png';
  if (ext === '.webp') return 'image/webp';
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';

  const cleanMime = (file.mimetype || '').split(';')[0].trim().toLowerCase();
  if (cleanMime === 'image/jpg') return 'image/jpeg';
  return cleanMime || 'image/jpeg';
}

function normalizeAudioMimeType(file) {
  const ext = path.extname(file.originalname || '').toLowerCase();
  if (AUDIO_MIME_MAP[ext]) {
    return AUDIO_MIME_MAP[ext];
  }

  const cleanMime = (file.mimetype || '').split(';')[0].trim().toLowerCase();
  if (cleanMime === 'audio/mpeg' || cleanMime === 'audio/mp3') return 'audio/mp3';
  if (cleanMime === 'audio/x-wav' || cleanMime === 'audio/wave') return 'audio/wav';
  if (cleanMime === 'audio/x-m4a' || cleanMime === 'audio/m4a' || cleanMime === 'audio/mp4') return 'audio/mp4';
  if (cleanMime === 'audio/x-aac') return 'audio/aac';
  if (cleanMime === 'audio/x-flac') return 'audio/flac';
  if (cleanMime === 'audio/x-aiff') return 'audio/aiff';
  if (cleanMime === 'application/ogg') return 'audio/ogg';
  return cleanMime || 'audio/mp3';
}

function withTimeout(promise, ms, label) {
  let timeoutId;
  const timeoutPromise = new Promise((_, reject) => {
    timeoutId = setTimeout(() => {
      reject(new Error(`${label} timed out after ${Math.round(ms / 1000)} seconds.`));
    }, ms);
  });
  return Promise.race([promise, timeoutPromise]).finally(() => clearTimeout(timeoutId));
}

// 2. Configure Multer for in-memory file uploads (Images & Audio up to 15MB)
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 15 * 1024 * 1024 // 15 MB maximum file size (allows audio lectures)
  },
  fileFilter: (req, file, cb) => {
    const cleanMime = (file.mimetype || '').split(';')[0].trim().toLowerCase();
    const allowedMimeTypes = [
      // Images
      'image/png',
      'image/jpeg',
      'image/jpg',
      'image/webp',
      // Audio
      'audio/mpeg',
      'audio/mp3',
      'audio/wav',
      'audio/x-wav',
      'audio/wave',
      'audio/m4a',
      'audio/x-m4a',
      'audio/mp4',
      'audio/aac',
      'audio/x-aac',
      'audio/ogg',
      'application/ogg',
      'audio/opus',
      'audio/webm',
      'audio/flac',
      'audio/x-flac',
      'audio/aiff',
      'audio/x-aiff'
    ];

    const hasAllowedExt =
      IMAGE_EXT_REGEX.test(file.originalname || '') ||
      AUDIO_EXT_REGEX.test(file.originalname || '');

    if (allowedMimeTypes.includes(cleanMime) || hasAllowedExt) {
      cb(null, true);
    } else {
      cb(new Error('Invalid file format. Supported images: PNG, JPG, WEBP. Supported audio: MP3, WAV, M4A, MP4, AAC, OGG, OPUS, WEBM, FLAC, AIFF.'));
    }
  }
});

// 3. Middleware to parse JSON bodies and serve static frontend files from ../frontend
app.use(express.json());
app.use(express.static(path.join(__dirname, '../frontend')));

// 4. Check if Gemini API Key is provided (Never display or log the key)
const apiKey = process.env.GEMINI_API_KEY ? process.env.GEMINI_API_KEY.trim() : '';
const isMockMode = !apiKey;

let ai = null;
if (!isMockMode) {
  ai = new GoogleGenAI({ apiKey });
  console.log('✅ Connected to Google Gemini API.');
} else {
  console.log('ℹ️ Running in Mock Mode (No GEMINI_API_KEY found in .env).');
  console.log('   Simulated responses will be returned for UI testing.');
}

// 5. API endpoint to report server status to the frontend
app.get('/api/status', (req, res) => {
  res.json({
    status: 'online',
    mode: isMockMode ? 'mock' : 'live',
    message: isMockMode
      ? 'Mock Mode Active (No API key needed for testing)'
      : 'Gemini AI Connected'
  });
});

// 6. Unified Multimodal Chat Endpoint (Text, Image Analysis, Audio Transcription & Summary)
app.post(
  '/api/chat',
  (req, res, next) => {
    // Handle multipart uploads accepting 'image', 'audio', or 'file'
    upload.fields([
      { name: 'image', maxCount: 1 },
      { name: 'audio', maxCount: 1 },
      { name: 'file', maxCount: 1 }
    ])(req, res, (err) => {
      if (err instanceof multer.MulterError) {
        res.set('Connection', 'close');
        if (err.code === 'LIMIT_FILE_SIZE') {
          return res.status(400).json({ error: 'File exceeds the 15MB size limit. Please upload a smaller file.' });
        }
        return res.status(400).json({ error: `Upload error: ${err.message}` });
      } else if (err) {
        res.set('Connection', 'close');
        return res.status(400).json({ error: err.message });
      }
      next();
    });
  },
  async (req, res) => {
    try {
      const message = req.body?.message ? req.body.message.trim() : '';
      const mode = req.body?.mode || 'answer'; // 'answer', 'transcribe', or 'summarize'
      const legacyFile = req.files?.file?.[0] || null;
      const imageFile = req.files?.image?.[0] || (legacyFile && !isAudioFile(legacyFile) ? legacyFile : null);
      const audioFile = req.files?.audio?.[0] || (legacyFile && isAudioFile(legacyFile) ? legacyFile : null);

      // Validate that the user sent at least text, an image, OR an audio file
      if (!message && !imageFile && !audioFile) {
        return res.status(400).json({ error: 'Please enter a question or upload a file (image or audio).' });
      }

      if (imageFile && (!imageFile.buffer || imageFile.buffer.length === 0)) {
        return res.status(400).json({ error: 'The uploaded image file is empty. Please select a valid image.' });
      }
      if (audioFile && (!audioFile.buffer || audioFile.buffer.length === 0)) {
        return res.status(400).json({ error: 'The uploaded audio file is empty. Please select a valid audio recording.' });
      }

      const isAudio = Boolean(audioFile);
      const isImage = Boolean(imageFile);

      // ==========================================
      // A. MOCK MODE (When no API key is set)
      // ==========================================
      if (isMockMode) {
        await new Promise((resolve) => setTimeout(resolve, 800));

        if (isImage && isAudio) {
          return res.json({
            reply: `🎯 [Study Buddy Mock Mode - Image + Voice Question]\n\n` +
                   `Received Image: "${imageFile.originalname}" (${(imageFile.size / 1024).toFixed(1)} KB)\n` +
                   `Received Audio: "${audioFile.originalname}" (${(audioFile.size / 1024).toFixed(1)} KB)\n` +
                   `Mode: ${mode}\n\n` +
                   `Simulated Answer: Both your image and voice recording reached the server! Add your GEMINI_API_KEY to .env for real multimodal answers.`
          });
        }

        if (isAudio) {
          const fileSizeKb = (audioFile.size / 1024).toFixed(1);
          if (mode === 'answer') {
            return res.json({
              reply: `🎤 [Study Buddy Mock Mode - Voice Question]\n\n` +
                     `Received Voice Recording: "${audioFile.originalname}" (${fileSizeKb} KB)\n` +
                     `Mode: Answer Spoken Question\n\n` +
                     `You asked: "(Simulated transcript of your voice recording)"\n\n` +
                     `Simulated Answer:\n` +
                     `Your voice recording reached the local server successfully! Add your GEMINI_API_KEY to .env to hear real AI answers to your spoken questions.`
            });
          } else if (mode === 'transcribe') {
            return res.json({
              reply: `🎙️ [Study Buddy Mock Mode - Audio Transcription]\n\n` +
                     `Uploaded File: "${audioFile.originalname}" (${fileSizeKb} KB)\n` +
                     `Mode: Verbatim Transcription\n\n` +
                     `📝 Simulated Transcript:\n` +
                     `"Welcome everyone to today's study session. Today we are reviewing binary search trees, asymptotic notation, and graph traversals. Remember that binary search operates in O(log n) logarithmic time on sorted datasets..."\n\n` +
                     `ℹ️ To transcribe real audio recordings with Google Gemini speech models, add your GEMINI_API_KEY to .env!`
            });
          } else {
            return res.json({
              reply: `🎙️ [Study Buddy Mock Mode - Audio Summary & Study Notes]\n\n` +
                     `Uploaded File: "${audioFile.originalname}" (${fileSizeKb} KB)\n` +
                     `Mode: Summary & Study Guide\n\n` +
                     `📝 Executive Summary:\n` +
                     `The lecture introduces fundamental computer science search algorithms, emphasizing the efficiency difference between linear search and binary search.\n\n` +
                     `🎯 Key Concepts & Definitions:\n` +
                     `• Binary Search: A divide-and-conquer algorithm with O(log n) time complexity.\n` +
                     `• Requirement: The input collection MUST be sorted beforehand.\n\n` +
                     `❓ Review / Study Questions:\n` +
                     `1. Why does binary search require a sorted array?\n` +
                     `2. What is the worst-case space complexity of recursive binary search?\n\n` +
                     `ℹ️ Add your GEMINI_API_KEY to .env to transcribe and summarize your real lecture audio!`
            });
          }
        }

        if (isImage) {
          const fileSizeKb = (imageFile.size / 1024).toFixed(1);
          return res.json({
            reply: `🖼️ [Study Buddy Mock Mode - Visual Analysis]\n\n` +
                   `Received Image: "${imageFile.originalname}" (${fileSizeKb} KB)\n` +
                   `Question: "${message || 'Answer any questions shown in this image or explain it clearly.'}"\n\n` +
                   `Simulated Analysis: The server validated your image. In Live Mode, Gemini Vision will solve problems and explain diagrams. Add your GEMINI_API_KEY to .env!`
          });
        }

        return res.json({
          reply: `📚 [Study Buddy Mock Mode]\n\n` +
                 `You asked: "${message}"\n\n` +
                 `Your message reached the local server! Add your GEMINI_API_KEY to .env for real AI responses.`
        });
      }

      // ==========================================
      // B. LIVE GEMINI MODE (Text, Image, Voice, or Any Combination)
      // ==========================================
      let contents;

      if (isImage || isAudio) {
        const parts = [];

        if (isImage) {
          parts.push({
            inlineData: {
              mimeType: normalizeImageMimeType(imageFile),
              data: imageFile.buffer.toString('base64')
            }
          });
        }

        if (isAudio) {
          parts.push({
            inlineData: {
              mimeType: normalizeAudioMimeType(audioFile),
              data: audioFile.buffer.toString('base64')
            }
          });
        }

        let promptText;
        if (isImage && isAudio) {
          if (mode === 'transcribe') {
            promptText =
              `Transcribe the audio recording accurately verbatim. ` +
              `Also examine the attached image: if it contains any questions or problems, answer them clearly step-by-step.` +
              (message ? ` Also address this typed note: "${message}".` : '');
          } else if (mode === 'summarize') {
            promptText =
              `Listen to the audio and examine the attached image together. Generate structured study notes (summary, key concepts, and 3 review questions)` +
              ` and answer any questions shown in the image` +
              (message ? ` or typed here: "${message}".` : '.');
          } else {
            promptText =
              `Carefully examine the attached image and listen to the student's audio recording. ` +
              (message ? `Also consider this typed note: "${message}". ` : '') +
              `Start with a single line beginning with "You asked: " followed by the exact words spoken in the audio (no XML tags or placeholders). ` +
              `Then leave a blank line and answer every question raised in the voice recording, typed note, and/or image clearly, accurately, and step-by-step with simple examples. ` +
              `If the audio is silent or unintelligible, still answer any questions visible in the image (or politely ask the student to re-record).`;
          }
        } else if (isAudio) {
          if (mode === 'answer') {
            promptText = message
              ? `Listen carefully to the student's audio recording and also consider this typed note: "${message}". ` +
                `Start with a single line beginning with "You asked: " followed by the exact words the student said (no XML tags or placeholders). ` +
                `Then leave a blank line and directly answer every question asked (or clearly explain the topic/statement spoken) like a friendly college tutor with simple examples.`
              : `Listen carefully to the student's audio recording. ` +
                `Start with a single line beginning with "You asked: " followed by the exact words the student said (no XML tags or placeholders). ` +
                `Then leave a blank line and directly answer every question asked (or clearly explain the topic/statement spoken) like a friendly college tutor with simple examples. ` +
                `If the audio is silent or unintelligible, politely tell the student you couldn't hear anything and ask them to try recording again.`;
          } else if (mode === 'transcribe') {
            promptText = message
              ? `Please transcribe this audio recording accurately verbatim, and also answer the student's question: "${message}".`
              : `Please provide a clean, accurate, verbatim transcription of this audio recording. Format with paragraphs or speaker markers where appropriate.`;
          } else {
            promptText = message
              ? `Please listen to this audio recording, answer this specific question: "${message}", and then generate structured study notes from the speech.`
              : `Please listen to this audio lecture or recording and generate a comprehensive student study guide with:
1. 📝 Clean Transcription / Summary of spoken points
2. 💡 Executive Summary of core topics
3. 🎯 Key Terms, Definitions & Concepts
4. ❓ 3 Review / Study Questions to test comprehension`;
          }
        } else {
          // Image only (+ optional typed text)
          promptText = message
            ? `Carefully examine the attached image and answer the student's question: "${message}". ` +
              `If the image contains additional questions, equations, or problems relevant to the prompt, solve them step-by-step.`
            : `Carefully read and analyze this image. If it contains ANY questions, math/science problems, MCQs, quiz items, assignments, or code errors, ` +
              `list and answer EVERY question clearly and accurately step-by-step with final answers highlighted. ` +
              `If there are no questions in the image, describe and explain its contents clearly for a college student.`;
        }

        parts.push({ text: promptText });
        contents = [{ role: 'user', parts }];
      } else {
        // Text-only query
        contents = message;
      }

      // Try fast, reliable models with automatic fallback
      const modelsToTry = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-flash-lite-latest', 'gemini-3.8-flash'];
      let response = null;
      let lastError = null;

      for (const modelName of modelsToTry) {
        try {
          response = await withTimeout(
            ai.models.generateContent({
              model: modelName,
              contents,
              config: {
                systemInstruction:
                  'You are "Study Buddy", a patient, friendly, and knowledgeable college tutor. ' +
                  'Always do your best to directly and accurately answer EVERY question the student asks — whether typed as text, spoken in audio, or shown inside an image (textbook photos, homework, equations, MCQs, diagrams, or screenshots). ' +
                  'Explain clearly, concisely, and step-by-step with simple examples and clean formatting.'
              }
            }),
            isAudio ? 25000 : isImage ? 25000 : 20000,
            `Model "${modelName}"`
          );
          if (response && response.text) break;
        } catch (err) {
          lastError = err;
          const errMsg = err.message || '';
          // Stop retrying immediately on authentication or invalid request errors
          if (
            errMsg.includes('API_KEY_INVALID') ||
            errMsg.includes('API key') ||
            errMsg.includes('INVALID_ARGUMENT') ||
            errMsg.includes('401') ||
            errMsg.includes('403')
          ) {
            break;
          }
          console.warn(`[Study Buddy] Notice: Model "${modelName}" failed (${errMsg.slice(0, 120)}), trying next candidate...`);
        }
      }

      if (!response || !response.text) {
        throw lastError || new Error('No response could be generated from the AI service.');
      }

      const replyText = response.text;
      res.json({ reply: replyText });

    } catch (error) {
      console.error('Server error handling request:', error.message || error);

      let userMessage = 'An unexpected server error occurred. Please try again.';
      const msg = error.message || '';
      if (msg.includes('API_KEY_INVALID') || msg.includes('API key') || msg.includes('401') || msg.includes('403')) {
        userMessage = 'Authentication Error: Invalid or expired Gemini API key. Please check your .env file.';
      } else if (msg.includes('INVALID_ARGUMENT')) {
        userMessage = 'Could not read this file. Please make sure the audio/image file is not corrupted and uses a supported format (MP3, WAV, M4A, OGG, AAC, OPUS, WEBM, FLAC).';
      } else if (msg.includes('timed out')) {
        userMessage = 'The AI request took too long and timed out. Try a shorter audio clip or retry in a few seconds.';
      } else if (msg.includes('429') || msg.includes('quota') || msg.includes('RESOURCE_EXHAUSTED')) {
        userMessage = 'API Quota Exceeded (429): Your free tier rate limit or quota was reached. Please wait a moment and try again.';
      } else if (msg.includes('503') || msg.includes('UNAVAILABLE') || msg.includes('high demand')) {
        userMessage = 'Google Gemini is temporarily experiencing high demand (503). Please wait a few seconds and try again.';
      } else if (msg) {
        userMessage = `AI Service Error: ${msg}`;
      }

      res.status(500).json({ error: userMessage });
    }
  }
);

// 7. Start the server
app.listen(PORT, () => {
  console.log(`\n🚀 Study Buddy Chat server is running!`);
  console.log(`👉 Open your browser at: http://localhost:${PORT}\n`);
});

