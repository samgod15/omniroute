// Claude Code Studio - Frontend Application
// Features: Real-time token streaming, session history restoration,
// file/picture uploads, multi-modal file visualizer, and OmniRoute routing.

(function () {
  'use strict';

  // State
  const ACTIVE_SESSION_KEY = 'claude-web-active-session';
  let currentSessionId = null;
  let sessions = [];
  let isRunning = false;
  let activeAbortController = null;
  let chatHistory = []; // { role, content, time, thinking, tools, attachments }
  let sessionSearchQuery = '';
  let activeAttachments = []; // [{ id, name, relPath, url, isImage, size, type }]
  let currentModalFileData = null; // { path, name, content, dataUrl, isImage }

  // DOM Elements
  const chatContainer = document.getElementById('chatContainer');
  const messagesFeed = document.getElementById('messagesFeed');
  const welcomeScreen = document.getElementById('welcomeScreen');
  const promptInput = document.getElementById('promptInput');
  const sendBtn = document.getElementById('sendBtn');
  const stopBtn = document.getElementById('stopBtn');
  const newChatBtn = document.getElementById('newChatBtn');
  const clearChatBtn = document.getElementById('clearChatBtn');
  const exportChatBtn = document.getElementById('exportChatBtn');
  const renameSessionBtn = document.getElementById('renameSessionBtn');
  const sessionsList = document.getElementById('sessionsList');
  const sessionSearchInput = document.getElementById('sessionSearchInput');
  const filesTree = document.getElementById('filesTree');
  const refreshFilesBtn = document.getElementById('refreshFilesBtn');
  const omnirouteBadge = document.getElementById('omnirouteBadge');
  const currentSessionTitle = document.getElementById('currentSessionTitle');
  const currentSessionIdTag = document.getElementById('currentSessionId');
  const permissionModes = document.getElementById('permissionModes');
  const controlSheet = document.getElementById('controlSheet');
  const sheetBackdrop = document.getElementById('sheetBackdrop');
  const navMenuTrigger = document.getElementById('navMenuTrigger');
  const permNote = document.getElementById('permNote');
  let permissionMode = localStorage.getItem('claude-web-permission-mode') || 'acceptEdits';

  const PERM_NOTES = {
    acceptEdits: 'File edits are applied without asking. Other tools still prompt.',
    auto: 'Tool use is approved automatically.',
    plan: 'Claude plans the work and changes nothing.',
    bypassPermissions: 'No permission checks at all, including destructive commands.'
  };

  function setPermissionMode(mode) {
    const btn = permissionModes.querySelector(`[data-mode="${mode}"]`);
    if (!btn) return;
    permissionMode = mode;
    localStorage.setItem('claude-web-permission-mode', mode);
    permissionModes.querySelectorAll('.perm-btn').forEach(b => {
      const on = b === btn;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', String(on));
    });
    if (permNote) permNote.textContent = PERM_NOTES[mode] || '';
  }

  permissionModes.addEventListener('click', (e) => {
    const btn = e.target.closest('.perm-btn');
    if (btn) setPermissionMode(btn.dataset.mode);
  });
  setPermissionMode(permissionMode);
  const modelSelect = document.getElementById('modelSelect');
  const customModelInput = document.getElementById('customModelInput');
  const themeToggle = document.getElementById('themeToggle');
  const sidebar = document.getElementById('sidebar');
  const sidebarBackdrop = document.getElementById('sidebarBackdrop');
  const sidebarToggle = document.getElementById('sidebarToggle');
  const navSidebarToggle = document.getElementById('navSidebarToggle');
  const mobileMenuBtn = document.getElementById('mobileMenuBtn');
  const workspacePath = document.getElementById('workspacePath');
  const activeStatusPill = document.getElementById('activeStatusPill');
  const statusDot = document.getElementById('statusDot');
  const scrollBottomBtn = document.getElementById('scrollBottomBtn');
  const toastContainer = document.getElementById('toastContainer');

  // Voice Mod Elements & State
  const voiceModeBtn = document.getElementById('voiceModeBtn');
  const voiceModeLabel = document.getElementById('voiceModeLabel');
  const voiceInputBtn = document.getElementById('voiceInputBtn');
  const voiceSelect = document.getElementById('voiceSelect');
  let selectedVoiceURI = localStorage.getItem('claude-web-voice-uri') || 'auto';
  let voiceModeEnabled = localStorage.getItem('claude-web-voice-mode') === 'true';
  let isListening = false;
  let recognitionInstance = null;
  let silenceTimer = null;
  let speechSessionActive = false;
  let voiceBasePrompt = '';
  let activeSpeakerBtn = null;
  let isSpeaking = false;
  let speechQueue = [];
  let speechQueueIndex = 0;
  let speechResumeInterval = null;

  // Attachment elements
  const uploadBtn = document.getElementById('uploadBtn');
  const fileUploadInput = document.getElementById('fileUploadInput');
  const attachmentTray = document.getElementById('attachmentTray');

  // File Modal Elements
  const fileModal = document.getElementById('fileModal');
  const modalFileName = document.getElementById('modalFileName');
  const modalFileSize = document.getElementById('modalFileSize');
  const modalFileContent = document.getElementById('modalFileContent');
  const modalCodeContainer = document.getElementById('modalCodeContainer');
  const modalPreviewContainer = document.getElementById('modalPreviewContainer');
  const modalImageContainer = document.getElementById('modalImageContainer');
  const modalImagePreview = document.getElementById('modalImagePreview');
  const modalTabsGroup = document.getElementById('modalTabsGroup');
  const modalTabCode = document.getElementById('modalTabCode');
  const modalTabPreview = document.getElementById('modalTabPreview');
  const copyFileContentBtn = document.getElementById('copyFileContentBtn');
  const closeModalBtn = document.getElementById('closeModalBtn');

  // Setup Marked Markdown renderer
  if (typeof marked !== 'undefined') {
    marked.setOptions({
      gfm: true,
      breaks: true,
      highlight: function (code, lang) {
        if (typeof hljs !== 'undefined' && lang && hljs.getLanguage(lang)) {
          try {
            return hljs.highlight(code, { language: lang }).value;
          } catch (_) {}
        }
        return code;
      }
    });
  }

  // ----------------------------------------------------
  // Toast Notification System
  // ----------------------------------------------------
  function showToast(message, type = 'info') {
    if (!toastContainer) return;
    const toast = document.createElement('div');
    toast.className = `toast toast-${type}`;

    let icon = 'ℹ️';
    if (type === 'success') icon = '✅';
    if (type === 'error') icon = '⚠️';

    toast.innerHTML = `<span>${icon}</span><span>${escapeHtml(message)}</span>`;
    toastContainer.appendChild(toast);

    setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transform = 'translateY(10px)';
      toast.style.transition = 'all 0.25s ease';
      setTimeout(() => toast.remove(), 250);
    }, 2800);
  }

  // ----------------------------------------------------
  // Initialization
  // ----------------------------------------------------
  async function init() {
    initTheme();
    initSidebarState();
    initVoice();
    bindEvents();
    setupTextareaAutoGrow();
    setupDropAndPaste();
    await checkStatus();
    await checkOmniroute();
    await loadSessions();
    await loadFiles();

    // Reopen the chat that was active before a refresh (and rejoin it if it is still running)
    const savedId = localStorage.getItem(ACTIVE_SESSION_KEY);
    const savedSess = savedId && sessions.find(s => s.id === savedId);
    if (savedSess) selectSession(savedSess);

    // Check OmniRoute status periodically (every 15s)
    setInterval(checkOmniroute, 15000);
  }

  // ----------------------------------------------------
  // Voice Mod System (Speech-to-Text & Text-to-Speech)
  // ----------------------------------------------------
  function populateVoiceList() {
    if (!voiceSelect || !window.speechSynthesis) return;
    const voices = window.speechSynthesis.getVoices();
    if (!voices || voices.length === 0) return;

    const currentVal = selectedVoiceURI || 'auto';
    voiceSelect.innerHTML = '<option value="auto">Voice: Auto (Best)</option>';

    // Sort voices: English first, then alphabetical
    const sorted = [...voices].sort((a, b) => {
      const aEn = a.lang.startsWith('en') ? 0 : 1;
      const bEn = b.lang.startsWith('en') ? 0 : 1;
      if (aEn !== bEn) return aEn - bEn;
      return a.name.localeCompare(b.name);
    });

    for (const v of sorted) {
      const opt = document.createElement('option');
      opt.value = v.voiceURI || v.name;
      const isNatural = v.name.includes('Natural') || v.name.includes('Neural') || v.name.includes('Online');
      const badge = isNatural ? '⭐ ' : '';
      opt.textContent = `${badge}${v.name} (${v.lang})`;
      voiceSelect.appendChild(opt);
    }

    if (currentVal && Array.from(voiceSelect.options).some(o => o.value === currentVal)) {
      voiceSelect.value = currentVal;
    } else {
      voiceSelect.value = 'auto';
    }
  }

  function initVoice() {
    updateVoiceModeUI();
    if (window.speechSynthesis) {
      try {
        populateVoiceList();
        window.speechSynthesis.getVoices();
      } catch (_) {}
      if (window.speechSynthesis.onvoiceschanged !== undefined) {
        window.speechSynthesis.onvoiceschanged = () => {
          try {
            populateVoiceList();
          } catch (_) {}
        };
      }
    }
  }

  function updateVoiceModeUI() {
    if (!voiceModeBtn) return;
    voiceModeBtn.classList.toggle('active', voiceModeEnabled);
    voiceModeBtn.title = voiceModeEnabled
      ? 'Voice Mode: Active (Speak to Claude & listen to responses - click to turn off)'
      : 'Voice Mode: Off (Click to speak to Claude)';
    if (voiceModeLabel) {
      voiceModeLabel.textContent = voiceModeEnabled ? 'Voice: On' : 'Voice';
    }
  }

  function toggleVoiceMode() {
    voiceModeEnabled = !voiceModeEnabled;
    localStorage.setItem('claude-web-voice-mode', String(voiceModeEnabled));
    updateVoiceModeUI();
    if (voiceModeEnabled) {
      showToast('Voice Mode ON: listening for speech...', 'info');
      startListening();
    } else {
      showToast('Voice Mode OFF');
      stopListening();
      stopSpeaking();
    }
  }

  async function startListening() {
    if (isRunning) return;
    stopSpeaking();

    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      showToast('Speech recognition requires Google Chrome, Microsoft Edge, or Safari.', 'error');
      return;
    }

    // Request mic access explicitly to ensure browser permission prompt appears
    if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        stream.getTracks().forEach(t => t.stop());
      } catch (permErr) {
        console.warn('Microphone permission check failed:', permErr);
        if (permErr.name === 'NotAllowedError' || permErr.name === 'PermissionDeniedError') {
          showToast('Microphone access blocked. Please click the camera/mic icon in the browser address bar to allow.', 'error');
          stopListening();
          return;
        }
      }
    }

    // Abort and recreate any existing recognition instance to prevent InvalidStateError
    if (recognitionInstance) {
      try {
        recognitionInstance.onstart = null;
        recognitionInstance.onresult = null;
        recognitionInstance.onerror = null;
        recognitionInstance.onend = null;
        recognitionInstance.abort();
      } catch (_) {}
      recognitionInstance = null;
    }

    try {
      recognitionInstance = new SpeechRecognition();
      recognitionInstance.continuous = true;
      recognitionInstance.interimResults = true;
      recognitionInstance.lang = navigator.language || 'en-US';

      voiceBasePrompt = promptInput.value ? (promptInput.value.trim() + ' ') : '';
      speechSessionActive = true;

      recognitionInstance.onstart = () => {
        isListening = true;
        if (voiceInputBtn) {
          voiceInputBtn.classList.add('recording');
          voiceInputBtn.setAttribute('title', 'Listening... Click to send or stop (Ctrl+M)');
        }
        if (voiceModeBtn) {
          voiceModeBtn.classList.add('listening');
        }
        activeStatusPill.textContent = '🎙️ Listening... speak now';
        if (statusDot) {
          statusDot.className = 'status-indicator-dot listening';
        }
      };

      recognitionInstance.onresult = (event) => {
        let finalChunk = '';
        let interimChunk = '';
        for (let i = event.resultIndex; i < event.results.length; ++i) {
          const res = event.results[i];
          if (res.isFinal) {
            finalChunk += res[0].transcript;
          } else {
            interimChunk += res[0].transcript;
          }
        }

        if (finalChunk) {
          voiceBasePrompt += finalChunk.trim() + ' ';
        }

        promptInput.value = (voiceBasePrompt + interimChunk).trim();
        promptInput.style.height = 'auto';
        promptInput.style.height = Math.min(promptInput.scrollHeight, 180) + 'px';

        // Auto-submit after 1.8s silence once user has spoken
        if (promptInput.value.trim().length > 0) {
          if (silenceTimer) clearTimeout(silenceTimer);
          silenceTimer = setTimeout(() => {
            if (isListening && promptInput.value.trim().length > 0) {
              submitVoiceInput();
            }
          }, 1800);
        }
      };

      recognitionInstance.onerror = (event) => {
        console.warn('Speech recognition error:', event.error);
        if (event.error === 'not-allowed') {
          showToast('Microphone access denied. Please allow microphone in browser.', 'error');
          stopListening();
        } else if (event.error === 'no-speech') {
          // Keep listening in Voice Mode
        } else if (event.error !== 'aborted') {
          stopListening();
        }
      };

      recognitionInstance.onend = () => {
        if (!speechSessionActive) {
          stopListening();
          return;
        }

        // If user finished speaking something, submit automatically
        const hasText = promptInput.value.trim().length > 0;
        if (hasText) {
          submitVoiceInput();
        } else if (voiceModeEnabled && !isRunning && !isSpeaking) {
          // Restart recognition to keep listening if voice mode is active
          try {
            recognitionInstance.start();
          } catch (_) {
            stopListening();
          }
        } else {
          stopListening();
        }
      };

      recognitionInstance.start();
    } catch (err) {
      console.warn('Failed to start speech recognition:', err);
      stopListening();
      showToast('Could not start microphone: ' + (err.message || 'unknown error'), 'error');
    }
  }

  function submitVoiceInput() {
    if (silenceTimer) {
      clearTimeout(silenceTimer);
      silenceTimer = null;
    }
    const text = promptInput.value.trim();
    stopListening();
    if (text && !isRunning) {
      submitPrompt();
    }
  }

  function stopListening() {
    speechSessionActive = false;
    isListening = false;
    if (silenceTimer) {
      clearTimeout(silenceTimer);
      silenceTimer = null;
    }
    if (voiceInputBtn) {
      voiceInputBtn.classList.remove('recording');
      voiceInputBtn.setAttribute('title', 'Talk to Claude (Ctrl+M)');
    }
    if (voiceModeBtn) {
      voiceModeBtn.classList.remove('listening');
    }
    if (!isRunning) {
      activeStatusPill.textContent = 'Ready';
      if (statusDot) statusDot.className = 'status-indicator-dot idle';
    }
    if (recognitionInstance) {
      try {
        recognitionInstance.onstart = null;
        recognitionInstance.onresult = null;
        recognitionInstance.onerror = null;
        recognitionInstance.onend = null;
        recognitionInstance.abort();
      } catch (_) {}
      recognitionInstance = null;
    }
  }

  function toggleListening() {
    if (isListening) {
      if (promptInput.value.trim().length > 0) {
        submitVoiceInput();
      } else {
        stopListening();
        showToast('Voice dictation stopped');
      }
    } else {
      if (!voiceModeEnabled) {
        voiceModeEnabled = true;
        localStorage.setItem('claude-web-voice-mode', 'true');
        updateVoiceModeUI();
      }
      startListening();
      showToast('Listening... Speak to Claude', 'info');
    }
  }

  function cleanTextForSpeech(md) {
    if (!md) return '';
    return md
      .replace(/```[\s\S]*?```/g, ' code block omitted ')
      .replace(/`([^`]+)`/g, '$1')
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/<[^>]+>/g, '')
      .replace(/^#{1,6}\s+/gm, '')
      .replace(/^[\*\-\+]\s+/gm, '')
      .replace(/^\d+\.\s+/gm, '')
      .replace(/\|[^\n]+\|/g, ' ')
      .replace(/\*\*([^*]+)\*\*/g, '$1')
      .replace(/\*([^*]+)\*/g, '$1')
      .replace(/_{1,2}([^_]+)_{1,2}/g, '$1')
      .replace(/~~([^~]+)~~/g, '$1')
      .replace(/>\s+/g, '')
      .replace(/https?:\/\/\S+/g, 'link')
      .replace(/[\u{1F600}-\u{1F64F}\u{1F300}-\u{1F5FF}\u{1F680}-\u{1F6FF}\u{1F1E0}-\u{1F1FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/gu, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function getBestVoice() {
    if (!window.speechSynthesis) return null;
    const voices = window.speechSynthesis.getVoices();
    if (!voices || voices.length === 0) return null;

    if (selectedVoiceURI && selectedVoiceURI !== 'auto') {
      const custom = voices.find(v => (v.voiceURI === selectedVoiceURI) || (v.name === selectedVoiceURI));
      if (custom) return custom;
    }

    const preferred = voices.find(v =>
      v.lang.startsWith('en') &&
      (v.name.includes('Natural') || v.name.includes('Neural') || v.name.includes('Online') || v.name.includes('Google') || v.name.includes('Jenny') || v.name.includes('Samantha') || v.name.includes('Guy'))
    );
    if (preferred) return preferred;
    const anyEn = voices.find(v => v.lang.startsWith('en'));
    return anyEn || voices[0];
  }

  function splitIntoSentences(text) {
    if (!text) return [];
    const clean = cleanTextForSpeech(text);
    if (!clean) return [];
    const raw = clean.match(/[^.!?\n]+(?:[.!?]+|\n+|$)/g) || [clean];
    const chunks = [];
    for (let s of raw) {
      s = s.trim();
      if (!s) continue;
      if (s.length > 200) {
        const parts = s.match(/.{1,180}(?:\s+|$)/g) || [s];
        chunks.push(...parts.map(p => p.trim()).filter(Boolean));
      } else {
        chunks.push(s);
      }
    }
    return chunks;
  }

  function stopSpeaking() {
    if (speechResumeInterval) {
      clearInterval(speechResumeInterval);
      speechResumeInterval = null;
    }
    speechQueue = [];
    speechQueueIndex = 0;
    isSpeaking = false;
    if (window.speechSynthesis) {
      try { window.speechSynthesis.cancel(); } catch (_) {}
    }
    if (activeSpeakerBtn) {
      activeSpeakerBtn.classList.remove('speaking');
      const span = activeSpeakerBtn.querySelector('span');
      if (span) span.textContent = 'Read';
      activeSpeakerBtn = null;
    }
  }

  function speakText(rawText, btnElement = null) {
    if (!window.speechSynthesis) return;
    stopSpeaking();

    const chunks = splitIntoSentences(rawText);
    if (chunks.length === 0) return;

    speechQueue = chunks;
    speechQueueIndex = 0;
    isSpeaking = true;

    if (btnElement) {
      activeSpeakerBtn = btnElement;
      btnElement.classList.add('speaking');
      const span = btnElement.querySelector('span');
      if (span) span.textContent = 'Stop';
    }

    if (speechResumeInterval) clearInterval(speechResumeInterval);
    speechResumeInterval = setInterval(() => {
      if (window.speechSynthesis && window.speechSynthesis.speaking) {
        window.speechSynthesis.pause();
        window.speechSynthesis.resume();
      } else if (!isSpeaking) {
        clearInterval(speechResumeInterval);
      }
    }, 10000);

    playNextSpeechChunk();
  }

  function playNextSpeechChunk() {
    if (!isSpeaking || speechQueueIndex >= speechQueue.length) {
      const wasSpeaking = isSpeaking;
      stopSpeaking();
      if (wasSpeaking && voiceModeEnabled && !isRunning) {
        setTimeout(() => {
          if (voiceModeEnabled && !isRunning && !isSpeaking) {
            startListening();
          }
        }, 600);
      }
      return;
    }

    const chunk = speechQueue[speechQueueIndex++];
    const utterance = new SpeechSynthesisUtterance(chunk);
    const voice = getBestVoice();
    if (voice) utterance.voice = voice;
    utterance.rate = 1.05;

    utterance.onend = () => {
      playNextSpeechChunk();
    };

    utterance.onerror = (err) => {
      console.warn('SpeechSynthesis chunk error:', err);
      playNextSpeechChunk();
    };

    try {
      window.speechSynthesis.speak(utterance);
    } catch (e) {
      console.warn('SpeechSynthesis speak failed:', e);
      stopSpeaking();
    }
  }

  function toggleSpeech(text, btnElement) {
    if (!window.speechSynthesis) {
      showToast('Speech synthesis not supported in this browser', 'error');
      return;
    }
    if (window.speechSynthesis.speaking && activeSpeakerBtn === btnElement) {
      stopSpeaking();
      return;
    }
    speakText(text, btnElement);
  }

  function initSidebarState() {
    const isMobile = window.innerWidth <= 768;
    if (isMobile) {
      sidebar.classList.remove('collapsed');
      sidebar.classList.remove('mobile-open');
      if (sidebarBackdrop) sidebarBackdrop.classList.remove('active');
      updateSidebarTooltips(false);
    } else {
      const saved = localStorage.getItem('claude-web-sidebar-collapsed');
      const isCollapsed = saved === 'true';
      sidebar.classList.toggle('collapsed', isCollapsed);
      updateSidebarTooltips(isCollapsed);
    }
  }

  function toggleSidebar(forceState) {
    const isMobile = window.innerWidth <= 768;
    if (isMobile) {
      const willOpen = forceState !== undefined ? forceState : !sidebar.classList.contains('mobile-open');
      sidebar.classList.toggle('mobile-open', willOpen);
      if (sidebarBackdrop) {
        sidebarBackdrop.classList.toggle('active', willOpen);
      }
    } else {
      const willCollapse = forceState !== undefined ? forceState : !sidebar.classList.contains('collapsed');
      sidebar.classList.toggle('collapsed', willCollapse);
      localStorage.setItem('claude-web-sidebar-collapsed', willCollapse ? 'true' : 'false');
      updateSidebarTooltips(willCollapse);
    }
  }

  function closeMobileSidebar() {
    if (window.innerWidth <= 768) {
      sidebar.classList.remove('mobile-open');
      if (sidebarBackdrop) {
        sidebarBackdrop.classList.remove('active');
      }
    }
  }

  // ----------------------------------------------------
  // Control Center sheet
  // ----------------------------------------------------
  let sheetOpen = false;

  function setSheet(open) {
    sheetOpen = open;
    // A drag may have left inline styles behind; the classes own the state again
    controlSheet.classList.remove('dragging');
    sheetBackdrop.classList.remove('dragging');
    controlSheet.style.transform = '';
    sheetBackdrop.style.opacity = '';
    controlSheet.classList.toggle('open', open);
    sheetBackdrop.classList.toggle('visible', open);
    document.body.classList.toggle('sheet-open', open);
    controlSheet.setAttribute('aria-hidden', String(!open));
    navMenuTrigger.setAttribute('aria-expanded', String(open));
    if (open) {
      closeMobileSidebar();
      replaySheetStagger();
      loadSysInfo();
      startMetrics();
    } else {
      stopMetrics();
    }
  }

  // The stagger is a CSS animation, so it has to be restarted on every open
  function replaySheetStagger() {
    controlSheet.querySelectorAll('.sheet-block').forEach((block, i) => {
      block.style.setProperty('--i', String(i));
      block.style.animation = 'none';
      void block.offsetWidth;
      block.style.animation = '';
    });
  }

  // ----------------------------------------------------
  // Finger-tracked swipe: right-to-left opens the Control Center,
  // left-to-right the chat sidebar. Both follow the finger 1:1.
  // ----------------------------------------------------
  const SWIPE_COMMIT = 0.32;      // fraction of the panel width that settles it open
  const SWIPE_FLICK = 0.5;        // px/ms that settles it regardless of distance

  function initSwipeNav() {
    let startX = 0, startY = 0;
    let panel = null;             // 'sheet' | 'sidebar'
    let locked = false, abandoned = false;
    let p0 = 0, width = 1, dir = 1;
    let lastX = 0, lastT = 0, velocity = 0;

    function paint(p) {
      if (panel === 'sheet') {
        controlSheet.style.transform = `translateX(${((1 - p) * 100).toFixed(3)}%)`;
        sheetBackdrop.style.opacity = String(p);
      } else {
        sidebar.style.transform = `translateX(${(-(1 - p) * 100).toFixed(3)}%)`;
        if (sidebarBackdrop) sidebarBackdrop.style.opacity = String(p);
      }
    }

    function begin() {
      locked = true;
      if (panel === 'sheet') {
        controlSheet.classList.add('dragging');
        sheetBackdrop.classList.add('dragging', 'visible');
        width = window.innerWidth;
        dir = -1;
      } else {
        sidebar.classList.add('dragging');
        if (sidebarBackdrop) sidebarBackdrop.classList.add('dragging', 'active');
        width = sidebar.offsetWidth || window.innerWidth;
        dir = 1;
      }
    }

    function settle(open) {
      if (panel === 'sheet') {
        sheetBackdrop.classList.remove('dragging');
        setSheet(open);
      } else {
        sidebar.classList.remove('dragging');
        sidebar.style.transform = '';
        if (sidebarBackdrop) {
          sidebarBackdrop.classList.remove('dragging');
          sidebarBackdrop.style.opacity = '';
        }
        if (open) toggleSidebar(true); else closeMobileSidebar();
      }
      panel = null;
      locked = false;
    }

    document.addEventListener('touchstart', (e) => {
      panel = null;
      locked = false;
      abandoned = e.touches.length !== 1;
      if (abandoned) return;
      const t = e.target;
      // Never hijack text entry, code blocks or the file viewer
      if (t && t.closest && t.closest('textarea, input, select, pre, .modal-dialog')) {
        abandoned = true;
        return;
      }
      startX = lastX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
      lastT = e.timeStamp;
      velocity = 0;
      if (sheetOpen) { panel = 'sheet'; p0 = 1; }
      else if (sidebar.classList.contains('mobile-open')) { panel = 'sidebar'; p0 = 1; }
      // Otherwise the direction of the first move picks the panel
    }, { passive: true });

    document.addEventListener('touchmove', (e) => {
      if (abandoned || e.touches.length !== 1) return;
      const x = e.touches[0].clientX;
      const dx = x - startX;
      const dy = e.touches[0].clientY - startY;

      if (!locked) {
        if (Math.abs(dy) > 12 && Math.abs(dy) > Math.abs(dx)) { abandoned = true; return; }
        if (Math.abs(dx) < 10 || Math.abs(dx) < Math.abs(dy) * 1.3) return;
        if (!panel) {
          if (window.innerWidth > 768) { abandoned = true; return; } // desktop has the buttons
          panel = dx < 0 ? 'sheet' : 'sidebar';
          p0 = 0;
        }
        begin();
      }

      const dt = e.timeStamp - lastT;
      if (dt > 0) velocity = (x - lastX) / dt;
      lastX = x;
      lastT = e.timeStamp;

      paint(Math.max(0, Math.min(1, p0 + (dx * dir) / width)));
      e.preventDefault(); // we own this gesture now; don't also scroll the page
    }, { passive: false });

    document.addEventListener('touchend', (e) => {
      if (!locked) { panel = null; return; }
      const dx = e.changedTouches[0].clientX - startX;
      const progress = Math.max(0, Math.min(1, p0 + (dx * dir) / width));
      const flick = velocity * dir;
      if (Math.abs(flick) > SWIPE_FLICK) settle(flick > 0);
      else settle(progress > (p0 === 1 ? 1 - SWIPE_COMMIT : SWIPE_COMMIT));
    }, { passive: true });

    document.addEventListener('touchcancel', () => {
      if (locked) settle(p0 === 1);
      panel = null;
    }, { passive: true });
  }

  // ----------------------------------------------------
  // Host telemetry: CPU / GPU / memory / disk
  // ----------------------------------------------------
  const METRIC_SERIES = [
    { key: 'cpu', name: 'CPU', color: 'var(--c-cpu)' },
    { key: 'gpu', name: 'GPU', color: 'var(--c-gpu)' },
    { key: 'mem', name: 'Memory', color: 'var(--c-mem)' },
    { key: 'disk', name: 'Disk', color: 'var(--c-disk)' }
  ];
  const GAUGE_CIRCUMFERENCE = 163.4; // 2πr, r = 26
  const HISTORY_LEN = 40;
  const metricHistory = { cpu: [], gpu: [], mem: [], disk: [] };
  let metricsTimer = null;

  const asGb = (bytes) => (bytes / 1073741824).toFixed(bytes >= 107374182400 ? 0 : 1) + ' GB';

  function metricTileHtml(s) {
    return `
      <div class="metric-tile" data-key="${s.key}">
        <div class="metric-gauge">
          <svg viewBox="0 0 62 62" aria-hidden="true">
            <circle class="gauge-track" cx="31" cy="31" r="26"></circle>
            <circle class="gauge-arc" cx="31" cy="31" r="26" stroke="${s.color}"
                    stroke-dasharray="${GAUGE_CIRCUMFERENCE}" stroke-dashoffset="${GAUGE_CIRCUMFERENCE}"></circle>
          </svg>
          <div class="gauge-readout"><span class="unit">—</span></div>
        </div>
        <div class="metric-body">
          <div class="metric-name"><span class="metric-swatch" style="background:${s.color}"></span>${s.name}</div>
          <div class="metric-detail">—</div>
        </div>
        <div class="metric-spark">
          <svg viewBox="0 0 100 26" preserveAspectRatio="none" aria-hidden="true">
            <path class="spark-area" fill="${s.color}" d=""></path>
            <path class="spark-line" stroke="${s.color}" vector-effect="non-scaling-stroke" d=""></path>
          </svg>
        </div>
      </div>`;
  }

  function drawSparkline(tile, history) {
    const line = tile.querySelector('.spark-line');
    const area = tile.querySelector('.spark-area');
    if (history.length < 2) {
      line.setAttribute('d', '');
      area.setAttribute('d', '');
      return;
    }
    const n = history.length;
    const d = history.map((v, i) => {
      const x = (i / (n - 1)) * 100;
      const y = 25 - (Math.max(0, Math.min(100, v)) / 100) * 24;
      return `${i ? 'L' : 'M'}${x.toFixed(2)} ${y.toFixed(2)}`;
    }).join(' ');
    line.setAttribute('d', d);
    area.setAttribute('d', `${d} L100 26 L0 26 Z`);
  }

  function updateMetricTile(key, pct, detail) {
    const tile = document.querySelector(`.metric-tile[data-key="${key}"]`);
    if (!tile) return;
    const history = metricHistory[key];
    if (pct != null) {
      history.push(pct);
      if (history.length > HISTORY_LEN) history.shift();
    }
    const fraction = pct == null ? 0 : Math.max(0, Math.min(100, pct)) / 100;
    tile.querySelector('.gauge-arc')
      .setAttribute('stroke-dashoffset', (GAUGE_CIRCUMFERENCE * (1 - fraction)).toFixed(1));
    tile.querySelector('.gauge-readout').innerHTML = pct == null
      ? '<span class="unit">n/a</span>'
      : `${Math.round(pct)}<span class="unit">%</span>`;
    tile.querySelector('.metric-detail').textContent = detail || '—';
    tile.querySelector('.metric-detail').title = detail || '';
    tile.classList.toggle('is-hot', pct != null && pct >= 90);
    drawSparkline(tile, history);
  }

  async function pollMetrics() {
    try {
      const d = await (await fetch('/api/metrics')).json();

      updateMetricTile('cpu', d.cpu.pct, `${d.cpu.cores} threads · ${d.cpu.model || 'CPU'}`);

      updateMetricTile('mem', d.mem.pct, `${asGb(d.mem.used)} of ${asGb(d.mem.total)} in use`);

      if (d.gpu) {
        const temp = d.gpu.temp != null ? ` · ${d.gpu.temp}°C` : '';
        updateMetricTile('gpu', d.gpu.pct,
          `${d.gpu.name} · ${asGb(d.gpu.memUsed)}/${asGb(d.gpu.memTotal)} VRAM${temp}`);
      } else {
        updateMetricTile('gpu', null, 'No NVIDIA GPU reported');
      }

      const disks = d.disks || [];
      const sum = disks.reduce((a, x) => ({ used: a.used + x.used, total: a.total + x.total }),
        { used: 0, total: 0 });
      updateMetricTile('disk', sum.total ? (sum.used / sum.total) * 100 : null,
        disks.length
          ? disks.map(x => `${x.name} ${Math.round(x.pct)}%`).join(' · ')
          : 'No fixed disks reported');
    } catch (_) {
      // A dropped poll just leaves the last reading on screen
    }
  }

  function startMetrics() {
    const grid = document.getElementById('metricGrid');
    if (!grid) return;
    if (!grid.querySelector('.metric-tile')) {
      grid.innerHTML = METRIC_SERIES.map(metricTileHtml).join('');
    }
    stopMetrics();
    pollMetrics();
    // CPU% is a delta, so the first reading has no baseline — take a second one soon
    setTimeout(() => { if (metricsTimer) pollMetrics(); }, 600);
    metricsTimer = setInterval(pollMetrics, 2000);
  }

  function stopMetrics() {
    if (metricsTimer) clearInterval(metricsTimer);
    metricsTimer = null;
  }

  async function loadSysInfo() {
    const el = document.getElementById('sysInfoList');
    if (!el) return;
    try {
      const d = await (await fetch('/api/status')).json();
      const hostHeading = document.getElementById('sheetHostName');
      if (hostHeading && d.hostname) hostHeading.textContent = d.hostname;
      const rows = [
        ['Workspace', d.cwd],
        ['Model', getSelectedModel()],
        ['Permissions', permissionMode],
        ['OS', `${d.osRelease} · ${d.arch}`],
        ['Uptime', `${Math.floor(d.uptime / 3600)}h ${Math.floor((d.uptime % 3600) / 60)}m`],
        ['Server', `node ${d.nodeVersion} on :${d.port}`],
        ['Router', d.baseUrl],
        ['Active runs', String(d.activeRuns)]
      ];
      el.innerHTML = rows
        .map(([k, v]) => `<dt>${escapeHtml(k)}</dt><dd>${escapeHtml(v == null ? '—' : String(v))}</dd>`)
        .join('');
    } catch (_) {
      el.innerHTML = '<dd>Status unavailable</dd>';
    }
  }

  function updateSidebarTooltips(isCollapsed) {
    const isMobile = window.innerWidth <= 768;
    const title = isMobile
      ? 'Toggle menu'
      : (isCollapsed ? 'Expand sidebar (Ctrl+B)' : 'Collapse sidebar (Ctrl+B)');
    if (sidebarToggle) sidebarToggle.title = title;
    if (navSidebarToggle) navSidebarToggle.title = title;
  }

  // Theme Handling
  function initTheme() {
    const saved = localStorage.getItem('claude-web-theme') || 'dark';
    document.body.className = saved === 'light' ? 'light-theme' : 'dark-theme';
  }

  function toggleTheme() {
    const isDark = document.body.classList.contains('dark-theme');
    const newTheme = isDark ? 'light' : 'dark';
    document.body.className = newTheme === 'light' ? 'light-theme' : 'dark-theme';
    localStorage.setItem('claude-web-theme', newTheme);
    showToast(`Switched to ${newTheme} theme`);
  }

  // ----------------------------------------------------
  // Status & Health
  // ----------------------------------------------------
  async function checkStatus() {
    try {
      const res = await fetch('/api/status');
      const data = await res.json();
      if (data.cwd) {
        const folderName = data.cwd.split(/[\\/]/).pop() || data.cwd;
        const textSpan = workspacePath.querySelector('.path-text');
        if (textSpan) textSpan.textContent = folderName;
        workspacePath.title = `Working Directory: ${data.cwd}`;
      }
    } catch (e) {
      console.warn('Failed to fetch status:', e);
    }
  }

  async function checkOmniroute() {
    try {
      const res = await fetch('/api/omniroute');
      const data = await res.json();
      const statusText = omnirouteBadge.querySelector('.status-text');
      if (data.online) {
        omnirouteBadge.className = 'omniroute-badge online';
        if (statusText) statusText.textContent = 'OmniRoute Online';
        omnirouteBadge.title = 'OmniRoute router running at http://localhost:20128';
      } else {
        omnirouteBadge.className = 'omniroute-badge offline';
        if (statusText) statusText.textContent = 'OmniRoute Offline';
        omnirouteBadge.title = 'OmniRoute router not detected on port 20128';
      }
    } catch (_) {
      omnirouteBadge.className = 'omniroute-badge offline';
    }
  }

  // ----------------------------------------------------
  // Session Management & History Loading
  // ----------------------------------------------------
  async function loadSessions() {
    try {
      const res = await fetch('/api/sessions');
      sessions = await res.json();
      renderSessions();
    } catch (e) {
      console.error('Error loading sessions:', e);
    }
  }

  function renderSessions() {
    sessionsList.innerHTML = '';
    const filtered = sessions.filter(s => {
      if (!sessionSearchQuery) return true;
      const q = sessionSearchQuery.toLowerCase();
      const titleMatch = (s.title || '').toLowerCase().includes(q);
      const promptMatch = (s.lastPrompt || '').toLowerCase().includes(q);
      const idMatch = (s.id || '').toLowerCase().includes(q);
      const modelMatch = (s.model || '').toLowerCase().includes(q);
      return titleMatch || promptMatch || idMatch || modelMatch;
    });

    if (!filtered || filtered.length === 0) {
      sessionsList.innerHTML = `<div class="empty-list">${sessionSearchQuery ? 'No matching conversations' : 'No saved conversations'}</div>`;
      return;
    }

    filtered.forEach(sess => {
      const card = document.createElement('div');
      card.className = `session-card ${sess.id === currentSessionId ? 'active' : ''}`;

      const date = new Date(sess.updatedAt || sess.createdAt);
      const timeStr = date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      const dateStr = date.toLocaleDateString([], { month: 'short', day: 'numeric' });

      card.innerHTML = `
        <div class="session-title-block">
          <span class="session-title-text">${escapeHtml(sess.title || sess.lastPrompt || 'Session ' + sess.id.slice(0, 8))}</span>${sess.running ? ' <span class="status-indicator-dot running" title="Still running"></span>' : ''}
          <span class="session-meta-text">${dateStr} ${timeStr} · ${escapeHtml(sess.model || 'auto')}</span>
        </div>
        <div class="session-actions">
          <button class="session-del-btn" title="Delete Session" data-id="${sess.id}">
            <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2">
              <polyline points="3 6 5 6 21 6"></polyline>
              <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
            </svg>
          </button>
        </div>
      `;

      card.addEventListener('click', (e) => {
        if (e.target.closest('.session-del-btn')) return;
        selectSession(sess);
      });

      const delBtn = card.querySelector('.session-del-btn');
      delBtn.addEventListener('click', async (e) => {
        e.stopPropagation();
        await deleteSession(sess.id);
      });

      sessionsList.appendChild(card);
    });
  }

  async function selectSession(sess) {
    closeMobileSidebar();
    currentSessionId = sess.id;
    currentSessionTitle.textContent = sess.title || 'Session ' + sess.id.slice(0, 8);
    currentSessionIdTag.textContent = sess.id;

    if (sess.model) {
      const optionExists = Array.from(modelSelect.options).some(o => o.value === sess.model);
      if (optionExists) {
        modelSelect.value = sess.model;
        customModelInput.style.display = 'none';
      } else {
        modelSelect.value = '__custom__';
        customModelInput.style.display = 'inline-block';
        customModelInput.value = sess.model;
      }
    }

    renderSessions();
    clearChatUI();
    welcomeScreen.style.display = 'none';
    chatHistory = [];

    // Fetch and restore saved conversation turns!
    try {
      const res = await fetch(`/api/sessions/${sess.id}/messages`);
      const data = await res.json();

      let messagesToLoad = [];
      if (Array.isArray(data) && data.length > 0) {
        if (data[0].prompt !== undefined) {
          // Convert from turns
          data.forEach(turn => {
            if (turn.prompt) {
              messagesToLoad.push({
                role: 'user',
                content: turn.prompt,
                attachments: turn.attachments || [],
                time: turn.timestamp ? new Date(turn.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''
              });
            }
            if (turn.assistant || turn.thinking || (turn.tools && turn.tools.length > 0)) {
              messagesToLoad.push({
                role: 'assistant',
                content: turn.assistant,
                thinking: turn.thinking,
                tools: turn.tools,
                stats: turn.stats,
                time: turn.timestamp ? new Date(turn.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''
              });
            }
          });
        } else {
          messagesToLoad = data;
        }
      } else if (data.messages && data.messages.length > 0) {
        messagesToLoad = data.messages;
      }

      if (messagesToLoad.length > 0) {
        chatHistory = messagesToLoad;
        renderSavedHistory(messagesToLoad);
      } else {
        appendSystemNotice(`Resumed session <code>${sess.id}</code>.`);
      }
    } catch (err) {
      console.warn('Could not load session transcript:', err);
      appendSystemNotice(`Resumed session <code>${sess.id}</code>.`);
    }

    localStorage.setItem(ACTIVE_SESSION_KEY, sess.id);
    promptInput.focus();

    if (sess.running) {
      // The turn is still running on the server: rejoin it instead of showing a stale transcript
      const attached = await attachLiveRun(sess.id);
      if (!attached) {
        sess.running = false;
        selectSession(sess);
      }
      return;
    }
    showToast(`Loaded session: ${sess.title || sess.id.slice(0, 8)}`);
  }

  function renderSavedHistory(messages) {
    messages.forEach(msg => {
      if (msg.role === 'user') {
        appendUserMessage(msg.content, msg.attachments);
      } else if (msg.role === 'assistant') {
        const turn = createAssistantTurn();
        messagesFeed.appendChild(turn.container);

        if (msg.thinking) {
          turn.appendThinking(msg.thinking);
        }

        if (Array.isArray(msg.tools)) {
          msg.tools.forEach(tool => {
            turn.addToolCall(tool);
            if (tool.result) {
              turn.updateToolResult({ tool_use_id: tool.id, content: tool.result });
            }
          });
        }

        if (msg.content) {
          turn.appendText(msg.content);
        }

        if (msg.stats) {
          turn.setResultMetadata(msg.stats);
        }

        turn.finalize();
      }
    });
    scrollToBottom();
  }

  async function renameCurrentSession() {
    if (!currentSessionId) {
      showToast('Start or select a session to rename', 'error');
      return;
    }
    const currentName = currentSessionTitle.textContent;
    const newName = prompt('Enter new session name:', currentName);
    if (!newName || newName.trim() === '' || newName === currentName) return;

    try {
      const res = await fetch('/api/sessions/rename', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: currentSessionId, title: newName.trim() })
      });
      const data = await res.json();
      if (data.success) {
        currentSessionTitle.textContent = newName.trim();
        const sess = sessions.find(s => s.id === currentSessionId);
        if (sess) sess.title = newName.trim();
        renderSessions();
        showToast('Session renamed successfully', 'success');
      } else {
        showToast('Rename failed: ' + (data.error || 'Unknown error'), 'error');
      }
    } catch (err) {
      showToast('Rename error: ' + err.message, 'error');
    }
  }

  async function deleteSession(id) {
    if (!confirm('Are you sure you want to delete this session?')) return;
    try {
      await fetch(`/api/sessions/${id}`, { method: 'DELETE' });
      sessions = sessions.filter(s => s.id !== id);
      showToast('Session deleted');
      if (currentSessionId === id) {
        startNewSession();
      } else {
        renderSessions();
      }
    } catch (e) {
      showToast('Failed to delete session: ' + e.message, 'error');
    }
  }

  function startNewSession() {
    stopSpeaking();
    stopListening();
    closeMobileSidebar();
    currentSessionId = null;
    localStorage.removeItem(ACTIVE_SESSION_KEY);
    currentSessionTitle.textContent = 'New Session';
    currentSessionIdTag.textContent = 'Ready';
    clearChatUI();
    clearAttachments();
    chatHistory = [];
    welcomeScreen.style.display = 'flex';
    renderSessions();
    promptInput.value = '';
    promptInput.focus();
    showToast('Started new session');
  }

  function clearChatUI() {
    stopSpeaking();
    stopListening();
    messagesFeed.innerHTML = '';
  }

  // ----------------------------------------------------
  // Attachments & Upload System
  // ----------------------------------------------------
  function setupDropAndPaste() {
    // Paste handler for prompt textarea (Ctrl+V pictures/files)
    promptInput.addEventListener('paste', async (e) => {
      const items = (e.clipboardData || e.originalEvent.clipboardData).items;
      let hasFile = false;
      for (const item of items) {
        if (item.kind === 'file') {
          const file = item.getAsFile();
          if (file) {
            hasFile = true;
            await handleFileUpload(file);
          }
        }
      }
      if (hasFile) {
        e.preventDefault();
      }
    });

    // Drag & drop on chat container
    ['dragenter', 'dragover'].forEach(eventName => {
      chatContainer.addEventListener(eventName, (e) => {
        e.preventDefault();
        e.stopPropagation();
        chatContainer.classList.add('drag-over');
      });
    });

    ['dragleave', 'drop'].forEach(eventName => {
      chatContainer.addEventListener(eventName, (e) => {
        e.preventDefault();
        e.stopPropagation();
        chatContainer.classList.remove('drag-over');
      });
    });

    chatContainer.addEventListener('drop', async (e) => {
      const files = e.dataTransfer.files;
      if (files && files.length > 0) {
        for (const file of files) {
          await handleFileUpload(file);
        }
      }
    });

    // Upload button click
    uploadBtn.addEventListener('click', () => {
      fileUploadInput.click();
    });

    fileUploadInput.addEventListener('change', async () => {
      if (fileUploadInput.files && fileUploadInput.files.length > 0) {
        for (const file of fileUploadInput.files) {
          await handleFileUpload(file);
        }
        fileUploadInput.value = '';
      }
    });
  }

  async function handleFileUpload(file) {
    if (!file) return;
    showToast(`Uploading ${file.name}...`);
    return new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = async () => {
        try {
          const base64Data = reader.result; // data:image/png;base64,...
          const res = await fetch('/api/upload', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              name: file.name,
              type: file.type,
              data: base64Data
            })
          });

          if (!res.ok) {
            const errText = await res.text();
            let errMsg = `Server returned ${res.status}`;
            try {
              const parsed = JSON.parse(errText);
              if (parsed.error) errMsg = parsed.error;
            } catch (_) {
              if (errText) errMsg = errText;
            }
            showToast(`Upload failed: ${errMsg}`, 'error');
            resolve();
            return;
          }

          const result = await res.json();
          if (result.success) {
            activeAttachments.push({
              id: result.id || result.filename,
              name: result.name || result.originalName || file.name,
              filename: result.filename,
              path: result.path || result.relPath,
              relPath: result.relPath || result.path,
              url: result.url,
              size: result.size,
              isImage: result.isImage,
              type: file.type
            });
            renderAttachmentTray();
            showToast(`Attached ${file.name}`, 'success');
          } else {
            showToast(`Upload failed: ${result.error || 'Unknown error'}`, 'error');
          }
        } catch (err) {
          showToast(`Upload error: ${err.message}`, 'error');
        }
        resolve();
      };
      reader.onerror = () => {
        showToast('Error reading file from disk', 'error');
        resolve();
      };
      reader.readAsDataURL(file);
    });
  }

  function renderAttachmentTray() {
    attachmentTray.innerHTML = '';
    if (activeAttachments.length === 0) {
      attachmentTray.style.display = 'none';
      return;
    }

    attachmentTray.style.display = 'flex';
    activeAttachments.forEach((att, index) => {
      const pill = document.createElement('div');
      pill.className = 'attachment-pill';

      const thumbHtml = att.isImage && att.url
        ? `<img src="${att.url}" class="attachment-thumb" alt="thumb">`
        : `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline></svg>`;

      pill.innerHTML = `
        ${thumbHtml}
        <span class="attachment-pill-name" title="${escapeHtml(att.name)}">${escapeHtml(att.name)}</span>
        <button class="attachment-remove-btn" title="Remove attachment">✕</button>
      `;

      pill.querySelector('.attachment-remove-btn').addEventListener('click', (e) => {
        e.stopPropagation();
        activeAttachments.splice(index, 1);
        renderAttachmentTray();
      });

      // Clicking attachment pill opens visualizer modal
      pill.addEventListener('click', () => {
        openFileModal(att.relPath);
      });

      attachmentTray.appendChild(pill);
    });
  }

  function clearAttachments() {
    activeAttachments = [];
    renderAttachmentTray();
  }

  // ----------------------------------------------------
  // Export Chat to Markdown
  // ----------------------------------------------------
  function exportChatMarkdown() {
    if (!chatHistory || chatHistory.length === 0) {
      showToast('No conversation history to export', 'error');
      return;
    }

    let md = `# Claude Code Session: ${currentSessionTitle.textContent}\n`;
    md += `*Session ID:* \`${currentSessionId || 'New Session'}\`\n`;
    md += `*Date:* ${new Date().toLocaleString()}\n`;
    md += `*Target Model:* ${getSelectedModel()}\n\n---\n\n`;

    chatHistory.forEach(item => {
      if (item.role === 'user') {
        md += `### 👤 User (${item.time})\n\n${item.content}\n\n`;
        if (item.attachments && item.attachments.length > 0) {
          md += `*Attachments:*\n`;
          item.attachments.forEach(a => {
            md += `- [${a.name}](${a.relPath || a.url})\n`;
          });
          md += '\n';
        }
      } else if (item.role === 'assistant') {
        md += `### 🤖 Claude Code (${item.time})\n\n`;
        if (item.thinking) {
          md += `<details><summary>Thinking Process</summary>\n\n\`\`\`\n${item.thinking}\n\`\`\`\n\n</details>\n\n`;
        }
        md += `${item.content}\n\n`;
      }
    });

    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const safeTitle = (currentSessionTitle.textContent || 'session').replace(/[^a-zA-Z0-9_-]/g, '_');
    a.download = `${safeTitle}-${Date.now()}.md`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast('Exported session to Markdown file', 'success');
  }

  function getSelectedModel() {
    if (modelSelect.value === '__custom__') {
      return customModelInput.value.trim() || 'free-coding';
    }
    return modelSelect.value;
  }

  // ----------------------------------------------------
  // File Explorer & Visualizer Modal
  // ----------------------------------------------------
  async function loadFiles() {
    try {
      const res = await fetch('/api/files');
      const data = await res.json();
      renderFileTree(data.tree, filesTree);
    } catch (e) {
      filesTree.innerHTML = '<div class="empty-list">Error loading files</div>';
    }
  }

  function renderFileTree(items, container) {
    container.innerHTML = '';
    if (!items || items.length === 0) {
      container.innerHTML = '<div class="empty-list">No files found</div>';
      return;
    }

    items.forEach(item => {
      const row = document.createElement('div');
      row.className = `tree-row ${item.type === 'directory' ? 'directory' : 'file'}`;

      const icon = item.type === 'directory'
        ? `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path></svg>`
        : `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline></svg>`;

      row.innerHTML = `${icon}<span>${escapeHtml(item.name)}</span>`;

      if (item.type === 'directory') {
        const nestedContainer = document.createElement('div');
        nestedContainer.className = 'tree-nested';
        nestedContainer.style.display = 'none';

        row.addEventListener('click', () => {
          const isOpen = nestedContainer.style.display === 'flex';
          nestedContainer.style.display = isOpen ? 'none' : 'flex';
        });

        if (item.children && item.children.length > 0) {
          renderFileTree(item.children, nestedContainer);
        }

        container.appendChild(row);
        container.appendChild(nestedContainer);
      } else {
        row.addEventListener('click', () => openFileModal(item.path));
        container.appendChild(row);
      }
    });
  }

  async function openFileModal(relPath) {
    if (!relPath) return;
    const cleanPath = String(relPath).replace(/^[/\\]+/, '');
    try {
      modalFileName.textContent = cleanPath;
      modalFileContent.textContent = 'Loading file...';
      modalFileSize.textContent = '';
      modalTabsGroup.style.display = 'none';
      modalCodeContainer.style.display = 'block';
      modalPreviewContainer.style.display = 'none';
      modalImageContainer.style.display = 'none';
      fileModal.classList.add('active');

      const res = await fetch(`/api/file?path=${encodeURIComponent(cleanPath)}`);
      const data = await res.json();

      if (data.error) {
        showToast(`File error: ${data.error}`, 'error');
        modalFileContent.textContent = 'Error: ' + data.error;
        return;
      }

      currentModalFileData = data;
      modalFileSize.textContent = `${(data.size / 1024).toFixed(1)} KB`;

      const ext = (cleanPath.split('.').pop() || '').toLowerCase();
      const isImg = data.isImage || ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'ico'].includes(ext);
      const isMd = ['md', 'markdown'].includes(ext);
      const isHtml = ['html', 'htm'].includes(ext);

      if (isImg && data.dataUrl) {
        // Show Image View
        modalCodeContainer.style.display = 'none';
        modalPreviewContainer.style.display = 'none';
        modalImageContainer.style.display = 'flex';
        modalImagePreview.src = data.dataUrl;
      } else if (isMd || isHtml) {
        // Show Tabs (Code + Preview)
        modalTabsGroup.style.display = 'flex';
        modalTabCode.classList.add('active');
        modalTabPreview.classList.remove('active');
        modalCodeContainer.style.display = 'block';
        modalPreviewContainer.style.display = 'none';
        modalFileContent.textContent = data.content;

        if (typeof hljs !== 'undefined') {
          hljs.highlightElement(modalFileContent);
        }
      } else {
        // Standard Code View
        modalCodeContainer.style.display = 'block';
        modalFileContent.textContent = data.content;
        if (typeof hljs !== 'undefined') {
          hljs.highlightElement(modalFileContent);
        }
      }
    } catch (err) {
      modalFileContent.textContent = 'Failed to load file: ' + err.message;
    }
  }

  function switchModalTab(tab) {
    if (!currentModalFileData) return;
    if (tab === 'code') {
      modalTabCode.classList.add('active');
      modalTabPreview.classList.remove('active');
      modalCodeContainer.style.display = 'block';
      modalPreviewContainer.style.display = 'none';
    } else if (tab === 'preview') {
      modalTabPreview.classList.add('active');
      modalTabCode.classList.remove('active');
      modalCodeContainer.style.display = 'none';
      modalPreviewContainer.style.display = 'block';

      const ext = (currentModalFileData.path.split('.').pop() || '').toLowerCase();
      if (['md', 'markdown'].includes(ext)) {
        modalPreviewContainer.innerHTML = typeof marked !== 'undefined'
          ? marked.parse(currentModalFileData.content)
          : escapeHtml(currentModalFileData.content);
      } else if (['html', 'htm'].includes(ext)) {
        modalPreviewContainer.innerHTML = currentModalFileData.content;
      }
    }
  }

  // ----------------------------------------------------
  // Chat Execution & Real-Time Streaming
  // ----------------------------------------------------
  // Read an SSE response body and hand each parsed event to onEvent.
  async function consumeStream(response, onEvent) {
    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    let currentEvent = 'message';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop(); // keep last incomplete line

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;

        if (trimmed.startsWith('event:')) {
          currentEvent = trimmed.replace('event:', '').trim();
        } else if (trimmed.startsWith('data:')) {
          const jsonStr = trimmed.replace('data:', '').trim();
          let data;
          try {
            data = JSON.parse(jsonStr);
          } catch (err) {
            console.warn('Failed to parse SSE data:', jsonStr);
            continue;
          }
          onEvent(currentEvent, data);
        }
      }
    }
  }

  // Rejoin a chat turn still running on the server (after a refresh or a tab switch).
  // Returns false when the run has already ended, so the caller can reload the transcript.
  async function attachLiveRun(sessionId) {
    if (isRunning) return false;
    setRunning(true);
    activeAbortController = new AbortController();
    let turn = null;
    try {
      const response = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/stream`, {
        signal: activeAbortController.signal
      });
      if (!response.ok) return false;

      await consumeStream(response, (event, data) => {
        if (event === 'run') {
          // First event of every run carries the prompt; render it as the user's turn
          appendUserMessage(data.prompt || '', []);
          turn = createAssistantTurn();
          messagesFeed.appendChild(turn.container);
          scrollToBottom();
          return;
        }
        if (turn) handleStreamEvent(event, data, turn);
      });
      return true;
    } catch (err) {
      if (err.name === 'AbortError') {
        if (turn) turn.setStatus('Stopped by user');
      } else if (turn) {
        turn.showError(err.message);
      }
      return true;
    } finally {
      setRunning(false);
      activeAbortController = null;
      if (turn) {
        turn.finalize();
        chatHistory.push({
          role: 'assistant',
          content: turn.getFinalText(),
          thinking: turn.getFinalThinking(),
          tools: turn.getToolRecords(),
          stats: turn.getStats(),
          time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        });
      }
      await loadSessions();
      await loadFiles();
    }
  }

  // ----------------------------------------------------
  // Follow-up queue and /btw side questions
  // ----------------------------------------------------
  const promptQueue = [];
  const queueTray = document.getElementById('queueTray');
  let drainTimer = null;

  function renderQueue() {
    if (!queueTray) return;
    queueTray.hidden = promptQueue.length === 0;
    queueTray.innerHTML = promptQueue.map((q, i) => `
      <div class="queue-item">
        <span class="queue-badge">${i === 0 ? 'Next' : 'Queued'}</span>
        <span class="queue-text">${escapeHtml(q.text || (q.attachments.length + ' attachment(s)'))}</span>
        <button type="button" class="queue-edit" data-i="${i}" title="Move back into the message box">Edit</button>
        <button type="button" class="queue-remove" data-i="${i}" title="Remove from queue">✕</button>
      </div>`).join('');
  }

  if (queueTray) {
    queueTray.addEventListener('click', (e) => {
      const btn = e.target.closest('button');
      if (!btn) return;
      const i = Number(btn.dataset.i);
      const [item] = promptQueue.splice(i, 1);
      if (item && btn.classList.contains('queue-edit')) {
        promptInput.value = item.text;
        promptInput.dispatchEvent(new Event('input'));
        promptInput.focus();
      }
      renderQueue();
    });
  }

  function drainQueue() {
    clearTimeout(drainTimer);
    if (!promptQueue.length) return;
    // Let the finished turn settle before the next one starts
    drainTimer = setTimeout(() => {
      if (isRunning || !promptQueue.length) return;
      const next = promptQueue.shift();
      renderQueue();
      submitPrompt(next);
    }, 600);
  }

  function pulseSend() {
    const box = document.querySelector('.prompt-box');
    if (!box) return;
    box.classList.remove('just-sent');
    void box.offsetWidth;
    box.classList.add('just-sent');
  }

  function recentContext() {
    const lines = [];
    chatHistory.slice(-6).forEach(m => {
      if (m.content) lines.push(`${m.role === 'user' ? 'User' : 'Assistant'}: ${String(m.content).slice(0, 1500)}`);
    });
    const live = messagesFeed.querySelector('.turn-assistant.is-working .assistant-prose');
    if (live && live.textContent.trim()) lines.push('Assistant (still working): ' + live.textContent.trim().slice(-1500));
    return lines.join('\n\n');
  }

  async function askAside(question) {
    welcomeScreen.style.display = 'none';
    const card = document.createElement('div');
    card.className = 'turn-aside is-working';
    card.innerHTML = `
      <div class="aside-head">
        <span class="aside-tag">By the way</span>
        <span class="aside-q">${escapeHtml(question)}</span>
        <button type="button" class="aside-close" title="Dismiss">✕</button>
      </div>
      <div class="aside-body assistant-prose"></div>`;
    card.querySelector('.aside-close').addEventListener('click', () => {
      card.classList.add('leaving');
      setTimeout(() => card.remove(), 280);
    });
    messagesFeed.appendChild(card);
    scrollToBottom();
    const body = card.querySelector('.aside-body');
    let raw = '';
    try {
      const res = await fetch('/api/aside', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question, context: recentContext(), model: getSelectedModel() })
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || `HTTP ${res.status}`);
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        raw += decoder.decode(value, { stream: true });
        body.innerHTML = typeof marked !== 'undefined' ? marked.parse(raw) : escapeHtml(raw);
        scrollToBottom();
      }
      if (!raw.trim()) body.textContent = 'No answer came back. Try asking again.';
      addCopyButtonsToCodeBlocks(body);
    } catch (err) {
      body.innerHTML = `<p class="aside-error">Side question failed: ${escapeHtml(err.message)}</p>`;
    } finally {
      card.classList.remove('is-working');
    }
  }

  async function submitPrompt(queued) {
    stopSpeaking();
    stopListening();
    const fromQueue = queued && typeof queued === 'object' && 'text' in queued;
    const text = fromQueue ? queued.text : promptInput.value.trim();

    // /btw <question>: quick answer on the side, never touches the running task
    const btw = !fromQueue && text.match(/^\/btw\b\s*([\s\S]*)$/i);
    if (btw) {
      if (!btw[1].trim()) { showToast('Type your question after /btw', 'info'); return; }
      promptInput.value = '';
      resetTextareaHeight();
      pulseSend();
      askAside(btw[1].trim());
      return;
    }

    if (!fromQueue && isRunning) {
      if (!text && activeAttachments.length === 0) return;
      promptQueue.push({ text, attachments: [...activeAttachments] });
      clearAttachments();
      promptInput.value = '';
      resetTextareaHeight();
      pulseSend();
      renderQueue();
      showToast('Queued. It sends when Claude finishes.', 'info');
      return;
    }
    if (fromQueue) {
      activeAttachments = [...queued.attachments];
    }
    if ((!text && activeAttachments.length === 0) || isRunning) return;
    pulseSend();

    promptInput.value = '';
    resetTextareaHeight();
    welcomeScreen.style.display = 'none';

    const attachmentsToSend = [...activeAttachments];
    clearAttachments();

    const timeStr = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    chatHistory.push({
      role: 'user',
      content: text,
      attachments: attachmentsToSend,
      time: timeStr
    });

    // 1. Add User Message to UI
    appendUserMessage(text, attachmentsToSend);

    // 2. Prepare Assistant Message turn in UI
    const turn = createAssistantTurn();
    messagesFeed.appendChild(turn.container);
    scrollToBottom();

    // 3. Set Running State
    setRunning(true);
    activeAbortController = new AbortController();

    try {
      const chosenModel = getSelectedModel();
      const payload = {
        prompt: text,
        attachments: attachmentsToSend,
        sessionId: currentSessionId,
        permissionMode: permissionMode,
        model: chosenModel
      };

      const response = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: activeAbortController.signal
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}: ${await response.text()}`);
      }

      await consumeStream(response, (event, data) => handleStreamEvent(event, data, turn));
    } catch (err) {
      if (err.name === 'AbortError') {
        turn.setStatus('Stopped by user');
        showToast('Execution stopped by user', 'info');
      } else {
        turn.showError(err.message);
        showToast('Error: ' + err.message, 'error');
      }
    } finally {
      setRunning(false);
      activeAbortController = null;
      turn.finalize();

      chatHistory.push({
        role: 'assistant',
        content: turn.getFinalText(),
        thinking: turn.getFinalThinking(),
        tools: turn.getToolRecords(),
        stats: turn.getStats(),
        time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      });

      await loadSessions();
      await loadFiles();
    }
  }

  // Handle Event from Claude Code (stream_event, claude, done, error)
  function handleStreamEvent(event, data, turn) {
    // 1. Real-time delta streaming from Claude CLI!
    if (event === 'stream_event') {
      if (data.type === 'content_block_delta') {
        if (data.delta && data.delta.type === 'text_delta') {
          turn.appendTextDelta(data.delta.text);
        } else if (data.delta && data.delta.type === 'thinking_delta') {
          turn.appendThinking(data.delta.thinking);
        }
      }
      return;
    }

    // 2. Structured Claude events (init, assistant, user/tool_result, result)
    if (event === 'claude') {
      if (data.type === 'system' && data.subtype === 'init') {
        if (data.session_id) {
          currentSessionId = data.session_id;
          currentSessionIdTag.textContent = data.session_id;
          localStorage.setItem(ACTIVE_SESSION_KEY, data.session_id);
          // The server lists the chat as soon as it has an id; show it now
          loadSessions();
        }
      }

      if (data.type === 'assistant' && data.message && Array.isArray(data.message.content)) {
        for (const part of data.message.content) {
          if (part.type === 'thinking') {
            turn.setThinkingContent(part.thinking);
          } else if (part.type === 'tool_use') {
            turn.addToolCall(part);
          } else if (part.type === 'text') {
            // Full message text delivered at the end of block
            turn.appendText(part.text);
          }
        }
      }

      if (data.type === 'user' && data.message && Array.isArray(data.message.content)) {
        for (const part of data.message.content) {
          if (part.type === 'tool_result') {
            turn.updateToolResult(part);
          }
        }
      }

      if (data.type === 'result') {
        turn.setResultMetadata(data);
      }
    } else if (event === 'done') {
      turn.setStatus('Done');
    } else if (event === 'error') {
      turn.showError(data.message);
    }
  }

  // ----------------------------------------------------
  // UI Component: Assistant Turn Builder
  // ----------------------------------------------------
  function createAssistantTurn() {
    const container = document.createElement('div');
    container.className = 'turn-assistant is-working';

    const avatar = document.createElement('div');
    avatar.className = 'assistant-badge-avatar';
    avatar.innerHTML = `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5"/></svg>`;

    const contentCard = document.createElement('div');
    contentCard.className = 'assistant-content-card';

    // Thinking Accordion
    const thinkingBox = document.createElement('div');
    thinkingBox.className = 'thinking-accordion';
    thinkingBox.style.display = 'none';
    thinkingBox.innerHTML = `
      <div class="thinking-accordion-header">
        <div class="thinking-label">
          <span class="thinking-spark">⚡</span>
          <span>Thinking process</span>
        </div>
        <span class="toggle-icon">▼</span>
      </div>
      <div class="thinking-accordion-content"></div>
    `;
    const thinkingContent = thinkingBox.querySelector('.thinking-accordion-content');
    const thinkingHeader = thinkingBox.querySelector('.thinking-accordion-header');
    thinkingHeader.addEventListener('click', () => {
      const isVisible = thinkingContent.style.display !== 'none';
      thinkingContent.style.display = isVisible ? 'none' : 'block';
      thinkingBox.querySelector('.toggle-icon').textContent = isVisible ? '▶' : '▼';
    });

    // Tool Cards Box Container
    const toolsBox = document.createElement('div');
    toolsBox.className = 'tools-box-list';
    toolsBox.style.display = 'flex';
    toolsBox.style.flexDirection = 'column';
    toolsBox.style.gap = '8px';

    // Prose Markdown Container
    const proseContainer = document.createElement('div');
    proseContainer.className = 'assistant-prose';

    // Footer Metadata
    const footer = document.createElement('div');
    footer.className = 'turn-meta-footer';
    footer.style.display = 'none';

    contentCard.appendChild(thinkingBox);
    contentCard.appendChild(toolsBox);
    contentCard.appendChild(proseContainer);
    contentCard.appendChild(footer);

    container.appendChild(avatar);
    container.appendChild(contentCard);

    let rawMarkdown = '';
    let rawThinking = '';
    let resultStats = null;
    const activeToolCards = new Map();
    const toolRecords = [];

    return {
      container,
      appendThinking(text) {
        if (!text) return;
        rawThinking += text;
        thinkingBox.style.display = 'block';
        thinkingContent.textContent = rawThinking;
        scrollToBottom();
      },
      setThinkingContent(text) {
        if (!text) return;
        rawThinking = text;
        thinkingBox.style.display = 'block';
        thinkingContent.textContent = text;
        scrollToBottom();
      },
      addToolCall(toolPart) {
        const card = document.createElement('div');
        card.className = 'tool-box';
        const targetDesc = getToolTargetDescription(toolPart);

        card.innerHTML = `
          <div class="tool-box-header">
            <div class="tool-box-left">
              <span class="tool-type-badge ${escapeHtml(toolPart.name)}">${escapeHtml(toolPart.name)}</span>
              <span class="tool-target-text">${escapeHtml(targetDesc)}</span>
            </div>
            <div class="tool-box-right">
              <span class="tool-status-icon">⏳</span>
              <span class="arrow-indicator">▼</span>
            </div>
          </div>
          <div class="tool-box-body" style="display: none;">${escapeHtml(JSON.stringify(toolPart.input, null, 2))}</div>
        `;

        const header = card.querySelector('.tool-box-header');
        const bodyEl = card.querySelector('.tool-box-body');
        header.addEventListener('click', () => {
          const isHidden = bodyEl.style.display === 'none';
          bodyEl.style.display = isHidden ? 'block' : 'none';
          card.querySelector('.arrow-indicator').textContent = isHidden ? '▲' : '▼';
        });

        toolsBox.appendChild(card);
        activeToolCards.set(toolPart.id, { card, toolPart, bodyEl });
        toolRecords.push({ ...toolPart, result: null });
        scrollToBottom();
      },
      updateToolResult(resultPart) {
        const toolData = activeToolCards.get(resultPart.tool_use_id);
        if (toolData) {
          const { card, toolPart, bodyEl } = toolData;
          card.querySelector('.tool-status-icon').textContent = '✓';
          card.querySelector('.tool-status-icon').style.color = 'var(--emerald)';

          const rec = toolRecords.find(r => r.id === resultPart.tool_use_id);
          if (rec) rec.result = resultPart.content;

          // Format output
          let content = typeof resultPart.content === 'string'
            ? resultPart.content
            : JSON.stringify(resultPart.content, null, 2);

          // If Edit tool, format visual diff lines
          if (toolPart.name === 'Edit' && toolPart.input) {
            bodyEl.innerHTML = formatDiffView(toolPart.input.old_string, toolPart.input.new_string);
          } else {
            bodyEl.textContent = content;
          }
          bodyEl.style.display = 'block';
          card.querySelector('.arrow-indicator').textContent = '▲';
        }
        scrollToBottom();
      },
      appendTextDelta(delta) {
        rawMarkdown += delta;
        renderMarkdown();
      },
      appendText(fullText) {
        if (!fullText) return;
        // Avoid duplicate appends if delta was already streaming
        if (fullText.length > rawMarkdown.length) {
          rawMarkdown = fullText;
        } else if (!rawMarkdown) {
          rawMarkdown = fullText;
        }
        renderMarkdown();
      },
      setResultMetadata(result) {
        resultStats = result;
        renderFooter();
      },
      setStatus(status) {
        activeStatusPill.textContent = status;
      },
      showError(errText) {
        const errDiv = document.createElement('div');
        errDiv.style.backgroundColor = 'var(--rose-subtle)';
        errDiv.style.color = 'var(--rose)';
        errDiv.style.padding = '8px 12px';
        errDiv.style.borderRadius = 'var(--radius-xs)';
        errDiv.style.fontSize = '12px';
        errDiv.textContent = 'Error: ' + errText;
        contentCard.appendChild(errDiv);
      },
      getFinalText() {
        return rawMarkdown || 'Done';
      },
      getFinalThinking() {
        return rawThinking;
      },
      getToolRecords() {
        return toolRecords;
      },
      getStats() {
        return resultStats;
      },
      finalize(skipVoice = false) {
        container.classList.remove('is-working');
        if (!rawMarkdown && toolsBox.children.length === 0) {
          proseContainer.textContent = 'Completed (no text output).';
        }
        renderFooter();
        if (!skipVoice && voiceModeEnabled && rawMarkdown) {
          const speakBtn = footer.querySelector('.turn-speak-btn');
          speakText(rawMarkdown, speakBtn);
        }
      }
    };

    function renderFooter() {
      footer.style.display = 'flex';
      let statsHtml = '';
      if (resultStats) {
        const duration = (resultStats.duration_ms / 1000).toFixed(2);
        const cost = resultStats.total_cost_usd ? `$${resultStats.total_cost_usd.toFixed(4)}` : '';
        const inTokens = resultStats.usage ? resultStats.usage.input_tokens : 0;
        const outTokens = resultStats.usage ? resultStats.usage.output_tokens : 0;
        statsHtml = `
          <span>⏱️ ${duration}s</span>
          <span>🪙 ${inTokens.toLocaleString()} in / ${outTokens.toLocaleString()} out</span>
          ${cost ? `<span>💵 ${cost}</span>` : ''}
        `;
      }

      footer.innerHTML = `
        <div class="turn-meta-stats">${statsHtml}</div>
        <div class="turn-meta-actions">
          <button class="turn-speak-btn" title="Read aloud / Mute (Speech synthesis)">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon>
              <path d="M19.07 4.93a10 10 0 0 1 0 14.14"></path>
              <path d="M15.54 8.46a5 5 0 0 1 0 7.07"></path>
            </svg>
            <span>Read</span>
          </button>
          <span style="color: var(--emerald)">✓ Completed</span>
        </div>
      `;

      const speakBtn = footer.querySelector('.turn-speak-btn');
      if (speakBtn) {
        speakBtn.addEventListener('click', () => {
          toggleSpeech(rawMarkdown, speakBtn);
        });
      }
    }

    function renderMarkdown() {
      if (typeof marked !== 'undefined') {
        proseContainer.innerHTML = marked.parse(rawMarkdown);
        addCopyButtonsToCodeBlocks(proseContainer);
      } else {
        proseContainer.textContent = rawMarkdown;
      }
      scrollToBottom();
    }
  }

  function getToolTargetDescription(toolPart) {
    const input = toolPart.input || {};
    if (input.command) return input.command.length > 50 ? input.command.slice(0, 50) + '...' : input.command;
    if (input.file_path) return input.file_path.split(/[\\/]/).pop();
    if (input.pattern) return `"${input.pattern}"`;
    return '';
  }

  function formatDiffView(oldStr, newStr) {
    if (!oldStr && !newStr) return '';
    let html = '<div class="diff-container">';
    if (oldStr) {
      oldStr.split('\n').forEach(line => {
        html += `<div class="diff-row del">- ${escapeHtml(line)}</div>`;
      });
    }
    if (newStr) {
      newStr.split('\n').forEach(line => {
        html += `<div class="diff-row add">+ ${escapeHtml(line)}</div>`;
      });
    }
    html += '</div>';
    return html;
  }

  function addCopyButtonsToCodeBlocks(container) {
    const pres = container.querySelectorAll('pre');
    pres.forEach(pre => {
      if (pre.querySelector('.code-topbar')) return;
      const code = pre.querySelector('code');
      const langClass = Array.from(code.classList).find(c => c.startsWith('language-'));
      const lang = langClass ? langClass.replace('language-', '') : 'code';

      const topbar = document.createElement('div');
      topbar.className = 'code-topbar';
      topbar.innerHTML = `
        <span>${escapeHtml(lang)}</span>
        <button class="code-copy-btn">Copy</button>
      `;

      const copyBtn = topbar.querySelector('.code-copy-btn');
      copyBtn.addEventListener('click', () => {
        navigator.clipboard.writeText(code.innerText).then(() => {
          copyBtn.textContent = 'Copied!';
          showToast('Code copied to clipboard', 'success');
          setTimeout(() => (copyBtn.textContent = 'Copy'), 1800);
        });
      });

      pre.insertBefore(topbar, code);
    });
  }

  function appendUserMessage(text, attachments = []) {
    const turn = document.createElement('div');
    turn.className = 'turn-user';

    let html = `<div class="user-message-card">${escapeHtml(text)}</div>`;

    if (attachments && attachments.length > 0) {
      html += `<div class="user-attachments-grid">`;
      attachments.forEach(att => {
        const thumbHtml = att.isImage && att.url
          ? `<img src="${att.url}" class="user-attachment-thumb" alt="thumb">`
          : `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline></svg>`;

        html += `
          <div class="user-attachment-card" data-path="${escapeHtml(att.relPath)}">
            ${thumbHtml}
            <span>${escapeHtml(att.name)}</span>
          </div>
        `;
      });
      html += `</div>`;
    }

    turn.innerHTML = html;

    // Attach click listener to view attached files in modal
    turn.querySelectorAll('.user-attachment-card').forEach(card => {
      card.addEventListener('click', () => {
        const relPath = card.getAttribute('data-path');
        if (relPath) openFileModal(relPath);
      });
    });

    messagesFeed.appendChild(turn);
    scrollToBottom();
  }

  function appendSystemNotice(html) {
    const div = document.createElement('div');
    div.style.textAlign = 'center';
    div.style.fontSize = '12px';
    div.style.color = 'var(--text-faint)';
    div.style.margin = '10px 0';
    div.innerHTML = html;
    messagesFeed.appendChild(div);
  }

  async function stopExecution() {
    stopSpeaking();
    stopListening();
    if (!isRunning) return;
    if (promptQueue.length) {
      const pending = promptQueue.splice(0).map(q => q.text).filter(Boolean).join('\n\n');
      if (pending) promptInput.value = [pending, promptInput.value].filter(Boolean).join('\n\n');
      promptInput.dispatchEvent(new Event('input'));
      renderQueue();
      showToast('Stopped. Queued messages are back in the box.', 'info');
    }
    try {
      await fetch('/api/stop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: currentSessionId })
      });
      if (activeAbortController) {
        activeAbortController.abort();
      }
      showToast('Stopping active process...', 'info');
    } catch (e) {
      console.error('Error stopping:', e);
    }
  }

  function setRunning(running) {
    isRunning = running;
    sendBtn.style.display = running ? 'none' : 'inline-flex';
    stopBtn.style.display = running ? 'inline-flex' : 'none';
    // The box stays open while Claude works: Enter queues a follow-up, /btw asks on the side
    promptInput.disabled = false;
    sendBtn.style.display = 'inline-flex';
    promptInput.placeholder = running
      ? 'Keep typing: Enter queues a follow-up, /btw asks a quick side question'
      : 'Ask Claude Code to build, edit or run something…';
    document.body.classList.toggle('is-running', running);
    activeStatusPill.textContent = running ? 'Claude is working...' : 'Ready';
    if (!running) drainQueue();
    if (statusDot) {
      statusDot.className = `status-indicator-dot ${running ? 'running' : 'idle'}`;
    }
  }

  function scrollToBottom() {
    chatContainer.scrollTop = chatContainer.scrollHeight;
  }

  function setupTextareaAutoGrow() {
    promptInput.addEventListener('input', () => {
      promptInput.style.height = 'auto';
      promptInput.style.height = Math.min(promptInput.scrollHeight, 180) + 'px';
    });
  }

  function resetTextareaHeight() {
    promptInput.style.height = 'auto';
  }

  // ----------------------------------------------------
  // Event Bindings
  // ----------------------------------------------------
  function bindEvents() {
    // Send on button click
    sendBtn.addEventListener('click', () => submitPrompt());

    // Stop on button click
    stopBtn.addEventListener('click', stopExecution);

    // Keydown in input: Enter to send, Shift+Enter for newline
    promptInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        submitPrompt();
      }
    });

    // New Session
    newChatBtn.addEventListener('click', startNewSession);

    // Rename Session
    if (renameSessionBtn) {
      renameSessionBtn.addEventListener('click', renameCurrentSession);
    }

    // Export Chat
    if (exportChatBtn) {
      exportChatBtn.addEventListener('click', exportChatMarkdown);
    }

    // Filter Sessions
    if (sessionSearchInput) {
      sessionSearchInput.addEventListener('input', (e) => {
        sessionSearchQuery = e.target.value;
        renderSessions();
      });
    }

    // Model Selector Custom Mode Toggle
    if (modelSelect) {
      modelSelect.addEventListener('change', (e) => {
        if (e.target.value === '__custom__') {
          customModelInput.style.display = 'inline-block';
          customModelInput.focus();
        } else {
          customModelInput.style.display = 'none';
        }
      });
    }

    // Clear Chat
    clearChatBtn.addEventListener('click', () => {
      clearChatUI();
      chatHistory = [];
      welcomeScreen.style.display = 'flex';
      showToast('Cleared conversation view');
    });

    // Theme Toggle
    themeToggle.addEventListener('click', toggleTheme);

    // Cosmic Wallpaper Toggle
    const cosmicToggleBtn = document.getElementById('cosmicToggleBtn');
    const cosmicToggleLabel = document.getElementById('cosmicToggleLabel');

    function updateCosmicButtonUI() {
      if (!cosmicToggleBtn || !window.CosmicWallpaper) return;
      const mode = window.CosmicWallpaper.getMode();
      cosmicToggleBtn.classList.toggle('active', mode !== 'off');
      if (cosmicToggleLabel) {
        if (mode === 'full') cosmicToggleLabel.textContent = 'Signals';
        else if (mode === 'stars') cosmicToggleLabel.textContent = 'Traces';
        else cosmicToggleLabel.textContent = 'Off';
      }
      cosmicToggleBtn.title = `Live background: ${mode === 'full' ? 'Signals' : mode === 'stars' ? 'Traces only' : 'Off'} (Click to cycle)`;
    }

    if (cosmicToggleBtn) {
      updateCosmicButtonUI();
      cosmicToggleBtn.addEventListener('click', () => {
        if (!window.CosmicWallpaper) return;
        const newMode = window.CosmicWallpaper.cycleMode();
        updateCosmicButtonUI();
        const modeLabels = {
          full: 'Signals (traces and pulses)',
          stars: 'Traces only',
          off: 'Disabled'
        };
        showToast(`Background: ${modeLabels[newMode] || newMode}`);
      });
    }

    // Voice Mode & Voice Input Toggles
    if (voiceModeBtn) {
      voiceModeBtn.addEventListener('click', toggleVoiceMode);
    }
    if (voiceInputBtn) {
      voiceInputBtn.addEventListener('click', toggleListening);
    }
    if (voiceSelect) {
      voiceSelect.addEventListener('change', () => {
        selectedVoiceURI = voiceSelect.value;
        localStorage.setItem('claude-web-voice-uri', selectedVoiceURI);
        const chosen = getBestVoice();
        const vName = chosen ? chosen.name : 'Auto (Best)';
        showToast(`Voice set to: ${vName}`, 'info');
        if (window.speechSynthesis) {
          stopSpeaking();
          const preview = new SpeechSynthesisUtterance('Voice set to ' + (chosen ? chosen.name.replace(/Microsoft |Google /g, '') : 'auto'));
          if (chosen) preview.voice = chosen;
          preview.rate = 1.05;
          try { window.speechSynthesis.speak(preview); } catch (_) {}
        }
      });
    }

    // Sidebar Toggles
    if (sidebarToggle) {
      sidebarToggle.addEventListener('click', () => toggleSidebar());
    }
    if (navSidebarToggle) {
      navSidebarToggle.addEventListener('click', () => toggleSidebar());
    }
    if (mobileMenuBtn) {
      mobileMenuBtn.addEventListener('click', () => toggleSidebar());
    }
    if (sidebarBackdrop) {
      sidebarBackdrop.addEventListener('click', closeMobileSidebar);
    }

    initSwipeNav();

    // Control Center
    navMenuTrigger.addEventListener('click', () => setSheet(!sheetOpen));
    document.getElementById('sheetCloseBtn').addEventListener('click', () => setSheet(false));
    sheetBackdrop.addEventListener('click', () => setSheet(false));
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && sheetOpen) setSheet(false);
    });

    // Window resize handler to maintain consistent sidebar state across breakpoints
    window.addEventListener('resize', () => {
      if (window.innerWidth > 768) {
        closeMobileSidebar();
        const saved = localStorage.getItem('claude-web-sidebar-collapsed');
        sidebar.classList.toggle('collapsed', saved === 'true');
        updateSidebarTooltips(saved === 'true');
      } else {
        sidebar.classList.remove('collapsed');
        updateSidebarTooltips(false);
      }
    });

    // OmniRoute status click to re-check
    omnirouteBadge.addEventListener('click', async () => {
      showToast('Checking OmniRoute router status...');
      await checkOmniroute();
    });

    // Tabs inside sidebar (Sessions vs Files)
    document.querySelectorAll('.tab-item').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.tab-item').forEach(b => b.classList.remove('active'));
        document.querySelectorAll('.tab-panel').forEach(c => c.classList.remove('active'));
        btn.classList.add('active');
        const targetTab = document.getElementById(btn.dataset.tab);
        if (targetTab) targetTab.classList.add('active');
      });
    });

    // Refresh Files
    refreshFilesBtn.addEventListener('click', () => {
      loadFiles();
      showToast('Refreshed file tree');
    });

    // Suggestion Cards on Hero Welcome
    document.querySelectorAll('.hero-card').forEach(card => {
      card.addEventListener('click', () => {
        const p = card.getAttribute('data-prompt');
        if (p) {
          promptInput.value = p;
          submitPrompt();
        }
      });
    });

    // Quick Command Chips
    document.querySelectorAll('.chip').forEach(chip => {
      chip.addEventListener('click', () => {
        const cmd = chip.getAttribute('data-cmd');
        if (cmd) {
          promptInput.value = cmd;
          promptInput.focus();
        }
      });
    });

    // Scroll to bottom button
    if (scrollBottomBtn) {
      chatContainer.addEventListener('scroll', () => {
        const distFromBottom = chatContainer.scrollHeight - chatContainer.scrollTop - chatContainer.clientHeight;
        scrollBottomBtn.style.display = distFromBottom > 150 ? 'flex' : 'none';
      });

      scrollBottomBtn.addEventListener('click', () => {
        chatContainer.scrollTo({ top: chatContainer.scrollHeight, behavior: 'smooth' });
      });
    }

    // Copy File Modal Content
    if (copyFileContentBtn) {
      copyFileContentBtn.addEventListener('click', () => {
        if (currentModalFileData) {
          navigator.clipboard.writeText(currentModalFileData.content || '').then(() => {
            showToast('File content copied to clipboard', 'success');
          });
        }
      });
    }

    // Modal Tabs (Code vs Visual Preview)
    if (modalTabCode) {
      modalTabCode.addEventListener('click', () => switchModalTab('code'));
    }
    if (modalTabPreview) {
      modalTabPreview.addEventListener('click', () => switchModalTab('preview'));
    }

    // Close File Modal
    closeModalBtn.addEventListener('click', () => {
      fileModal.classList.remove('active');
    });
    fileModal.addEventListener('click', (e) => {
      if (e.target === fileModal) fileModal.classList.remove('active');
    });

    // Global Keyboard Shortcuts
    document.addEventListener('keydown', (e) => {
      // Escape closes modal and mobile drawer
      if (e.key === 'Escape') {
        if (fileModal.classList.contains('active')) {
          fileModal.classList.remove('active');
        }
        closeMobileSidebar();
      }
      // Ctrl+B toggles sidebar
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        toggleSidebar();
      }
      // Ctrl+N starts new session
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        startNewSession();
      }
      // Ctrl+M toggles microphone speech-to-text
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'm' && !e.shiftKey) {
        e.preventDefault();
        toggleListening();
      }
      // Ctrl+Shift+V toggles voice mode
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'v') {
        e.preventDefault();
        toggleVoiceMode();
      }
    });
  }

  function escapeHtml(str) {
    if (!str) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  // Run app
  document.addEventListener('DOMContentLoaded', init);
})();
