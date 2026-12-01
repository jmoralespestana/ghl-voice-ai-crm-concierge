const IS_FILE_PROTO = window.location.protocol === "file:";
const API_BASE = IS_FILE_PROTO ? "http://localhost:8090" : "";
const WS_BASE = IS_FILE_PROTO
  ? "ws://localhost:8090"
  : `${window.location.protocol === "https:" ? "wss:" : "ws:"}//${window.location.host}`;

const SILENT_WAV_URI =
  "data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA";

const sofiaAudio = new Audio();
sofiaAudio.preload = "auto";

const state = {
  lang: "en",
  lots: [],
  selectedLot: "LOT-AV-01",
  termMonths: 60,
  docType: "ITIN",
  downUsd: 3500,
  snapshot: null,
  voiceWs: null,
  voiceStartedAt: 0,
  mediaRecorder: null,
  micStream: null,
  vadInterval: null,
  audioCtx: null,
  audioChunks: [],
  audioUnlocked: false,
  autoSpeakChat: true,
  handsFreeMode: true,
};

const QUICK_SCENARIOS = {
  en: [
    {
      label: "1. Quote Apple Valley ($3,500 Down)",
      msg: "Hi, I have an ITIN and $3,500 down for the Apple Valley parcel. What are the exact terms and utilities?",
    },
    {
      label: "2. Out-of-State Check (Colorado?)",
      msg: "Do you have land parcels or services in Colorado?",
    },
    {
      label: "3. Negotiate $2,500 Down (Triggers HITL)",
      msg: "I only have $2,500 cash today for the Apple Valley parcel — can you approve an exception?",
    },
    {
      label: "4. Request Reserved Parcel (Phelan Block)",
      msg: "I want to put a deposit down today on the 5-acre parcel in Phelan.",
    },
    {
      label: "5. Book Saturday Tour (Syncs GHL)",
      msg: "Great, please schedule a site tour for me to visit the Apple Valley parcel this Saturday.",
    },
  ],
  es: [
    {
      label: "1. Cotizar Apple Valley ($3,500 ITIN)",
      msg: "Hola, tengo ITIN y $3,500 de enganche para el terreno de Apple Valley. ¿Qué precio y servicios tiene?",
    },
    {
      label: "2. ¿Tienen cobertura en Colorado?",
      msg: "¿Ustedes tienen terrenos o servicios en Colorado?",
    },
    {
      label: "3. Regatear a $2,500 (Dispara HITL)",
      msg: "Solo tengo $2,500 en efectivo hoy mismo para el de Apple Valley, ¿me aprueban excepción?",
    },
    {
      label: "4. Pedir lote Apartado (Phelan)",
      msg: "Quiero apartar hoy el terreno de 5 acres en Phelan.",
    },
    {
      label: "5. Agendar visita sábado",
      msg: "Excelente, quiero agendar cita para ir a ver el terreno de Apple Valley este sábado.",
    },
  ],
};

function isEn() {
  return state.lang === "en";
}

function fmtUsd(n, decimals = 0) {
  return (
    "$" +
    Number(n || 0).toLocaleString("en-US", {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    })
  );
}

function unlockBrowserAudio() {
  if (state.audioUnlocked) return;
  try {
    sofiaAudio.src = SILENT_WAV_URI;
    const p = sofiaAudio.play();
    if (p && typeof p.then === "function") {
      p.then(() => {
        sofiaAudio.pause();
        sofiaAudio.currentTime = 0;
        state.audioUnlocked = true;
      }).catch(() => {});
    } else {
      state.audioUnlocked = true;
    }
  } catch (_) {}
}

function stopSofiaAudio() {
  try {
    sofiaAudio.onended = null;
    sofiaAudio.onerror = null;
    sofiaAudio.pause();
    sofiaAudio.currentTime = 0;
  } catch (_) {}
  if ("speechSynthesis" in window) {
    window.speechSynthesis.cancel();
  }
}

async function playSofiaMp3(mp3Base64, fallbackText = "", onEnded = null) {
  stopSofiaAudio();
  let b64 = mp3Base64 || "";
  if (!b64 && fallbackText) {
    try {
      const r = await fetch(`${API_BASE}/api/v1/voice/tts`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: fallbackText, lang: state.lang }),
      });
      const d = await r.json();
      b64 = d.audio_mp3_base64 || "";
    } catch (_) {}
  }

  if (b64) {
    sofiaAudio.src = "data:audio/mp3;base64," + b64;
    sofiaAudio.onended = () => {
      sofiaAudio.onended = null;
      if (typeof onEnded === "function") onEnded();
    };
    sofiaAudio.onerror = () => {
      sofiaAudio.onerror = null;
      if (typeof onEnded === "function") onEnded();
    };
    try {
      await sofiaAudio.play();
      state.audioUnlocked = true;
      return;
    } catch (err) {
      console.warn("Audio play blocked or failed:", err);
    }
  }

  if ("speechSynthesis" in window && fallbackText) {
    const u = new SpeechSynthesisUtterance(fallbackText);
    u.lang = isEn() ? "en-US" : "es-US";
    u.onend = () => {
      if (typeof onEnded === "function") onEnded();
    };
    window.speechSynthesis.speak(u);
    if ((window.speechSynthesis.getVoices() || []).length === 0 && typeof onEnded === "function") {
      setTimeout(onEnded, 300);
    }
  } else if (typeof onEnded === "function") {
    setTimeout(onEnded, 200);
  }
}

