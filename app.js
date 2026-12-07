const I18N = {
  en: {
    appTitle: 'TourGroup P2P',
    chooseRoleTitle: 'Select Your Role',
    chooseRoleDesc: 'Direct peer-to-peer group tracking with live GPS and chat.',
    imGuide: "I'm a Guide",
    imTourist: "I'm a Tourist",
    guideRoomTitle: 'Guide Room',
    waitingTouristsHint: 'Share this code or QR. Map opens automatically when tourists join, or tap Start Tour.',
    connectedTourists: 'Connected Tourists',
    startTour: 'Start Tour',
    back: 'Back',
    joinRoomTitle: 'Join Tour Room',
    connectCode: 'Connect with Code',
    scanQr: 'Scan QR Code',
    stopQr: 'Stop Scanner',
    alertThreshold: 'Alert Distance',
    yourNickname: 'Your Nickname:',
    distanceToGuide: 'Distance to Guide:',
    chat: 'Chat',
    myProfile: 'My Profile',
    sendNow: 'Send Now',
    send: 'Send',
    cancel: 'Cancel',
    save: 'Save',
    close: 'Close',
    firstName: 'First Name:',
    lastName: 'Last Name:',
    phone: 'Phone:',
    connectionLostWaiting: 'Connection lost, waiting...',
    distanceExceeded: 'Distance alert! Exceeded threshold:',
    newMessageFrom: 'New message from',
    enterValidCode: 'Please enter a valid 4-digit room code.',
    noGpsYet: 'Waiting for GPS...'
  },
  tr: {
    appTitle: 'Kafile Takip P2P',
    chooseRoleTitle: 'Rolünüzü Seçin',
    chooseRoleDesc: 'Canlı GPS ve sohbet ile sunucusuz eşler arası kafile takibi.',
    imGuide: 'Rehberim',
    imTourist: 'Turistim',
    guideRoomTitle: 'Rehber Odası',
    waitingTouristsHint: 'Bu kodu veya QR kodu paylaşın. Turist bağlanınca harita açılır veya Turu Başlat’a basın.',
    connectedTourists: 'Bağlı Turistler',
    startTour: 'Turu Başlat',
    back: 'Geri',
    joinRoomTitle: 'Tura Katıl',
    connectCode: 'Kod ile Bağlan',
    scanQr: 'QR Kod Okut',
    stopQr: 'Kamerayı Kapat',
    alertThreshold: 'Uyarma Mesafesi',
    yourNickname: 'Rumuzunuz:',
    distanceToGuide: 'Rehbere Mesafe:',
    chat: 'Sohbet',
    myProfile: 'Profilim',
    sendNow: 'Şimdi Gönder',
    send: 'Gönder',
    cancel: 'İptal',
    save: 'Kaydet',
    close: 'Kapat',
    firstName: 'Ad:',
    lastName: 'Soyad:',
    phone: 'Telefon:',
    connectionLostWaiting: 'Bağlantı koptu, bekleniyor...',
    distanceExceeded: 'Mesafe uyarısı! Sınır aşıldı:',
    newMessageFrom: 'Yeni mesaj:',
    enterValidCode: 'Lütfen 4 haneli geçerli bir oda kodu girin.',
    noGpsYet: 'GPS bekleniyor...'
  }
};

const STORAGE_KEY = 'wtmug_als14_state_v1';
const PEER_PREFIX = 'wtmug-als14-room-';

const state = {
  lang: localStorage.getItem('wtmug_als14_lang') || 'en',
  role: null, // 'guide' | 'tourist'
  roomCode: null,
  nickname: null,
  profile: { firstName: '', lastName: '', phone: '' },
  lastGuideCoords: null,
  lastMyCoords: null,
  alertDistanceMeters: 100
};

let peer = null;
let guideConn = null; // Tourist -> Guide connection
const touristConns = new Map(); // nickname -> DataConnection (Guide)
const touristsData = new Map(); // nickname -> { coords, profile, alerted }
let nicknameCounter = 1;

