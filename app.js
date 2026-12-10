(() => {
  const $ = (s) => document.querySelector(s);
  const API = "https://helper.dmbot.ru";
  const TG = window.Telegram && window.Telegram.WebApp;

  const state = {
    people: [], current: "all", currentName: "Общий чат", view: "chat",
    busy: false, models: [], defaultModel: null, currentModel: "",
  };

  function initData() {
    return TG && TG.initData ? TG.initData : "";
  }

  async function api(path, options = {}) {
    const opts = Object.assign({ method: "GET", headers: {} }, options);
    opts.headers["X-Telegram-Init-Data"] = initData();
    if (opts.body && typeof opts.body !== "string" && !(opts.body instanceof FormData)) {
      opts.headers["Content-Type"] = "application/json";
      opts.body = JSON.stringify(opts.body);
    }
    const res = await fetch(API + path, opts);
    if (!res.ok) {
      const text = await res.text();
      throw new Error(text || ("HTTP " + res.status));
    }
    return res.json();
  }

  function initials(name) {
    return name.trim().slice(0, 2).toUpperCase();
  }

  function color(seed) {
    let h = 0;
    for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) % 360;
    return `linear-gradient(135deg, hsl(${h} 70% 55%), hsl(${(h + 55) % 360} 70% 42%))`;
  }

  function bubble(text, who, mine, model) {
    const div = document.createElement("div");
    div.className = "msg " + (mine ? "user" : "ai");
    const label = [who, model].filter(Boolean).join(" · ");
    if (label && !mine) {
      const tag = document.createElement("span");
      tag.className = "who-tag";
      tag.textContent = label;
      div.appendChild(tag);
    }
    const body = document.createElement("span");
    body.textContent = text;
    div.appendChild(body);
    return div;
  }

  function renderPeople() {
    const box = $("#people");
    box.innerHTML = "";
    const all = document.createElement("button");
    all.className = "person all" + (state.current === "all" ? " active" : "");
    all.innerHTML = `<span class="avatar" style="background:linear-gradient(135deg,#8b6cff,#25d0d9)">✦</span><span>Общий</span>`;
    all.onclick = () => openChat("all", "Общий чат");
    box.appendChild(all);
    for (const p of state.people) {
      const b = document.createElement("button");
      b.className = "person" + (String(state.current) === String(p.thread_id) ? " active" : "");
      const av = document.createElement("span");
      av.className = "avatar";
      av.style.background = color(p.name);
      if (p.avatar) {
        const img = document.createElement("img");
        img.src = p.avatar;
        img.alt = p.name;
        av.appendChild(img);
      } else {
        av.textContent = initials(p.name);
      }
      const label = document.createElement("span");
      label.textContent = p.name;
      b.append(av, label);
      b.onclick = () => openChat(p.thread_id, p.name);
      box.appendChild(b);
    }
  }

  async function loadHistory(reset = false) {
    const box = $("#messages");
    const keepTop = reset ? 0 : box.scrollTop;
    try {
      if (state.current === "all") {
        const data = await api("/api/chat?thread_id=all");
        box.innerHTML = "";
        let total = 0;
        for (const t of data.threads || []) {
          for (const m of t.messages.slice(-2)) {
            box.appendChild(bubble(m.text, t.name, m.role === "user", m.model));
            total++;
          }
        }
        if (!total) box.innerHTML = '<div class="empty">Напиши первое сообщение — его увидят все персонажи.</div>';
      } else {
        const data = await api("/api/chat?thread_id=" + state.current);
        box.innerHTML = "";
        for (const m of data.messages || []) {
          box.appendChild(bubble(m.text, state.currentName, m.role === "user", m.model));
          if (m.model && m.role === "assistant") {
            state.currentModel = m.model;
            $("#model-name").textContent = m.model;
          }
        }
        if (!(data.messages || []).length) box.innerHTML = '<div class="empty">Начни разговор с персонажем.</div>';
      }
      box.scrollTop = keepTop;
    } catch (e) {
      box.innerHTML = '<div class="empty">Не удалось загрузить историю: ' + e.message + "</div>";
    }
  }

  function openChat(threadId, name) {
    state.current = threadId;
    state.currentName = name;
    $("#chat-title").textContent = name;
    $("#model-name").textContent = "модель";
    state.currentModel = "";
    renderPeople();
    loadHistory(true);
    showView("chat");
  }

  function showView(view) {
    state.view = view;
    document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("active", t.dataset.view === view));
    document.querySelectorAll(".view").forEach((v) => v.classList.toggle("active", v.id === "view-" + view));
    if (view === "tasks") loadTasks();
  }

  async function waitJob(jobId, typing, box, target, targetName) {
    const deadline = Date.now() + 15 * 60 * 1000;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 2000));
      const job = await api("/api/job?id=" + encodeURIComponent(jobId));
      if (job.status === "running") continue;
      typing.remove();
      if (String(state.current) !== String(target)) return;
      if (job.status === "error") {
        box.appendChild(bubble("Ошибка: " + (job.error || "неизвестная"), "", false));
        return;
      }
      if (job.answers) {
        for (const a of job.answers) box.appendChild(bubble(a.text, a.name, false, a.model));
      } else {
        box.appendChild(bubble(job.text || "(пустой ответ)", target === "all" ? "" : targetName, false, job.model));
        if (job.model && String(target) === String(state.current)) {
          state.currentModel = job.model;
          $("#model-name").textContent = job.model;
        }
      }
      return;
    }
    typing.remove();
    if (String(state.current) === String(target)) {
      box.appendChild(bubble("Время ожидания истекло — попробуй ещё раз.", "", false));
    }
  }

  async function send(text) {
    if (state.busy || !text.trim()) return;
    state.busy = true;
    $("#hint").textContent = "";
    const target = state.current;
    const targetName = state.currentName;
    const box = $("#messages");
    box.appendChild(bubble(text, "", true));
    const typing = document.createElement("div");
    typing.className = "typing";
    typing.textContent = "модель думает…";
    box.appendChild(typing);
    try {
      const started = await api("/api/chat", { method: "POST", body: { thread_id: target, text } });
      await waitJob(started.job_id, typing, box, target, targetName);
    } catch (e) {
      typing.remove();
      if (String(state.current) === String(target)) {
        box.appendChild(bubble("Ошибка: " + e.message, "", false));
      }
    } finally {
      state.busy = false;
    }
  }

  function checklist(items) {
    return (items || [])
      .map((i) => `<div class="chk ${i.done && i.evidence ? "done" : ""}">${i.done && i.evidence ? "✅" : "⬜"} <b>${escapeHtml(i.text)}</b>${i.evidence ? " — " + escapeHtml(i.evidence.slice(0, 90)) : ""}</div>`)
      .join("");
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  }

  async function loadTasks() {
    const box = $("#tasks-list");
    box.innerHTML = '<div class="empty">Загружаю…</div>';
    try {
      const data = await api("/api/tasks");
      box.innerHTML = "";
      for (const item of data.items || []) {
        const card = document.createElement("div");
        card.className = "card";
        card.innerHTML = `<h4>${escapeHtml(item.name)}</h4><div class="sub">${item.active ? "В работе" : "Свободен"} · выполнено: ${item.done.length}</div>`;
        if (item.active) {
          const plan = document.createElement("div");
          plan.innerHTML = checklist(item.active.plan) + checklist(item.active.criteria);
          card.appendChild(plan);
        }
        if (item.done.length) {
          const last = document.createElement("div");
          last.className = "sub";
          last.textContent = "Последнее: " + item.done[item.done.length - 1].title;
          card.appendChild(last);
        }
        box.appendChild(card);
      }
      if (!box.children.length) box.innerHTML = '<div class="empty">Заданий пока нет.</div>';
    } catch (e) {
      box.innerHTML = '<div class="empty">Ошибка: ' + e.message + "</div>";
    }
  }

  async function addPersona(name) {
    const result = $("#add-result");
    result.textContent = "Создаю топик…";
    try {
      const data = await api("/api/personas", { method: "POST", body: { name } });
      result.textContent = `Готово: ${data.name} (@${data.agent})`;
      state.people = (await api("/api/personas")).items || [];
      renderPeople();
    } catch (e) {
      result.textContent = "Не получилось: " + e.message;
    }
  }

  function setupMic() {
    const mic = $("#mic");
    if (!navigator.mediaDevices || !window.MediaRecorder) {
      mic.disabled = true;
      mic.title = "Запись не поддерживается";
      return;
    }
    let recording = false;
    let rec = null;
    let stream = null;
    let chunks = [];

    async function upload() {
      const blob = new Blob(chunks, { type: rec.mimeType || "audio/webm" });
      if (!blob.size) {
        $("#hint").textContent = "Запись пустая";
        return;
      }
      $("#hint").textContent = "Распознаю на C1…";
      try {
        const form = new FormData();
        form.append("audio", blob, "voice.webm");
        const result = await api("/api/transcribe", { method: "POST", body: form });
        const text = (result.text || "").trim();
        $("#input").value = text;
        $("#hint").textContent = text ? "" : "Не разобрал речь, попробуй ещё раз";
      } catch (e) {
        $("#hint").textContent = "Ошибка распознавания: " + e.message;
      }
    }

    mic.onclick = async () => {
      if (recording) {
        recording = false;
        mic.classList.remove("recording");
        mic.textContent = "🎙";
        if (rec && rec.state !== "inactive") rec.stop();
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      } catch (e) {
        $("#hint").textContent = "Нет доступа к микрофону";
        return;
      }
      chunks = [];
      try {
        rec = new MediaRecorder(stream);
      } catch (e) {
        stream.getTracks().forEach((t) => t.stop());
        $("#hint").textContent = "Запись не поддерживается";
        return;
      }
      rec.ondataavailable = (event) => {
        if (event.data && event.data.size) chunks.push(event.data);
      };
      rec.onstop = () => {
        if (stream) stream.getTracks().forEach((t) => t.stop());
        upload();
      };
      rec.start();
      recording = true;
      mic.classList.add("recording");
      mic.textContent = "⏹";
      $("#hint").textContent = "Запись…";
    };
  }

  function persona() {
    return state.people.find((p) => String(p.thread_id) === String(state.current));
  }

  function renderAvatarPreview() {
    const p = persona();
    const box = $("#avatar-now");
    box.innerHTML = "";
    if (p && p.avatar) {
      const img = document.createElement("img");
      img.src = p.avatar;
      img.alt = p.name;
      box.appendChild(img);
    } else {
      box.textContent = p ? initials(p.name) : "?";
    }
  }

  async function loadModels() {
    const list = $("#model-list");
    list.textContent = "Загружаю…";
    try {
      const data = await api("/api/models");
      state.models = data.items || [];
      state.defaultModel = data.default || null;
      renderModels();
    } catch (e) {
      list.textContent = "Ошибка: " + e.message;
    }
  }

  function renderModels() {
    const list = $("#model-list");
    list.innerHTML = "";
    if (state.current === "all") {
      list.textContent = "Выбери персонажа";
      return;
    }
    for (const m of state.models) {
      const b = document.createElement("button");
      b.textContent = m.id + (m.providerID ? " · " + m.providerID : "");
      if (m.id === state.currentModel) b.classList.add("active");
      b.onclick = () => applyModel(m);
      list.appendChild(b);
    }
    if (!state.models.length) list.textContent = "Моделей нет";
  }

  async function applyModel(model) {
    if (state.current === "all") {
      $("#sheet-hint").textContent = "Выбери персонажа";
      return;
    }
    try {
      await api("/api/model", {
        method: "POST",
        body: { thread_id: state.current, id: model.id, providerID: model.providerID },
      });
      state.currentModel = model.id;
      $("#model-name").textContent = model.id;
      $("#sheet-hint").textContent = "Модель сменена: " + model.id;
      renderModels();
    } catch (e) {
      $("#sheet-hint").textContent = "Ошибка: " + e.message;
    }
  }

  async function openSheet() {
    $("#sheet").hidden = false;
    $("#sheet-title").textContent = state.current === "all" ? "Настройки" : state.currentName;
    $("#sheet-hint").textContent = "";
    renderAvatarPreview();
    await loadModels();
  }

  function closeSheet() {
    $("#sheet").hidden = true;
  }

  function setupSheet() {
    const btn = $("#model-btn");
    let timer = null;
    let long = false;
    const clear = () => { if (timer) { clearTimeout(timer); timer = null; } };
    const begin = () => {
      long = false;
      clear();
      timer = setTimeout(() => { long = true; openSheet(); }, 500);
    };

    // На Android WebView долгий тап часто обрывает pointer-события,
    // поэтому используем touch-события и подавляем контекстное меню.
    btn.addEventListener("touchstart", (e) => {
      if (e.cancelable) e.preventDefault();
      begin();
    }, { passive: false });
    btn.addEventListener("touchend", (e) => {
      if (e.cancelable) e.preventDefault();
      clear();
      if (!long) openSheet();
    }, { passive: false });
    btn.addEventListener("touchcancel", clear);
    btn.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      openSheet();
    });

    // Долгий тап по всей шапке чата тоже открывает настройки.
    const head = document.querySelector(".chat-head");
    let headTimer = null;
    head.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      openSheet();
    });
    head.addEventListener("touchstart", () => {
      clear();
      headTimer = setTimeout(openSheet, 500);
    }, { passive: true });
    head.addEventListener("touchend", () => {
      if (headTimer) { clearTimeout(headTimer); headTimer = null; }
    });
    head.addEventListener("touchcancel", () => {
      if (headTimer) { clearTimeout(headTimer); headTimer = null; }
    });

    // Для мыши/десктопа оставляем pointer-события.
    btn.addEventListener("pointerdown", begin);
    btn.addEventListener("pointerup", clear);
    btn.addEventListener("pointercancel", clear);
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      if (!("ontouchstart" in window)) openSheet();
    });
    $("#sheet-close").onclick = closeSheet;
    $("#sheet").addEventListener("click", (e) => { if (e.target === $("#sheet")) closeSheet(); });
    document.querySelectorAll("[data-cmd]").forEach((b) => {
      b.onclick = () => {
        const cmd = b.dataset.cmd;
        if (cmd === "model") {
          $("#model-list").scrollIntoView({ behavior: "smooth" });
        } else if (cmd === "reset") {
          if (state.defaultModel) applyModel(state.defaultModel);
          else $("#sheet-hint").textContent = "Нет модели по умолчанию";
        } else if (cmd === "tasks") {
          closeSheet();
          showView("tasks");
        }
      };
    });
    $("#avatar-file").onchange = async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      if (state.current === "all") {
        $("#sheet-hint").textContent = "Выбери персонажа";
        return;
      }
      const form = new FormData();
      form.append("thread_id", String(state.current));
      form.append("avatar", file);
      try {
        const res = await api("/api/avatar", { method: "POST", body: form });
        const p = persona();
        if (p) p.avatar = res.avatar;
        renderPeople();
        renderAvatarPreview();
        $("#sheet-hint").textContent = "Аватар сохранён";
      } catch (err) {
        $("#sheet-hint").textContent = "Ошибка: " + err.message;
      }
    };
  }

  async function boot() {
    setupMic();
    setupSheet();
    if (TG) {
      TG.ready();
      TG.expand();
      try { TG.setHeaderColor("#0b0d17"); TG.setBackgroundColor("#0b0d17"); } catch (_) {}
      const user = TG.initDataUnsafe && TG.initDataUnsafe.user;
      if (user) $("#who").textContent = user.first_name || user.username || "";
    }
    document.querySelectorAll(".tab").forEach((t) => (t.onclick = () => showView(t.dataset.view)));
    $("#composer").onsubmit = (e) => {
      e.preventDefault();
      const input = $("#input");
      const text = input.value.trim();
      if (!text) return;
      input.value = "";
      send(text);
    };
    $("#add-form").onsubmit = (e) => {
      e.preventDefault();
      const input = $("#new-name");
      const name = input.value.trim();
      if (!name) return;
      input.value = "";
      addPersona(name);
    };
    try {
      state.people = (await api("/api/personas")).items || [];
    } catch (e) {
      $("#who").textContent = "нет связи";
    }
    renderPeople();
    loadHistory();
  }

  boot();
})();