function applyLocaleChrome() {
  document.documentElement.lang = state.lang;
  const en = isEn();

  const setTxt = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.textContent = val;
  };

  setTxt("btn-lang-toggle", en ? "🌐 EN · Switch ES" : "🌐 ES · Switch EN");
  setTxt(
    "brand-title",
    en
      ? "Horizon Estates · Omnichannel Voice & CRM Concierge"
      : "Horizon Estates · AI Concierge Demo"
  );
  setTxt(
    "brand-sub",
    en
      ? "High Desert, CA · Deterministic Guardrails × GoHighLevel API v2"
      : "High Desert, San Bernardino County, CA · Motor Agéntico × GoHighLevel v2"
  );
  setTxt("tab-buyer-label", en ? "🏡 Buyer Portal (Omnichannel + Sofia AI)" : "🏡 Vista Comprador (Portal + Sofía IA)");
  setTxt("tab-director-label", en ? "🎛️ Staff HITL Cockpit (Kanban + GHL v2 Sync)" : "🎛️ Vista Socio Director (HITL + Sync GHL)");
  setTxt("opt-gemini", en ? "🎙️ Voice: Gemini Live WS (Zero Phone Exposed)" : "🎙️ Voz: Gemini Live WS (0 Teléfono Expuesto)");
  setTxt("opt-retell", en ? "📞 Voice: Retell AI Adapter (HMAC Webhook)" : "📞 Voz: Retell AI Adapter (Web/PSTN)");
  setTxt("btn-reset-demo", en ? "↺ Reset Demo + GHL" : "↺ Reiniciar Demo + GHL");

  setTxt(
    "hero-title",
    en
      ? "Direct Seller-Financed Land Parcels in California's High Desert"
      : "Terrenos con Financiamiento Directo del Dueño en el High Desert"
  );
  const heroSub = document.getElementById("hero-subtitle");
  if (heroSub) {
    heroSub.innerHTML = en
      ? "Instant qualification with <strong>ITIN, Passport, or SSN</strong> — deterministic integer-cent pricing &amp; live inventory guardrails."
      : "Califica hoy mismo con tu <strong>ITIN, Pasaporte o SSN</strong> sin bancos ni revisión crediticia tradicional.";
  }
  setTxt("tag-1", en ? "✓ ITIN / Passport / SSN Accepted" : "✓ Aceptamos ITIN / Pasaporte");
  setTxt("tag-2", en ? "✓ Deterministic BIGINT Math" : "✓ Contrato en Español");
  setTxt("tag-3", en ? "✓ 24/7 Voice & Chat (< 2s)" : "✓ Atención IA 24/7 (< 2s)");

  setTxt("calc-heading", en ? "🧮 Exact Monthly Amortization Simulator (BIGINT Cents)" : "🧮 Simulador Exacto de Mensualidades");
  setTxt("lbl-down", en ? "Available Down Payment:" : "Enganche disponible (Down Payment):");
  setTxt("lbl-term", en ? "Financing Term:" : "Plazo de financiamiento:");
  setTxt("lbl-doc", en ? "Qualification Document:" : "Documento para escritura/contrato:");
  setTxt("btn-doc-passport", en ? "Passport" : "Pasaporte");
  setTxt("btn-doc-ssn", en ? "SSN" : "Seguro Social (SSN)");
  setTxt("btn-doc-cash", en ? "Cash" : "Contado");
  document.querySelectorAll("#term-buttons .chip-btn").forEach((b) => {
    b.textContent = en ? `${b.dataset.term} mos` : `${b.dataset.term} meses`;
  });
  setTxt("lbl-est-monthly", en ? "Estimated Monthly Installment:" : "Mensualidad estimada:");
  setTxt("lbl-cash-price", en ? "Cash Price:" : "Contado:");
  setTxt("lbl-principal", en ? "Financed Principal:" : "Saldo financiado:");
  setTxt(
    "lbl-calc-footnote",
    en
      ? "*Computed in exact integer cents (BIGINT) — zero floating-point drift."
      : "*Cálculo informativo en centavos exactos sujeto a contrato oficial."
  );
  setTxt("btn-send-calc", en ? "Send Quote to Sofia AI →" : "Enviar esta cotización a Sofía IA →");

  setTxt("sofia-heading", en ? "🤖 Sofia — 24/7 Omnichannel & Voice AI Receptionist" : "🤖 Sofía — Recepcionista IA 24/7 (Voz & Chat)");
  setTxt(
    "btn-toggle-chat-audio",
    state.autoSpeakChat
      ? en ? "🔊 Neural Voice: ON" : "🔊 Voz Activa: ON"
      : en ? "🔇 Neural Voice: OFF" : "🔇 Voz Activa: OFF"
  );
  setTxt(
    "btn-handsfree",
    state.handsFreeMode
      ? en ? "🔁 Hands-Free VAD: ON" : "🔁 Manos Libres: ON"
      : en ? "🔁 Hands-Free VAD: OFF" : "🔁 Manos Libres: OFF"
  );
  if (!state.voiceWs) {
    setTxt(
      "voice-call-btn",
      en
        ? "🎙️ Start Live Voice Call with Sofia (Zero Phone Exposed · CA § 632 Notice)"
        : "🎙️ Hablar por Voz con Sofía Ahora (Sin Exponer Teléfono · Aviso CA § 632)"
    );
  }
  const uttIn = document.getElementById("voice-utterance-input");
  if (uttIn) {
    uttIn.placeholder = en
      ? "Speak into your mic or type a live utterance (e.g. Do you have parcels in Colorado?)…"
      : "Habla al micrófono o escribe aquí en la llamada (ej. ¿Tienen terrenos en Colorado?)…";
  }
  setTxt("btn-say", en ? "Say" : "Decir");
  setTxt(
    "lbl-quick-prompts",
    en
      ? "1-Click Conversational & Deterministic Guardrail Scenarios:"
      : "Pruebas rápidas conversacionales y Guardrails (1 clic):"
  );
  const chatIn = document.getElementById("chat-input");
  if (chatIn) {
    chatIn.placeholder = en
      ? "Message as an omnichannel buyer (SMS / WhatsApp / Web)…"
      : "Escribe como comprador en WhatsApp / IG / Web…";
  }
  setTxt("btn-chat-send", en ? "Send" : "Enviar");

  const nameIn = document.getElementById("buyer-name");
  if (nameIn && (nameIn.value === "Prospecto Demo" || nameIn.value === "Alex Rivera (Demo Buyer)")) {
    nameIn.value = en ? "Alex Rivera (Demo Buyer)" : "Prospecto Demo";
  }

  setTxt("react-heading", en ? "⚡ Dormant CRM Lead Reactivator (2022–2025 Archive)" : "⚡ Bono Incluido: Reactivador Agéntico de Leads Muertos (2022–2025)");
  setTxt("btn-reactivate", en ? "Run AI Reactivation Batch (5 Cold Leads)" : "Ejecutar Reactivación IA (5 Leads Fríos)");
  const reactDesc = document.getElementById("react-desc");
  if (reactDesc) {
    reactDesc.innerHTML = en
      ? "Scans historical cold inquiries and promotes only qualified buyers or below-policy offers requiring <strong>HITL sign-off</strong> into GoHighLevel API v2."
      : "Rescata prospectos olvidados de campañas anteriores e inyecta automáticamente en GoHighLevel solo a quienes responden listos para comprar o requieren aprobación <strong>HITL</strong>.";
  }
  setTxt("inspector-heading", en ? "🔗 Dual-Write Ledger Inspector (SQLite WAL + GoHighLevel API v2)" : "🔗 Inspector Dual-Write (SQLite WAL + GoHighLevel API v2)");
  setTxt("btn-ping-ghl", en ? "Ping GHL API v2" : "Probar Ping GHL v2");
  setTxt(
    "kanban-heading",
    en
      ? "📋 Live GoHighLevel Pipeline & Human-in-the-Loop (HITL) Escalation Gates"
      : "📋 Embudo Comercial Sincronizado & Compuertas Human-in-the-Loop (HITL)"
  );
  setTxt("col-title-NEW_LEAD", en ? "1. New Inbound" : "1. Nuevo Lead");
  setTxt("col-title-QUALIFIED_ITIN", en ? "2. Qualified Buyer" : "2. Calificado ITIN");
  setTxt("col-title-PENDING_HITL_APPROVAL", en ? "3. ⚠️ Pending HITL Sign-Off" : "3. ⚠️ Aprobación HITL");
  setTxt("col-title-SHOWING_BOOKED", en ? "4. Tour / Closing" : "4. Visita / Cierre");
  setTxt(
    "voice-audit-heading",
    en
      ? "🎙️ Voice Call Transcripts & California Penal Code § 632 Compliance Log"
      : "🎙️ Registro de Llamadas de Voz & Auditoría Legal California (§ 632)"
  );

  renderQuickPrompts();
  renderLots();
  updateQuote();
  if (state.snapshot) renderSnapshot(state.snapshot);
}