let map = null;
let guideMarker = null;
let myMarker = null;
const touristMarkers = new Map();

let audioCtx = null;
let lastBeepAt = 0;
let reconnectTimer = null;
let qrScanner = null;

function t(key) {
  return (I18N[state.lang] && I18N[state.lang][key]) || I18N.en[key] || key;
}

function saveState() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify({
    role: state.role,
    roomCode: state.roomCode,
    nickname: state.nickname,
    profile: state.profile,
    lastGuideCoords: state.lastGuideCoords,
    alertDistanceMeters: state.alertDistanceMeters
  }));
}

function loadState() {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
    if (raw) {
      Object.assign(state, raw);
    }
  } catch (_) {}
}

function applyLanguage() {
  document.documentElement.lang = state.lang;
  localStorage.setItem('wtmug_als14_lang', state.lang);
  document.querySelectorAll('[data-i18n]').forEach((el) => {
    el.textContent = t(el.dataset.i18n);
  });
  document.querySelectorAll('[data-placeholder-en]').forEach((el) => {
    el.placeholder = state.lang === 'tr' ? el.dataset.placeholderTr : el.dataset.placeholderEn;
  });
  document.querySelectorAll('.quick-msg').forEach((btn) => {
    btn.textContent = state.lang === 'tr' ? btn.dataset.msgTr : btn.dataset.msgEn;
  });
  if (state.nickname) {
    document.getElementById('my-nickname').textContent = state.nickname;
  }
}

function showScreen(id) {
  document.querySelectorAll('.screen').forEach((s) => s.classList.remove('active'));
  document.getElementById(id).classList.add('active');
  if (id === 'map-screen') {
    initMap();
    setTimeout(() => map && map.invalidateSize(), 120);
  }
}

function initAudioContext() {
  if (!audioCtx) {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (AudioContextClass) {
      audioCtx = new AudioContextClass();
    }
  }
  if (audioCtx && audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
}

function playBeep() {
  initAudioContext();
  if (!audioCtx) return;
  const now = Date.now();
  if (now - lastBeepAt < 3000) return;
  lastBeepAt = now;

  const osc = audioCtx.createOscillator();
  const gain = audioCtx.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(880, audioCtx.currentTime);
  gain.gain.setValueAtTime(0.25, audioCtx.currentTime);
  osc.connect(gain);
  gain.connect(audioCtx.destination);
  osc.start();
  osc.stop(audioCtx.currentTime + 0.35);
}

function haversineMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function formatDistance(meters) {
  if (meters >= 1000) {
    return `${(meters / 1000).toFixed(2)} km`;
  }
  return `${Math.round(meters)} m`;
}

function createPinIcon(color, label) {
  return L.divIcon({
    className: '',
    html: `<div style="display:flex;flex-direction:column;align-items:center;transform:translate(-50%,-85%);">
      <span style="background:#0f172a;color:#fff;padding:2px 6px;border-radius:6px;font-size:11px;font-weight:700;white-space:nowrap;border:1px solid ${color};">${label}</span>
      <span style="width:16px;height:16px;border-radius:50%;background:${color};border:2px solid #fff;margin-top:2px;"></span>
    </div>`
  });
}

function initMap() {
  if (map) return;
  const center = state.lastGuideCoords
    ? [state.lastGuideCoords.lat, state.lastGuideCoords.lng]
    : [40.3139, 36.5544];
  map = L.map('map').setView(center, 15);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    attribution: '&copy; OpenStreetMap contributors'
  }).addTo(map);

  if (state.role === 'guide') {
    document.getElementById('guide-hud').style.display = 'block';
    const corner = document.getElementById('corner-room-code');
    corner.textContent = `#${state.roomCode}`;
    corner.style.display = 'block';
  } else {
    document.getElementById('tourist-hud').style.display = 'block';
    document.getElementById('btn-my-profile').style.display = 'inline-block';
    document.getElementById('btn-send-now').style.display = 'inline-block';
    document.getElementById('my-nickname').textContent = state.nickname || '-';
    if (state.lastGuideCoords) {
      updateGuideMarker(state.lastGuideCoords.lat, state.lastGuideCoords.lng);
    }
  }
}

function updateGuideMarker(lat, lng) {
  state.lastGuideCoords = { lat, lng };
  saveState();
  if (!map) return;
  const icon = createPinIcon('#38bdf8', state.lang === 'tr' ? 'Rehber' : 'Guide');
  if (!guideMarker) {
    guideMarker = L.marker([lat, lng], { icon }).addTo(map);
  } else {
    guideMarker.setLatLng([lat, lng]);
  }
}

function updateTouristMarker(nick, lat, lng, isMe = false) {
  if (!map) return;
  const color = isMe ? '#22c55e' : '#f59e0b';
  const icon = createPinIcon(color, nick);
  if (isMe) {
    if (!myMarker) myMarker = L.marker([lat, lng], { icon }).addTo(map);
    else myMarker.setLatLng([lat, lng]);
  } else {
    let m = touristMarkers.get(nick);
    if (!m) {
      m = L.marker([lat, lng], { icon }).addTo(map);
      touristMarkers.set(nick, m);
    } else {
      m.setLatLng([lat, lng]);
    }
  }
}

function showDistanceAlert(text) {
  const banner = document.getElementById('distance-alert');
  banner.textContent = text;
  banner.classList.add('visible');
  playBeep();
}

function clearDistanceAlert() {
  document.getElementById('distance-alert').classList.remove('visible');
}

function getThresholdMeters() {
  const val = parseFloat(document.getElementById('alert-dist-value').value) || 100;
  const unit = document.getElementById('alert-dist-unit').value;
  return unit === 'km' ? val * 1000 : val;
}

function evaluateTouristDistances() {
  if (state.role !== 'guide' || !state.lastMyCoords) return;
  const threshold = getThresholdMeters();
  let anyExceeded = false;
  let alertNames = [];

  touristsData.forEach((info, nick) => {
    if (!info.coords) return;
    const dist = haversineMeters(
      state.lastMyCoords.lat,
      state.lastMyCoords.lng,
      info.coords.lat,
      info.coords.lng
    );
    const exceeded = dist > threshold;
    info.alerted = exceeded;
    if (exceeded) {
      anyExceeded = true;
      alertNames.push(`${nick} (${formatDistance(dist)})`);
      const conn = touristConns.get(nick);
      if (conn && conn.open) {
        conn.send({ type: 'distance_alert', distance: dist, threshold });
      }
    }
  });

  renderTouristChips();
  if (anyExceeded) {
    showDistanceAlert(`${t('distanceExceeded')} ${formatDistance(threshold)} — ${alertNames.join(', ')}`);
  } else {
    clearDistanceAlert();
  }
}

function renderTouristChips() {
  const targets = [
    document.getElementById('setup-tourist-list'),
    document.getElementById('map-tourist-list')
  ];
  targets.forEach((container) => {
    if (!container) return;
    container.innerHTML = '';
    touristsData.forEach((info, nick) => {
      const chip = document.createElement('span');
      chip.className = `chip ${info.alerted ? 'alerted' : ''}`;
      chip.textContent = nick;
      chip.onclick = () => openTouristDetail(nick);
      container.appendChild(chip);
    });
  });
}

function openTouristDetail(nick) {
  const info = touristsData.get(nick) || {};
  const p = info.profile || {};
  document.getElementById('detail-nickname').textContent = nick;
  document.getElementById('detail-firstname').textContent = p.firstName || '-';
  document.getElementById('detail-lastname').textContent = p.lastName || '-';
  document.getElementById('detail-phone').textContent = p.phone || '-';
  document.getElementById('tourist-detail-overlay').classList.add('open');
}