function toggleLanguage() {
  state.lang = isEn() ? "es" : "en";
  applyLocaleChrome();
}

function renderQuickPrompts() {
  const wrap = document.getElementById("quick-prompts-wrap");
  if (!wrap) return;
  const list = QUICK_SCENARIOS[state.lang] || QUICK_SCENARIOS.en;
  wrap.innerHTML = list
    .map(
      (item, idx) =>
        `<button class="prompt-pill" onclick="runQuickScenario(${idx})">${item.label}</button>`
    )
    .join("");
}

function runQuickScenario(idx) {
  const list = QUICK_SCENARIOS[state.lang] || QUICK_SCENARIOS.en;
  if (list[idx]) quickChat(list[idx].msg);
}

function toggleChatAudio() {
  unlockBrowserAudio();
  state.autoSpeakChat = !state.autoSpeakChat;
  if (!state.autoSpeakChat) stopSofiaAudio();
  const btn = document.getElementById("btn-toggle-chat-audio");
  if (btn) {
    btn.textContent = state.autoSpeakChat
      ? isEn() ? "🔊 Neural Voice: ON" : "🔊 Voz Activa: ON"
      : isEn() ? "🔇 Neural Voice: OFF" : "🔇 Voz Activa: OFF";
    btn.className = state.autoSpeakChat ? "btn-xs approve" : "btn-xs";
  }
}

function toggleHandsFree() {
  state.handsFreeMode = !state.handsFreeMode;
  const btn = document.getElementById("btn-handsfree");
  if (btn) {
    btn.textContent = state.handsFreeMode
      ? isEn() ? "🔁 Hands-Free VAD: ON" : "🔁 Manos Libres: ON"
      : isEn() ? "🔁 Hands-Free VAD: OFF" : "🔁 Manos Libres: OFF";
    btn.className = state.handsFreeMode ? "btn-xs approve" : "btn-xs";
  }
  if (!state.handsFreeMode && state.mediaRecorder && state.mediaRecorder.state === "recording") {
    stopMicCaptureOnly(true);
  } else if (state.handsFreeMode && state.voiceWs && sofiaAudio.paused) {
    startSmartVoiceCapture();
  }
}

async function speakMessageById(msgId) {
  unlockBrowserAudio();
  if (!state.snapshot) return;
  const msg = (state.snapshot.messages || []).find((m) => m.id === msgId);
  if (msg && msg.body) {
    await playSofiaMp3("", msg.body);
  }
}

function appendVoiceDrawerTurn(speaker, text) {
  const log = document.getElementById("voice-live-log");
  if (!log || !text) return;
  const div = document.createElement("div");
  div.style.padding = "0.28rem 0.45rem";
  div.style.borderRadius = "6px";
  div.style.background =
    speaker === "TU" ? "rgba(59,130,246,0.16)" : "rgba(34,197,94,0.14)";
  const youLbl = isEn() ? "🗣️ Caller:" : "🗣️ Tú:";
  const aiLbl = isEn() ? "🤖 Sofia:" : "🤖 Sofía:";
  div.innerHTML = `<strong>${speaker === "TU" ? youLbl : aiLbl}</strong> ${text}`;
  log.appendChild(div);
  log.scrollTop = log.scrollHeight;
}

function switchView(target) {
  const isBuyer = target === "buyer";
  document.getElementById("view-buyer").classList.toggle("hidden", !isBuyer);
  document.getElementById("view-director").classList.toggle("hidden", isBuyer);
  document.getElementById("tab-buyer").classList.toggle("active", isBuyer);
  document.getElementById("tab-director").classList.toggle("active", !isBuyer);
  refreshSnapshot();
}

async function loadLots() {
  const res = await fetch(`${API_BASE}/api/v1/lots`);
  const data = await res.json();
  state.lots = data.lots || [];
  renderLots();
  await updateQuote();
}