function appendChatMessage(sender, text, mine) {
  const box = document.getElementById('chat-messages');
  const item = document.createElement('div');
  item.className = `msg ${mine ? 'mine' : 'theirs'}`;
  item.innerHTML = `<div class="msg-meta">${sender}</div><div>${text}</div>`;
  box.appendChild(item);
  box.scrollTop = box.scrollHeight;

  if (!mine) {
    const chatOpen = document.getElementById('chat-overlay').classList.contains('open');
    if (!chatOpen) {
      alert(`${t('newMessageFrom')} ${sender}: ${text}`);
    }
  }
}

/* ---------------- GUIDE LOGIC ---------------- */
function startGuideRoom(existingCode = null) {
  state.role = 'guide';
  state.roomCode = existingCode || String(Math.floor(1000 + Math.random() * 9000));
  saveState();

  document.getElementById('guide-room-code').textContent = state.roomCode;
  const qrEl = document.getElementById('qrcode');
  qrEl.innerHTML = '';
  new QRCode(qrEl, { text: state.roomCode, width: 160, height: 160 });

  if (peer) peer.destroy();
  peer = new Peer(`${PEER_PREFIX}${state.roomCode}`);

  peer.on('connection', (conn) => {
    const nick = `Tourist-${nicknameCounter++}`;
    touristConns.set(nick, conn);
    touristsData.set(nick, { coords: null, profile: {}, alerted: false });
    renderTouristChips();

    conn.on('open', () => {
      conn.send({ type: 'assigned_nickname', nickname: nick });
      if (state.lastMyCoords) {
        conn.send({ type: 'guide_location', coords: state.lastMyCoords });
      }
      if (document.getElementById('guide-setup-screen').classList.contains('active')) {
        showScreen('map-screen');
      }
    });

    conn.on('data', (msg) => {
      if (!msg || !msg.type) return;
      if (msg.type === 'tourist_location' && msg.coords) {
        const entry = touristsData.get(nick) || { profile: {}, alerted: false };
        entry.coords = msg.coords;
        touristsData.set(nick, entry);
        updateTouristMarker(nick, msg.coords.lat, msg.coords.lng, false);
        evaluateTouristDistances();
      } else if (msg.type === 'profile_update') {
        const entry = touristsData.get(nick) || { coords: null, alerted: false };
        entry.profile = msg.profile || {};
        touristsData.set(nick, entry);
      } else if (msg.type === 'chat') {
        appendChatMessage(nick, msg.text, false);
      }
    });

    conn.on('close', () => {
      touristConns.delete(nick);
      touristsData.delete(nick);
      const m = touristMarkers.get(nick);
      if (m && map) map.removeLayer(m);
      touristMarkers.delete(nick);
      renderTouristChips();
    });
  });

  startGeolocationLoop(true);
}

/* ---------------- TOURIST LOGIC ---------------- */
function connectTouristToGuide(code) {
  const cleanCode = (code || '').trim();
  if (!/^\d{4}$/.test(cleanCode)) {
    alert(t('enterValidCode'));
    return;
  }
  state.role = 'tourist';
  state.roomCode = cleanCode;
  saveState();

  if (peer) peer.destroy();
  peer = new Peer();

  peer.on('open', () => {
    const conn = peer.connect(`${PEER_PREFIX}${state.roomCode}`);
    guideConn = conn;

    conn.on('open', () => {
      document.getElementById('reconnect-banner').classList.remove('visible');
      if (state.nickname) {
        conn.send({ type: 'returning_tourist', nickname: state.nickname });
      }
      if (state.profile && (state.profile.firstName || state.profile.lastName || state.profile.phone)) {
        conn.send({ type: 'profile_update', profile: state.profile });
      }
      if (state.lastMyCoords) {
        conn.send({ type: 'tourist_location', coords: state.lastMyCoords });
      }
      showScreen('map-screen');
    });

    conn.on('data', (msg) => {
      if (!msg || !msg.type) return;
      if (msg.type === 'assigned_nickname') {
        state.nickname = msg.nickname;
        saveState();
        document.getElementById('my-nickname').textContent = state.nickname;
      } else if (msg.type === 'guide_location' && msg.coords) {
        updateGuideMarker(msg.coords.lat, msg.coords.lng);
        if (state.lastMyCoords) {
          const dist = haversineMeters(
            state.lastMyCoords.lat,
            state.lastMyCoords.lng,
            msg.coords.lat,
            msg.coords.lng
          );
          document.getElementById('distance-readout').textContent = formatDistance(dist);
        }
      } else if (msg.type === 'distance_alert') {
        showDistanceAlert(`${t('distanceExceeded')} ${formatDistance(msg.threshold)}`);
      } else if (msg.type === 'chat') {
        appendChatMessage(state.lang === 'tr' ? 'Rehber' : 'Guide', msg.text, false);
      }
    });

    conn.on('close', () => {
      scheduleTouristReconnect();
    });

    conn.on('error', () => {
      scheduleTouristReconnect();
    });
  });

  peer.on('error', () => {
    scheduleTouristReconnect();
  });

  startGeolocationLoop(false);
}

function scheduleTouristReconnect() {
  if (state.role !== 'tourist' || !state.roomCode) return;
  document.getElementById('reconnect-banner').classList.add('visible');
  if (reconnectTimer) return;
  reconnectTimer = setInterval(() => {
    if (!peer || peer.destroyed || !guideConn || !guideConn.open) {
      connectTouristToGuide(state.roomCode);
    } else {
      clearInterval(reconnectTimer);
      reconnectTimer = null;
      document.getElementById('reconnect-banner').classList.remove('visible');
    }
  }, 5000);
}

/* ---------------- GPS & 30s BROADCAST ---------------- */
function sendCurrentLocationNow() {
  if (!state.lastMyCoords) return;
  const payloadCoords = state.lastMyCoords;
  if (state.role === 'guide') {
    touristConns.forEach((conn) => {
      if (conn.open) conn.send({ type: 'guide_location', coords: payloadCoords });
    });
    evaluateTouristDistances();
  } else if (state.role === 'tourist') {
    if (guideConn && guideConn.open) {
      guideConn.send({ type: 'tourist_location', coords: payloadCoords });
    }
    if (state.lastGuideCoords) {
      const dist = haversineMeters(
        payloadCoords.lat,
        payloadCoords.lng,
        state.lastGuideCoords.lat,
        state.lastGuideCoords.lng
      );
      document.getElementById('distance-readout').textContent = formatDistance(dist);
    }
  }
  const tsEl = document.getElementById('gps-timestamp');
  if (tsEl) tsEl.textContent = new Date().toLocaleTimeString();
}

function startGeolocationLoop(isGuide) {
  if (!('geolocation' in navigator)) return;
  navigator.geolocation.watchPosition(
    (pos) => {
      const coords = { lat: pos.coords.latitude, lng: pos.coords.longitude };
      state.lastMyCoords = coords;
      if (isGuide) {
        updateGuideMarker(coords.lat, coords.lng);
      } else {
        updateTouristMarker(state.nickname || 'Me', coords.lat, coords.lng, true);
      }
      if (!map) return;
      if (!map._centeredOnce) {
        map.setView([coords.lat, coords.lng], 16);
        map._centeredOnce = true;
      }
    },
    () => {},
    { enableHighAccuracy: true, maximumAge: 10000 }
  );

  if (!window._gpsInterval) {
    window._gpsInterval = setInterval(() => {
      sendCurrentLocationNow();
    }, 30000);
  }
}

/* ---------------- EVENT BINDINGS ---------------- */
document.getElementById('lang-select').value = state.lang;
document.getElementById('lang-select').addEventListener('change', (e) => {
  state.lang = e.target.value;
  applyLanguage();
});

document.getElementById('btn-role-guide').addEventListener('click', () => {
  initAudioContext();
  showScreen('guide-setup-screen');
  startGuideRoom();
});