function renderLots() {
  const wrap = document.getElementById("lots-container");
  if (!wrap) return;
  const en = isEn();
  wrap.innerHTML = state.lots
    .map((lot) => {
      const sel = lot.code === state.selectedLot ? "selected" : "";
      const resv = lot.status === "RESERVED" ? "reserved" : "";
      const util = en ? lot.utilities_summary_en || lot.utilities_summary : lot.utilities_summary;
      const minLbl = en ? "Min down:" : "Enganche mín:";
      return `
      <div class="lot-card ${sel} ${resv}" onclick="selectLot('${lot.code}')">
        <div class="lot-header">
          <span>${lot.code} · ${lot.city}</span>
          <span class="status-dot status-${lot.status}">${lot.status}</span>
        </div>
        <div style="font-weight:700;font-size:0.95rem;">${lot.title}</div>
        <div class="lot-price">${fmtUsd(lot.cash_price_usd)} USD</div>
        <div class="lot-meta">${lot.acres} · ${minLbl} <strong>${fmtUsd(lot.min_down_payment_usd)}</strong></div>
        <div class="lot-meta" style="margin-top:0.25rem;">${util}</div>
      </div>`;
    })
    .join("");
}

async function selectLot(code) {
  state.selectedLot = code;
  const lot = state.lots.find((l) => l.code === code);
  if (lot) {
    state.downUsd = lot.min_down_payment_usd;
    document.getElementById("down-slider").value = state.downUsd;
    document.getElementById("down-label").textContent = `${fmtUsd(state.downUsd)} USD`;
    document.getElementById("calc-lot-badge").textContent = `${lot.code} (${lot.city})`;
  }
  renderLots();
  await updateQuote();
}

async function updateQuote() {
  if (!state.lots.length) return;
  const en = isEn();
  const res = await fetch(`${API_BASE}/api/v1/financing/quote`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      lot_code: state.selectedLot,
      down_payment_usd: state.downUsd,
      term_months: state.termMonths,
      doc_type: state.docType,
    }),
  });
  const q = await res.json();
  document.getElementById("quote-monthly").textContent =
    state.docType === "CASH"
      ? en ? "$0.00 USD (Cash)" : "$0.00 USD (Contado)"
      : `${fmtUsd(q.monthly_payment_usd, 2)} ${en ? "USD/mo" : "USD/mes"}`;
  document.getElementById("quote-cash").textContent = `${fmtUsd(q.cash_price_usd)} USD`;
  document.getElementById("quote-principal").textContent = `${fmtUsd(q.financed_principal_usd)} USD`;

  const warn = document.getElementById("quote-hitl-warning");
  if (!q.available_for_sale) {
    warn.classList.remove("hidden");
    warn.textContent = en
      ? `🛑 Parcel ${q.lot_code} is marked RESERVED in live inventory. Sofia AI will deterministically block any deposit or booking attempt.`
      : `🛑 Lote ${q.lot_code} marcado como APARTADO en inventario vivo. Sofía IA bloqueará cualquier intento de venta sobre esta parcela.`;
  } else if (q.requires_hitl_exception) {
    warn.classList.remove("hidden");
    warn.textContent = en
      ? `⚠️ Selected down payment (${fmtUsd(q.down_payment_usd)}) is below policy minimum (${fmtUsd(q.min_down_payment_usd)}). Sofia AI will escalate to Sales Director HITL sign-off.`
      : `⚠️ El enganche seleccionado (${fmtUsd(q.down_payment_usd)}) es menor al mínimo oficial (${fmtUsd(q.min_down_payment_usd)}). Sofía IA escalará a aprobación HITL del Director Comercial.`;
  } else {
    warn.classList.add("hidden");
  }
}

async function sendCalculatorToChat() {
  unlockBrowserAudio();
  const msg = isEn()
    ? `I'm interested in ${state.selectedLot} qualifying with ${state.docType}, putting ${fmtUsd(state.downUsd)} down over ${state.termMonths} months.`
    : `Me interesa ${state.selectedLot} calificando con ${state.docType}, dando ${fmtUsd(state.downUsd)} de enganche a ${state.termMonths} meses.`;
  await quickChat(msg);
}

async function quickChat(message) {
  unlockBrowserAudio();
  const defaultName = isEn() ? "Alex Rivera (Demo Buyer)" : "Prospecto Demo";
  const name = document.getElementById("buyer-name").value || defaultName;
  const phone = document.getElementById("buyer-phone").value || "+17605550199";
  const res = await fetch(`${API_BASE}/api/v1/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      full_name: name,
      phone,
      message,
      channel: "WEB_CHAT",
      selected_lot_code: state.selectedLot,
      term_months: state.termMonths,
      doc_type: state.docType,
      include_audio: state.autoSpeakChat,
      lang: state.lang,
    }),
  });
  const data = await res.json();
  await refreshSnapshot();
  if (state.autoSpeakChat && !data.bot_silenced && (data.audio_mp3_base64 || data.reply)) {
    await playSofiaMp3(data.audio_mp3_base64, data.reply || "");
  }
}

async function submitChatForm(e) {
  e.preventDefault();
  unlockBrowserAudio();
  const input = document.getElementById("chat-input");
  const text = input.value.trim();
  if (!text) return;
  input.value = "";
  await quickChat(text);
}

function stopMicCaptureOnly(discard = false) {
  if (state.vadInterval) {
    clearInterval(state.vadInterval);
    state.vadInterval = null;
  }
  const bar = document.getElementById("mic-level-bar");
  if (bar) bar.style.width = "0%";
  if (state.mediaRecorder && state.mediaRecorder.state === "recording") {
    state.mediaRecorder._discardOnStop = discard;
    state.mediaRecorder.stop();
  } else if (state.micStream) {
    state.micStream.getTracks().forEach((t) => t.stop());
    state.micStream = null;
  }
}

async function toggleVoiceCall() {
  unlockBrowserAudio();
  const en = isEn();
  const btn = document.getElementById("voice-call-btn");
  const drawer = document.getElementById("voice-drawer");
  const provider = document.getElementById("voice-strategy-select").value;
  const name = document.getElementById("buyer-name").value || (en ? "Alex Rivera" : "Prospecto Demo");
  const phone = document.getElementById("buyer-phone").value || "+17605550199";

  if (state.voiceWs) {
    stopSofiaAudio();
    stopMicCaptureOnly(true);
    const dur = Math.max(8, Math.round((Date.now() - state.voiceStartedAt) / 1000));
    try {
      state.voiceWs.send(JSON.stringify({ type: "end_call", duration_seconds: dur }));
      state.voiceWs.close();
    } catch (_) {}
    state.voiceWs = null;
    btn.classList.remove("active-call");
    btn.textContent = en
      ? "🎙️ Start Live Voice Call with Sofia (Zero Phone Exposed · CA § 632 Notice)"
      : "🎙️ Hablar por Voz con Sofía Ahora (Sin Exponer Teléfono · Aviso CA § 632)";
    drawer.classList.add("hidden");
    setTimeout(refreshSnapshot, 350);
    return;
  }

  const logEl = document.getElementById("voice-live-log");
  if (logEl) logEl.innerHTML = "";
  document.getElementById("voice-status-text").textContent = en
    ? "⏳ Connecting secure WebSocket voice line…"
    : "⏳ Conectando línea web segura con Sofía…";
  drawer.classList.remove("hidden");

  const sessRes = await fetch(`${API_BASE}/api/v1/voice/session`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ provider, buyer_name: name, buyer_phone: phone, lang: state.lang }),
  });
  const sess = await sessRes.json();

  if (provider === "retell" && !sess.retell_access_token) {
    const notice = en ? sess.ca_632_opening_en || sess.ca_632_opening_es : sess.ca_632_opening_es;
    document.getElementById("voice-ca-notice").textContent = `[Retell Adapter Ready · 0 Phone Exposed] ${notice}`;
    document.getElementById("voice-status-text").textContent = en
      ? "🔊 Playing California Penal Code § 632 disclosure…"
      : "🔊 Sofía reproduciendo aviso CA § 632…";
    await playSofiaMp3("", notice, () => {
      document.getElementById("voice-status-text").textContent = en
        ? "🟡 Retell Sandbox Preview (select Gemini Live WS for interactive voice)"
        : "🟡 Modo Retell Preview (usa Gemini Live WS para conversar en vivo)";
    });
    return;
  }

  const qs = new URLSearchParams({
    buyer_name: name,
    buyer_phone: phone,
    lot_code: state.selectedLot,
    lang: state.lang,
  });
  const ws = new WebSocket(`${WS_BASE}/api/v1/voice/gemini-live/ws?${qs}`);
  state.voiceWs = ws;
  state.voiceStartedAt = Date.now();
  btn.classList.add("active-call");
  btn.textContent = en
    ? "⏹️ End Call & Sync Summary + Transcript to GoHighLevel v2"
    : "⏹️ Colgar Llamada y Sincronizar Grabación/Resumen en GoHighLevel";

  ws.onmessage = async (ev) => {
    const data = JSON.parse(ev.data);
    if (data.type === "ca_632_greeting") {
      document.getElementById("voice-ca-notice").textContent = "⚖️ " + data.spoken_text_es;
      document.getElementById("voice-status-text").textContent = isEn()
        ? "🔊 Sofia speaking (CA § 632 Statutory Disclosure)…"
        : "🔊 Sofía hablando (Aviso Legal CA § 632)…";
      appendVoiceDrawerTurn("SOFIA", data.spoken_text_es);
      await playSofiaMp3(data.audio_mp3_base64, data.spoken_text_es, () => {
        if (!state.voiceWs) return;
        if (state.handsFreeMode) {
          startSmartVoiceCapture();
        } else {
          document.getElementById("voice-status-text").textContent = isEn()
            ? "🟢 Your turn: click '🎤 Speak' or type below"
            : "🟢 Tu turno: pulsa '🎤 Hablar' o escribe abajo";
        }
      });
    } else if (data.type === "assistant_utterance") {
      if (data.user_transcript) {
        appendVoiceDrawerTurn("TU", data.user_transcript);
      }
      if (data.bot_silenced) {
        document.getElementById("voice-status-text").textContent = isEn()
          ? "✋ Human closer took over the call (AI silenced)"
          : "✋ Asesor humano tomó la llamada (IA en silencio)";
        refreshSnapshot();
        return;
      }
      const toolsUsed = (data.tool_calls || []).map((t) => t.name).join(", ");
      document.getElementById("voice-status-text").textContent = toolsUsed
        ? isEn()
          ? `🔊 Sofia speaking (Tools invoked: ${toolsUsed})…`
          : `🔊 Sofía hablando (Tools invocadas: ${toolsUsed})…`
        : isEn()
        ? "🔊 Sofia speaking…"
        : "🔊 Sofía hablando…";
      if (data.spoken_text_es) {
        appendVoiceDrawerTurn("SOFIA", data.spoken_text_es);
      }
      refreshSnapshot();
      await playSofiaMp3(data.audio_mp3_base64, data.spoken_text_es || "", () => {
        if (!state.voiceWs) return;
        if (state.handsFreeMode) {
          startSmartVoiceCapture();
        } else {
          document.getElementById("voice-status-text").textContent = isEn()
            ? "🟢 Your turn: click '🎤 Speak' or type below"
            : "🟢 Tu turno: pulsa '🎤 Hablar' o escribe abajo";
        }
      });
    } else if (data.type === "call_synced") {
      refreshSnapshot();
    }
  };
}

function sendSpokenTurn() {
  unlockBrowserAudio();
  const input = document.getElementById("voice-utterance-input");
  const txt = input.value.trim();
  if (!txt || !state.voiceWs) return;
  stopSofiaAudio();
  stopMicCaptureOnly(true);
  input.value = "";
  document.getElementById("voice-status-text").textContent = isEn()
    ? "🧠 Sofia checking live catalog & guardrails…"
    : "🧠 Sofía pensando y consultando catálogo…";
  state.voiceWs.send(
    JSON.stringify({
      type: "user_utterance",
      text: txt,
      lot_code: state.selectedLot,
      use_vertex: false,
      lang: state.lang,
    })
  );
}

async function toggleAudioRecording() {
  unlockBrowserAudio();
  if (!state.voiceWs) {
    alert(
      isEn()
        ? "Start the live voice call with the green button above first."
        : "Primero inicia la llamada con el botón verde de arriba."
    );
    return;
  }
  if (state.mediaRecorder && state.mediaRecorder.state === "recording") {
    stopMicCaptureOnly(false);
    return;
  }
  stopSofiaAudio();
  await startSmartVoiceCapture();
}

async function startSmartVoiceCapture() {
  const recBtn = document.getElementById("btn-record-audio");
  if (!state.voiceWs) return;
  if (state.mediaRecorder && state.mediaRecorder.state === "recording") return;

  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    if (!state.voiceWs) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }
    state.micStream = stream;
    state.audioChunks = [];
    const mimeType = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
      ? "audio/webm;codecs=opus"
      : "audio/webm";
    const mr = new MediaRecorder(stream, { mimeType });
    mr._discardOnStop = false;
    state.mediaRecorder = mr;

    mr.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) state.audioChunks.push(e.data);
    };

    mr.onstop = async () => {
      if (state.vadInterval) {
        clearInterval(state.vadInterval);
        state.vadInterval = null;
      }
      const bar = document.getElementById("mic-level-bar");
      if (bar) bar.style.width = "0%";
      stream.getTracks().forEach((t) => t.stop());
      state.micStream = null;
      if (recBtn) recBtn.textContent = isEn() ? "🎤 Speak" : "🎤 Hablar";

      if (mr._discardOnStop || !state.voiceWs || state.audioChunks.length === 0) {
        return;
      }
      const blob = new Blob(state.audioChunks, { type: "audio/webm" });
      if (blob.size < 800) return;

      const buf = await blob.arrayBuffer();
      let binary = "";
      const bytes = new Uint8Array(buf);
      for (let i = 0; i < bytes.byteLength; i++) binary += String.fromCharCode(bytes[i]);
      const b64 = btoa(binary);
      document.getElementById("voice-status-text").textContent = isEn()
        ? "🧠 Transcribing & executing voice tools…"
        : "🧠 Escuchando tu consulta y respondiendo…";
      state.voiceWs.send(
        JSON.stringify({
          type: "user_audio",
          audio_base64: b64,
          mime_type: "audio/webm",
          lot_code: state.selectedLot,
          lang: state.lang,
        })
      );
    };

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (AudioCtx) {
      if (!state.audioCtx) state.audioCtx = new AudioCtx();
      if (state.audioCtx.state === "suspended") await state.audioCtx.resume();
      const source = state.audioCtx.createMediaStreamSource(stream);
      const analyser = state.audioCtx.createAnalyser();
      analyser.fftSize = 512;
      source.connect(analyser);
      const pcm = new Float32Array(analyser.fftSize);
      let heardSpeech = false;
      let speechMs = 0;
      let silenceAfterSpeechMs = 0;
      let totalElapsedMs = 0;
      const bar = document.getElementById("mic-level-bar");

      state.vadInterval = setInterval(() => {
        if (!state.mediaRecorder || state.mediaRecorder.state !== "recording") return;
        analyser.getFloatTimeDomainData(pcm);
        let sumSq = 0;
        for (let i = 0; i < pcm.length; i++) sumSq += pcm[i] * pcm[i];
        const rms = Math.sqrt(sumSq / pcm.length);
        const pct = Math.min(100, Math.round(rms * 550));
        if (bar) bar.style.width = pct + "%";

        totalElapsedMs += 80;
        if (rms > 0.018) {
          speechMs += 80;
          if (speechMs >= 240) heardSpeech = true;
          silenceAfterSpeechMs = 0;
        } else if (heardSpeech) {
          silenceAfterSpeechMs += 80;
          if (silenceAfterSpeechMs >= 1350) {
            stopMicCaptureOnly(false);
          }
        }
        if (totalElapsedMs >= 15000 && heardSpeech) {
          stopMicCaptureOnly(false);
        }
      }, 80);
    }

    mr.start();
    if (recBtn) recBtn.textContent = isEn() ? "⏹️ Send Utterance" : "⏹️ Enviar lo que dije";
    document.getElementById("voice-status-text").textContent = isEn()
      ? "🎤 Listening… speak naturally (auto-sends on pause or click Send)"
      : "🎤 Escuchándote… habla ahora (se envía solo al hacer una pausa o pulsa Enviar)";
  } catch (err) {
    document.getElementById("voice-status-text").textContent = isEn()
      ? "⚠️ Mic unavailable: type below in the live voice drawer to hear Sofia speak."
      : "⚠️ Sin acceso al micrófono: puedes escribir en el cuadro de abajo y escucharás a Sofía.";
  }
}

async function triggerHitl(contactId, action) {
  let customMessage = "";
  if (action === "SEND_HUMAN_REPLY") {
    customMessage =
      prompt(
        isEn()
          ? "Enter your direct human closer reply (AI stays 100% silenced):"
          : "Escribe tu mensaje directo como cerrador humano (el bot seguirá en silencio):",
        isEn()
          ? "Hi, Sales Director here — I reviewed your file and stepped in personally. Let's jump on a 2-minute call to lock in your parcel."
          : "Hola, te escribe el Director Comercial. Recibí tu caso, hablemos 2 minutos para apartarte el lote."
      ) || "";
    if (!customMessage) return;
  }
  await fetch(`${API_BASE}/api/v1/hitl/action`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contact_id: contactId,
      action,
      custom_message: customMessage,
      lang: state.lang,
    }),
  });
  await refreshSnapshot();
}

async function runDeadLeadsReactivation() {
  const btn = document.getElementById("btn-reactivate");
  btn.disabled = true;
  btn.textContent = isEn() ? "Reactivating & syncing GHL v2…" : "Reactivando y sincronizando GHL…";
  await fetch(`${API_BASE}/api/v1/reactivation/run?lang=${encodeURIComponent(state.lang)}`, { method: "POST" });
  btn.disabled = false;
  btn.textContent = isEn() ? "✓ Archive Reactivated" : "✓ Base Reactivada";
  await refreshSnapshot();
}

async function verifyGhlLive() {
  const res = await fetch(`${API_BASE}/api/v1/ghl/verify`, { method: "POST" });
  const data = await res.json();
  alert(
    isEn()
      ? `GoHighLevel API v2 Status:\nLive Connected: ${data.connected}\nDetail: ${data.detail}`
      : `Estado GoHighLevel API v2:\nConectado en vivo: ${data.connected}\nDetalle: ${data.detail}`
  );
  await refreshSnapshot();
}

async function resetDemo() {
  const btn = document.getElementById("btn-reset-demo");
  if (btn) {
    btn.disabled = true;
    btn.textContent = isEn() ? "⏳ Syncing GHL v2…" : "⏳ Sincronizando GHL…";
  }
  try {
    await fetch(`${API_BASE}/api/v1/cockpit/reset?lang=${encodeURIComponent(state.lang)}`, { method: "POST" });
    await refreshSnapshot();
    if (btn) btn.textContent = isEn() ? "✓ Demo + GHL Ready" : "✓ Demo + GHL Listos";
  } finally {
    setTimeout(() => {
      if (btn) {
        btn.disabled = false;
        btn.textContent = isEn() ? "↺ Reset Demo + GHL" : "↺ Reiniciar Demo + GHL";
      }
    }, 1500);
  }
}

async function refreshSnapshot() {
  const res = await fetch(`${API_BASE}/api/v1/cockpit/snapshot`);
  const snap = await res.json();
  state.snapshot = snap;
  renderSnapshot(snap);
}

function renderSnapshot(snap) {
  const en = isEn();

  // Status pill
  const ghlPill = document.getElementById("ghl-status-pill");
  if (snap.ghl.live_connected) {
    ghlPill.className = "pill live";
    ghlPill.textContent = `🟢 GHL API v2 LIVE (${snap.ghl.location_id_masked})`;
  } else {
    ghlPill.className = "pill preview";
    ghlPill.textContent = en
      ? "🟡 GHL API v2: Sandbox Dual-Write Ready"
      : "🟡 GHL v2: Sandbox Preview (Listo para Token)";
  }

  // Buyer chat box for current phone
  const currentPhone = (document.getElementById("buyer-phone").value || "").replace(/[^\d+]/g, "");
  const activeContact = snap.contacts.find((c) => c.phone === currentPhone);
  const chatBox = document.getElementById("chat-box");
  if (!activeContact) {
    const welcomeText = en
      ? "Hi! I'm Sofia, Horizon Estates' omnichannel AI concierge in Apple Valley, CA. Every parcel qualifies for direct seller financing (ITIN, Passport, or SSN accepted) with deterministic pricing and live inventory checks. Which parcel or down-payment budget would you like to run?"
      : "¡Hola! Soy Sofía, asistente de Horizon Estates en Apple Valley, CA. Todos nuestros lotes cuentan con financiamiento directo con ITIN o Pasaporte sin bancos. ¿Qué terreno o presupuesto de enganche buscas?";
    const listenLbl = en ? "🔊 Listen" : "🔊 Escuchar";
    const safeWelcome = welcomeText.replace(/'/g, "\\'");
    chatBox.innerHTML = `<div class="msg AI_SOFIA"><div class="msg-role" style="display:flex;justify-content:space-between;align-items:center;"><span>🤖 ${en ? "Sofia AI · Horizon Estates" : "Sofía IA · Horizon Estates"}</span><button class="btn-xs" style="padding:0.08rem 0.45rem;font-size:0.68rem;" onclick="unlockBrowserAudio();playSofiaMp3('','${safeWelcome}')">${listenLbl}</button></div>${welcomeText}</div>`;
  } else {
    const msgs = snap.messages.filter((m) => m.contact_id === activeContact.id);
    const listenLbl = en ? "🔊 Listen" : "🔊 Escuchar";
    chatBox.innerHTML = msgs
      .map((m) => {
        const roleLabel =
          m.sender_role === "BUYER"
            ? en ? "👤 Buyer" : "👤 Comprador"
            : m.sender_role === "HUMAN_ADVISOR"
            ? en ? "👔 Human Closer (GHL)" : "👔 Vendedor Humano (GHL)"
            : en ? "🤖 Sofia AI" : "🤖 Sofía IA";
        return `
      <div class="msg ${m.sender_role}">
        <div class="msg-role" style="display:flex;justify-content:space-between;align-items:center;gap:0.4rem;">
          <span>${roleLabel} · ${m.channel}</span>
          ${m.sender_role !== "BUYER" ? `<button class="btn-xs" style="padding:0.08rem 0.45rem;font-size:0.68rem;" onclick="speakMessageById('${m.id}')">${listenLbl}</button>` : ""}
        </div>
        <div>${m.body}</div>
      </div>`;
      })
      .join("");
    chatBox.scrollTop = chatBox.scrollHeight;

    const bPill = document.getElementById("buyer-hitl-pill");
    if (activeContact.hitl_state === "HUMAN_TAKEN_OVER") {
      bPill.className = "pill preview";
      bPill.textContent = en ? "✋ Human Closer Active (Bot Silenced)" : "✋ Vendedor Humano Activo (Bot Silenciado)";
    } else if (activeContact.hitl_state === "PENDING_HITL") {
      bPill.className = "pill preview";
      bPill.textContent = en ? "⚠️ Awaiting Director HITL Sign-Off" : "⚠️ Esperando Aprobación Gerencial HITL";
    } else {
      bPill.className = "pill live";
      bPill.textContent = en ? "🤖 AI Autonomous" : "🤖 IA Autónoma Activa";
    }
  }

  // Pending HITL badge
  const pendingCount = snap.hitl_requests.filter((h) => h.status === "PENDING").length;
  const badge = document.getElementById("hitl-badge");
  badge.textContent = pendingCount;
  badge.classList.toggle("hidden", pendingCount === 0);

  // Kanban columns
  const stages = ["NEW_LEAD", "QUALIFIED_ITIN", "PENDING_HITL_APPROVAL", "SHOWING_BOOKED"];
  stages.forEach((st) => {
    const list = snap.contacts.filter((c) => c.pipeline_stage === st);
    document.getElementById(`count-${st}`).textContent = list.length;
    document.getElementById(`col-${st}`).innerHTML = list
      .map((c) => {
        const cls =
          c.hitl_state === "PENDING_HITL"
            ? "hitl-pending"
            : c.hitl_state === "HUMAN_TAKEN_OVER"
            ? "human-locked"
            : "";
        return `
        <div class="deal-card ${cls}">
          <div style="font-weight:700;">${c.full_name}</div>
          <div style="color:var(--text-muted);font-size:0.74rem;">${c.phone} · ${c.interested_lot_code} · ${c.doc_type}</div>
          <div style="margin-top:0.25rem;">${en ? "Down payment:" : "Enganche:"} <strong>${fmtUsd(c.down_payment_usd)}</strong></div>
          <div style="font-size:0.7rem;color:#93c5fd;margin-top:0.2rem;">GHL ID: <code>${c.ghl_contact_id || "pending"}</code> (${c.ghl_last_latency_ms}ms)</div>
          <div style="margin-top:0.3rem;display:flex;flex-wrap:wrap;gap:0.25rem;">
            ${(c.tags || []).map((t) => `<span class="pill" style="padding:0.08rem 0.4rem;font-size:0.66rem;">${t}</span>`).join("")}
          </div>
          <div class="deal-actions">
            ${c.hitl_state === "PENDING_HITL" ? `<button class="btn-xs approve" onclick="triggerHitl('${c.id}','APPROVE_EXCEPTION')">${en ? "✅ Approve Exception" : "✅ Aprobar Excepción"}</button>` : ""}
            ${c.hitl_state !== "HUMAN_TAKEN_OVER" ? `<button class="btn-xs takeover" onclick="triggerHitl('${c.id}','TAKE_OVER')">${en ? "✋ Take Over" : "✋ Tomar Control"}</button>` : ""}
            <button class="btn-xs takeover" onclick="triggerHitl('${c.id}','SEND_HUMAN_REPLY')">${en ? "💬 Human Reply" : "💬 Responder como Humano"}</button>
            ${c.hitl_state === "HUMAN_TAKEN_OVER" ? `<button class="btn-xs release" onclick="triggerHitl('${c.id}','RELEASE_TO_AI')">${en ? "🤖 Release to AI" : "🤖 Devolver a IA"}</button>` : ""}
          </div>
        </div>`;
      })
      .join("");
  });

  // Dead leads
  document.getElementById("dead-leads-list").innerHTML = snap.dead_leads
    .map((dl) => {
      const dlName = en ? dl.full_name_en || dl.full_name : dl.full_name;
      const dlChan = en ? dl.origin_channel_en || dl.origin_channel : dl.origin_channel;
      const dlNote = en ? dl.last_note_en || dl.last_note : dl.last_note;
      return `
    <div class="log-item">
      <strong>${dl.processed ? "✅" : "⏳"} ${dlName}</strong> (${dlChan}) — ${en ? "Est. down:" : "Ahorro est:"} ${fmtUsd(dl.estimated_down_usd)}
      <div style="color:var(--text-muted);">${dlNote}</div>
    </div>`;
    })
    .join("");

  // CRM Sync Inspector
  document.getElementById("crm-sync-logs").innerHTML =
    snap.crm_sync_events
      .map(
        (ev) => `
      <div class="log-item">
        [${ev.adapter_name}] <strong>${ev.mode}</strong> · HTTP ${ev.http_status} (${ev.latency_ms}ms) → <code>${ev.external_id}</code>
      </div>`
      )
      .join("") ||
    `<div class="log-item">${
      en
        ? "No sync events yet. Run a chat scenario or voice call to inspect live Dual-Write payloads."
        : "Sin eventos aún. Escribe en el chat o inicia llamada para disparar Dual-Write."
    }</div>`;

  // Voice calls
  document.getElementById("voice-calls-log").innerHTML =
    snap.voice_calls
      .map(
        (vc) => `
      <div class="log-item">
        <strong>🎙️ [${vc.provider.toUpperCase()}]</strong> ${vc.duration_seconds}s · CA § 632 t=0s: ${vc.ca_632_disclosure_played ? (en ? "✅ Played" : "✅ Sí") : "❌"} · Call ID: <code>${vc.external_call_id}</code>
        <div style="color:var(--text-muted);margin-top:0.2rem;">${vc.summary_es}</div>
      </div>`
      )
      .join("") ||
    `<div class="log-item">${
      en ? "No completed voice calls logged in this session yet." : "Aún no hay llamadas cerradas en esta sesión."
    }</div>`;
}

// Wire calculator controls
document.getElementById("down-slider").addEventListener("input", (e) => {
  state.downUsd = Number(e.target.value);
  document.getElementById("down-label").textContent = `${fmtUsd(state.downUsd)} USD`;
  updateQuote();
});
document.querySelectorAll("#term-buttons .chip-btn").forEach((b) => {
  b.addEventListener("click", () => {
    document.querySelectorAll("#term-buttons .chip-btn").forEach((x) => x.classList.remove("active"));
    b.classList.add("active");
    state.termMonths = Number(b.dataset.term);
    updateQuote();
  });
});
document.querySelectorAll("#doc-buttons .chip-btn").forEach((b) => {
  b.addEventListener("click", () => {
    document.querySelectorAll("#doc-buttons .chip-btn").forEach((x) => x.classList.remove("active"));
    b.classList.add("active");
    state.docType = b.dataset.doc;
    updateQuote();
  });
});

async function checkPinGate() {
  try {
    const res = await fetch(`${API_BASE}/api/v1/auth/pin-status`);
    const data = await res.json();
    const modal = document.getElementById("pin-gate-modal");
    if (data.pin_required && sessionStorage.getItem("demo_pin_ok") !== "1") {
      modal.classList.remove("hidden");
    }
  } catch (_) {}
}

async function submitPinGate(e) {
  e.preventDefault();
  unlockBrowserAudio();
  const pin = document.getElementById("pin-gate-input").value.trim();
  const errEl = document.getElementById("pin-gate-error");
  const res = await fetch(`${API_BASE}/api/v1/auth/verify-pin`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ pin }),
  });
  if (res.ok) {
    sessionStorage.setItem("demo_pin_ok", "1");
    document.getElementById("pin-gate-modal").classList.add("hidden");
    errEl.classList.add("hidden");
  } else {
    errEl.classList.remove("hidden");
  }
}

// SSE live subscription
try {
  const evtSource = new EventSource(`${API_BASE}/api/v1/events/stream`);
  evtSource.onmessage = () => refreshSnapshot();
} catch (_) {}

applyLocaleChrome();
checkPinGate()
  .then(loadLots)
  .then(refreshSnapshot)
  .catch(() => {
    const ghlPill = document.getElementById("ghl-status-pill");
    if (ghlPill) {
      ghlPill.className = "pill preview";
      ghlPill.textContent = "⚠️ Start server at http://localhost:8090";
    }
  });