document.getElementById('btn-role-tourist').addEventListener('click', () => {
  initAudioContext();
  showScreen('tourist-join-screen');
});

document.getElementById('btn-start-tour').addEventListener('click', () => {
  initAudioContext();
  showScreen('map-screen');
});

document.getElementById('btn-back-from-guide').addEventListener('click', () => showScreen('role-screen'));
document.getElementById('btn-back-from-tourist').addEventListener('click', () => showScreen('role-screen'));

document.getElementById('btn-join-manual').addEventListener('click', () => {
  initAudioContext();
  connectTouristToGuide(document.getElementById('input-room-code').value);
});

document.getElementById('btn-toggle-qr').addEventListener('click', async () => {
  initAudioContext();
  const readerId = 'qr-reader';
  if (qrScanner) {
    await qrScanner.stop().catch(() => {});
    qrScanner = null;
    document.getElementById(readerId).innerHTML = '';
    return;
  }
  qrScanner = new Html5Qrcode(readerId);
  qrScanner.start(
    { facingMode: 'environment' },
    { fps: 10, qrbox: 220 },
    async (decodedText) => {
      await qrScanner.stop().catch(() => {});
      qrScanner = null;
      document.getElementById(readerId).innerHTML = '';
      connectTouristToGuide(decodedText);
    },
    () => {}
  ).catch(() => {});
});

document.getElementById('alert-dist-value').addEventListener('change', evaluateTouristDistances);
document.getElementById('alert-dist-unit').addEventListener('change', evaluateTouristDistances);
document.getElementById('btn-send-now').addEventListener('click', sendCurrentLocationNow);

// Chat
document.getElementById('btn-open-chat').addEventListener('click', () => {
  document.getElementById('chat-overlay').classList.add('open');
});
document.getElementById('btn-close-chat').addEventListener('click', () => {
  document.getElementById('chat-overlay').classList.remove('open');
});

function sendChatText(text) {
  const clean = (text || '').trim();
  if (!clean) return;
  appendChatMessage(state.role === 'guide' ? (state.lang === 'tr' ? 'Rehber' : 'Guide') : (state.nickname || 'Me'), clean, true);
  if (state.role === 'guide') {
    touristConns.forEach((conn) => {
      if (conn.open) conn.send({ type: 'chat', text: clean });
    });
  } else if (guideConn && guideConn.open) {
    guideConn.send({ type: 'chat', text: clean });
  }
}

document.getElementById('chat-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const input = document.getElementById('chat-input');
  sendChatText(input.value);
  input.value = '';
});

document.querySelectorAll('.quick-msg').forEach((btn) => {
  btn.addEventListener('click', () => sendChatText(btn.textContent));
});

// Profile
document.getElementById('btn-my-profile').addEventListener('click', () => {
  document.getElementById('prof-firstname').value = state.profile.firstName || '';
  document.getElementById('prof-lastname').value = state.profile.lastName || '';
  document.getElementById('prof-phone').value = state.profile.phone || '';
  document.getElementById('profile-overlay').classList.add('open');
});
document.getElementById('btn-cancel-profile').addEventListener('click', () => {
  document.getElementById('profile-overlay').classList.remove('open');
});
document.getElementById('btn-save-profile').addEventListener('click', () => {
  state.profile = {
    firstName: document.getElementById('prof-firstname').value.trim(),
    lastName: document.getElementById('prof-lastname').value.trim(),
    phone: document.getElementById('prof-phone').value.trim()
  };
  saveState();
  if (guideConn && guideConn.open) {
    guideConn.send({ type: 'profile_update', profile: state.profile });
  }
  document.getElementById('profile-overlay').classList.remove('open');
});
document.getElementById('btn-close-detail').addEventListener('click', () => {
  document.getElementById('tourist-detail-overlay').classList.remove('open');
});

// Service Worker & Restore
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}

loadState();
applyLanguage();
if (state.role === 'tourist' && state.roomCode) {
  showScreen('map-screen');
  scheduleTouristReconnect();
}