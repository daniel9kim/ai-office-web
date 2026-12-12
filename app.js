/* AI 비서실 · 공개 대시보드 (GitHub Pages)
 * 세션 토큰은 sessionStorage에만 둡니다. 비밀값은 이 파일에 없습니다.
 */
(function () {
  "use strict";

  var CONFIG = window.AI_OFFICE_CONFIG || {};
  var R = window.AIOfficeRender;
  var BASE = String(CONFIG.RELAY_BASE_URL || "").replace(/\/+$/, "");

  var SESSION_KEY = "ai_office_session";
  var MEETING_KEY = "ai_office_meeting_on";
  var TURNS_KEY = "ai_office_turns";
  var QUEUE_KEY = "ai_office_office_queue";

  var FEED_MS = 28000; // 채팅방 동기화 주기
  var REPLY_MS = 25000; // 비서실 지시 답변 확인 주기
  var TURN_CHOICES = [4, 6, 8];
  var DEFAULT_TURNS = 4;

  var state = {
    tab: "office",
    target: "agent-room",
    meetingOn: false,
    turns: DEFAULT_TURNS,
    feed: [],
    queue: [],
    syncing: false,
    feedTimer: null,
    replyTimer: null,
    viewStack: [],
    compact: false,
    limit: 0,
    lastSync: null
  };

  // ───────────────────────────────────────── 유틸

  function $(id) {
    return document.getElementById(id);
  }

  var toastTimer = null;
  function toast(message) {
    var node = $("toast");
    if (!node) return;
    node.textContent = message;
    node.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      node.classList.remove("show");
    }, 2600);
  }

  function ApiError(status, code, message, retryAfter) {
    this.status = status;
    this.code = code || "error";
    this.message = message || "요청을 처리하지 못했어요.";
    this.retryAfter = retryAfter || null;
  }

  function userMessage(err) {
    if (!err) return "알 수 없는 문제가 생겼어요.";
    if (err.code === "rate_limited" || err.status === 429) {
      var seconds = err.retryAfter ? err.retryAfter + "초 후에" : "잠시 후에";
      return "요청이 너무 잦아요. " + seconds + " 다시 시도해 주세요.";
    }
    if (err.code === "rate_limited") return "요청이 너무 잦아요. 잠시 후 다시 시도해 주세요.";
    return err.message;
  }

  // ───────────────────────────────────────── 세션

  function loadSession() {
    try {
      var raw = sessionStorage.getItem(SESSION_KEY);
      if (!raw) return null;
      var saved = JSON.parse(raw);
      if (!saved || !saved.token || !saved.expires_at) return null;
      if (saved.expires_at * 1000 <= Date.now()) {
        sessionStorage.removeItem(SESSION_KEY);
        return null;
      }
      return saved;
    } catch (err) {
      return null;
    }
  }

  function saveSession(data) {
    var saved = {
      token: data.token,
      email: data.email,
      expires_at: data.expires_at
    };
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(saved));
    return saved;
  }

  function clearSession() {
    sessionStorage.removeItem(SESSION_KEY);
    sessionStorage.removeItem(QUEUE_KEY);
    state.queue = [];
    state.feed = [];
  }

  function apiFetch(path, options) {
    options = options || {};
    var session = loadSession();
    if (!session) {
      return Promise.reject(new ApiError(401, "session_required", "로그인이 필요합니다."));
    }
    var headers = { Authorization: "Bearer " + session.token };
    if (options.body) headers["Content-Type"] = "application/json";

    return fetch(BASE + path, {
      method: options.method || "GET",
      headers: headers,
      body: options.body ? JSON.stringify(options.body) : undefined,
      cache: "no-store"
    })
      .then(function (res) {
        return res
          .json()
          .catch(function () {
            return {};
          })
          .then(function (data) {
            if (res.status === 401) {
              handleUnauthorized(data && data.message);
              throw new ApiError(401, data && data.code, data && data.message);
            }
            if (!res.ok) {
              throw new ApiError(
                res.status,
                data && data.code,
                data && data.message,
                res.headers.get("Retry-After")
              );
            }
            return data;
          });
      })
      .catch(function (err) {
        if (err instanceof ApiError) throw err;
        throw new ApiError(0, "network", "서버에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.");
      });
  }

  // ───────────────────────────────────────── 화면 전환

  function showLogin(message, warn) {
    stopTimers();
    $("app-screen").classList.add("hidden");
    $("login-screen").classList.remove("hidden");
    var note = $("login-note");
    if (message) {
      note.textContent = message;
      note.classList.toggle("warn", !!warn);
    }
    if (!gsiLoaded) setupLogin();
  }

  function showApp() {
    var session = loadSession();
    if (!session) {
      showLogin("다시 로그인해 주세요.");
      return;
    }
    $("who").textContent = session.email;
    $("login-screen").classList.add("hidden");
    $("app-screen").classList.remove("hidden");
    renderAll();
    startTimers();
    syncFeed();
  }

  function handleUnauthorized(message) {
    clearSession();
    showLogin(message || "세션이 끝났어요. 다시 로그인해 주세요.", false);
  }

  // ───────────────────────────────────────── 탭

  function setTab(name) {
    state.tab = name;
    var tabs = document.querySelectorAll(".tab");
    Array.prototype.forEach.call(tabs, function (tab) {
      tab.classList.toggle("active", tab.dataset.tab === name);
    });
    $("tab-office").classList.toggle("hidden", name !== "office");
    $("tab-room").classList.toggle("hidden", name !== "room");
    if (name === "room") {
      renderRoom();
      scrollFeedToBottom(true);
      syncFeed();
    } else {
      renderOffice();
    }
  }

  // ───────────────────────────────────────── 동기화

  function upsertItem(item) {
    if (!item || !item.id) return;
    var merged = false;
    state.feed = state.feed.map(function (existing) {
      if (existing.id === item.id) {
        merged = true;
        return item;
      }
      return existing;
    });
    if (!merged) state.feed.push(item);
  }

  function mergeItems(items) {
    (items || []).forEach(upsertItem);
  }

  function syncFeed() {
    if (state.syncing) return Promise.resolve();
    if (!loadSession()) return Promise.resolve();
    state.syncing = true;
    return apiFetch("/api/agent-chat/feed?limit=100")
      .then(function (data) {
        state.feed = data.items || [];
        state.lastSync = new Date();
        renderAll();
        ackVisible();
      })
      .catch(function (err) {
        if (err.status !== 401) toast(userMessage(err));
      })
      .then(function () {
        state.syncing = false;
      });
  }

  function ackVisible() {
    var ids = state.feed
      .filter(function (item) {
        return item.reply && !item.acked;
      })
      .map(function (item) {
        return item.id;
      });
    if (!ids.length) return;
    apiFetch("/api/muse-chat/ack", { method: "POST", body: { ids: ids } })
      .then(function (data) {
        mergeItems(data.items);
      })
      .catch(function () {
        /* 확인 처리는 조용히 넘어간다 */
      });
  }

  function startTimers() {
    if (!state.replyTimer) {
      state.replyTimer = setInterval(function () {
        if (hasUnansweredQuestion()) syncFeed();
      }, REPLY_MS);
    }
    if (!state.feedTimer) {
      state.feedTimer = setInterval(function () {
        syncFeed();
      }, FEED_MS);
    }
  }

  function stopTimers() {
    if (state.replyTimer) clearInterval(state.replyTimer);
    if (state.feedTimer) clearInterval(state.feedTimer);
    state.replyTimer = null;
    state.feedTimer = null;
  }

  function findItem(id) {
    for (var i = state.feed.length - 1; i >= 0; i -= 1) {
      if (state.feed[i].id === id) return state.feed[i];
    }
    return null;
  }

  function hasUnansweredQuestion() {
    return state.queue.some(function (entry) {
      var item = findItem(entry.id);
      return !item || !item.reply;
    });
  }

  // ───────────────────────────────────────── 렌더

  function renderAll() {
    renderOffice();
    renderRoom();
  }

  function renderOffice() {
    var list = $("office-list");
    if (!list) return;
    var entries = state.queue
      .map(function (entry) {
        return { entry: entry, item: findItem(entry.id) };
      })
      .reverse();

    list.innerHTML = "";
    if (!entries.length) {
      var empty = document.createElement("div");
      empty.className = "empty";
      empty.textContent = "아직 보낸 지시가 없어요. 한 번 묻고 답을 받아 보세요.";
      list.appendChild(empty);
    }

    entries.forEach(function (pair) {
      var entry = pair.entry;
      var item = pair.item;
      var card = document.createElement("div");
      card.className = "office-item";

      var head = document.createElement("div");
      head.className = "office-item-head";
      var tag = document.createElement("span");
      tag.className = "target-tag";
      tag.textContent = entry.target === "pickle" ? "피클AI" : "메타 뮤즈";
      var when = document.createElement("span");
      when.textContent = item ? R.fmtTime(item.created_at) : "";
      head.appendChild(tag);
      head.appendChild(when);
      card.appendChild(head);

      var question = document.createElement("p");
      question.className = "office-q";
      question.textContent = item ? R.stripHeader(item.message) : entry.text;
      card.appendChild(question);

      if (item && item.reply) {
        var answer = document.createElement("p");
        answer.className = "office-a";
        answer.textContent = item.reply;
        card.appendChild(answer);
      } else {
        var waiting = document.createElement("p");
        waiting.className = "waiting";
        var typing = document.createElement("span");
        typing.className = "typing";
        typing.appendChild(document.createElement("i"));
        typing.appendChild(document.createElement("i"));
        typing.appendChild(document.createElement("i"));
        waiting.appendChild(typing);
        var label = document.createElement("span");
        label.textContent = "답변을 기다리는 중";
        waiting.appendChild(label);
        card.appendChild(waiting);
      }

      list.appendChild(card);
    });

    var status = $("office-status");
    var waitingCount = entries.filter(function (pair) {
      return !pair.item || !pair.item.reply;
    }).length;
    status.innerHTML = "";
    var dot = document.createElement("span");
    dot.className = "dot" + (waitingCount ? " wait" : "");
    var text = document.createElement("span");
    text.textContent = waitingCount
      ? "답변을 기다리는 중 " + waitingCount + "건 · 25초마다 확인해요"
      : "답변을 기다리는 지시가 없습니다";
    status.appendChild(dot);
    status.appendChild(text);
  }

  function nearBottom() {
    return window.innerHeight + window.scrollY >= document.body.scrollHeight - 120;
  }

  function scrollFeedToBottom(force) {
    if (!force && !nearBottom()) return;
    window.scrollTo({ top: document.body.scrollHeight, behavior: "auto" });
  }

  function renderRoom() {
    var feed = $("feed");
    if (!feed) return;
    var stick = nearBottom();
    if (!state.feed.length) {
      feed.innerHTML =
        '<div class="empty">아직 대화가 없어요. 아래에 첫 질문을 적어 보세요.</div>';
    } else {
      R.renderFeed(feed, state.feed, {
        limit: state.limit || 0,
        compact: state.compact
      });
    }
    if (stick) scrollFeedToBottom(true);

    var status = $("room-status");
    var pending = state.feed.filter(function (item) {
      return item.status === "pending";
    }).length;
    status.innerHTML = "";
    var dot = document.createElement("span");
    dot.className = "dot" + (pending ? " wait" : "");
    var text = document.createElement("span");
    if (pending) {
      text.textContent = "다음 답변을 기다려요 · 28초마다 새로 고침";
    } else if (state.lastSync) {
      text.textContent =
        "마지막 동기화 " +
        state.lastSync.toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" });
    } else {
      text.textContent = "28초마다 새로 고칩니다";
    }
    status.appendChild(dot);
    status.appendChild(text);
  }

  // ───────────────────────────────────────── 회의 설정 UI

  function updateComposerHints() {
    var pills = $("turn-pills");
    var topic = $("topic-input");
    var hint = $("composer-hint");
    var input = $("room-input");

    pills.hidden = !state.meetingOn;
    topic.hidden = !state.meetingOn;

    Array.prototype.forEach.call(pills.querySelectorAll(".pill"), function (pill) {
      pill.classList.toggle("active", Number(pill.dataset.turns) === state.turns);
    });

    if (state.meetingOn) {
      hint.textContent =
        "메타 뮤즈 → 피클AI가 번갈아 " +
        state.turns +
        "턴 토론해요. 마지막 답변이 오면 회의가 끝납니다.";
      input.placeholder = state.turns + "턴 회의 주제와 첫 지시를 적어 주세요";
    } else {
      hint.textContent = "한 번 묻고 한 번 답해요. 보통 1~2분 안에 답이 옵니다.";
      input.placeholder = "하고 싶은 일을 한 줄로 적어 주세요";
    }

    Array.prototype.forEach.call($("meeting-toggle").querySelectorAll("button"), function (btn) {
      btn.classList.toggle("active", (btn.dataset.on === "1") === state.meetingOn);
    });
  }

  function loadPreferences() {
    try {
      state.meetingOn = sessionStorage.getItem(MEETING_KEY) === "1";
      var turns = Number(sessionStorage.getItem(TURNS_KEY));
      if (TURN_CHOICES.indexOf(turns) >= 0) state.turns = turns;
    } catch (err) {
      /* 기본값 사용 */
    }
  }

  function saveQueue() {
    try {
      sessionStorage.setItem(QUEUE_KEY, JSON.stringify(state.queue.slice(-30)));
    } catch (err) {
      /* 저장 실패는 무시 */
    }
  }

  function loadQueue() {
    try {
      var raw = sessionStorage.getItem(QUEUE_KEY);
      if (!raw) return;
      var parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) state.queue = parsed.slice(-30);
    } catch (err) {
      state.queue = [];
    }
  }

  // ───────────────────────────────────────── 보내기

  function sendOffice(event) {
    if (event) event.preventDefault();
    var input = $("office-input");
    var button = $("office-send");
    var text = (input.value || "").trim();
    if (!text) {
      toast("보낼 내용을 적어 주세요.");
      input.focus();
      return;
    }
    button.disabled = true;
    apiFetch("/api/muse-chat/send", {
      method: "POST",
      body: { message: text, source: state.target, meeting_turns: 1 }
    })
      .then(function (data) {
        input.value = "";
        state.queue.push({
          id: data.item.id,
          target: state.target,
          text: text,
          at: Date.now()
        });
        saveQueue();
        upsertItem(data.item);
        renderAll();
        syncFeed();
        toast("보냈어요. 답변이 오면 바로 띄웁니다.");
      })
      .catch(function (err) {
        if (err.status !== 401) toast(userMessage(err));
      })
      .then(function () {
        button.disabled = false;
      });
  }

  function sendRoom() {
    var input = $("room-input");
    var button = $("room-send");
    var topicInput = $("topic-input");
    var text = (input.value || "").trim();
    if (!text) {
      toast("보낼 내용을 적어 주세요.");
      input.focus();
      return;
    }

    var body = {
      message: text,
      source: "web",
      meeting_turns: state.meetingOn ? state.turns : 1
    };
    var topic = (topicInput.value || "").trim();
    if (state.meetingOn && topic) body.topic = topic;

    button.disabled = true;
    apiFetch("/api/muse-chat/send", { method: "POST", body: body })
      .then(function (data) {
        input.value = "";
        if (state.meetingOn) topicInput.value = "";
        upsertItem(data.item);
        renderAll();
        scrollFeedToBottom(true);
        toast(state.meetingOn ? state.turns + "턴 회의를 시작했어요" : "보냈어요");
        syncFeed();
      })
      .catch(function (err) {
        if (err.status !== 401) toast(userMessage(err));
      })
      .then(function () {
        button.disabled = false;
      });
  }

  // ───────────────────────────────────────── 화면 정리 · 되돌리기

  function tidyView() {
    state.viewStack.push({ compact: state.compact, limit: state.limit });
    if (state.viewStack.length > 5) state.viewStack.shift();
    state.compact = true;
    state.limit = 12;
    renderRoom();
    toast("화면에서만 정리했어요. 서버 기록은 그대로입니다.");
  }

  function undoView() {
    if (!state.viewStack.length) {
      state.compact = false;
      state.limit = 0;
      renderRoom();
      toast("처음 화면으로 돌아왔어요.");
      return;
    }
    var previous = state.viewStack.pop();
    state.compact = previous.compact;
    state.limit = previous.limit;
    renderRoom();
    toast("되돌렸어요.");
  }

  // ───────────────────────────────────────── 로그인 (Google Identity Services)

  function loginNote(message, warn) {
    var note = $("login-note");
    note.textContent = message;
    note.classList.toggle("warn", !!warn);
  }

  var gsiLoaded = false;

  function setupLogin() {
    if (gsiLoaded) return;
    if (!BASE) {
      loginNote("config.js의 RELAY_BASE_URL(릴레이 주소)을 먼저 넣어 주세요.", true);
      return;
    }
    if (!CONFIG.GOOGLE_CLIENT_ID) {
      loginNote("config.js의 GOOGLE_CLIENT_ID를 먼저 넣어 주세요.", true);
      return;
    }

    if (!window.google || !window.google.accounts) {
      var script = document.createElement("script");
      script.src = "https://accounts.google.com/gsi/client";
      script.async = true;
      script.defer = true;
      script.onload = renderGoogleButton;
      script.onerror = function () {
        loginNote("Google 로그인 스크립트를 불러오지 못했어요.", true);
      };
      document.head.appendChild(script);
      return;
    }
    renderGoogleButton();

    function renderGoogleButton() {
      if (!window.google || !window.google.accounts) {
        loginNote("Google 로그인을 불러오지 못했어요. 새로 고침해 주세요.", true);
        return;
      }
      gsiLoaded = true;
      window.google.accounts.id.initialize({
        client_id: CONFIG.GOOGLE_CLIENT_ID,
        callback: onGoogleCredential,
        ux_mode: "popup",
        auto_select: false,
        cancel_on_tap_outside: true
      });
      window.google.accounts.id.renderButton($("gsi-button"), {
        type: "standard",
        theme: "outline",
        size: "large",
        text: "signin_with",
        shape: "pill",
        locale: "ko",
        width: 260
      });
      loginNote("허용된 계정으로만 들어갈 수 있어요.");
    }
  }

  function onGoogleCredential(response) {
    if (!response || !response.credential) return;
    loginNote("확인 중…");
    fetch(BASE + "/api/auth/google", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ credential: response.credential })
    })
      .then(function (res) {
        return res.json().then(function (data) {
          if (!res.ok || !data.ok) {
            var err = new ApiError(res.status, data && data.code, data && data.message);
            throw err;
          }
          return data;
        });
      })
      .then(function (data) {
        saveSession(data);
        loginNote("Google 계정으로 들어갑니다.");
        showApp();
      })
      .catch(function (err) {
        var message = "로그인하지 못했어요.";
        if (err && err.code === "email_not_allowed") {
          message = "허용 목록에 없는 계정입니다. 다른 계정으로 시도해 주세요.";
        } else if (err && err.code === "email_unverified") {
          message = "이메일이 확인되지 않은 계정입니다.";
        } else if (err && err.message) {
          message = userMessage(err);
        }
        loginNote(message, true);
      });
  }

  // ───────────────────────────────────────── 이벤트 연결

  function bindEvents() {
    $("logout").addEventListener("click", function () {
      clearSession();
      stopTimers();
      showLogin("나왔어요. 다시 들어가려면 로그인해 주세요.");
    });

    Array.prototype.forEach.call(document.querySelectorAll(".tab"), function (tab) {
      tab.addEventListener("click", function () {
        setTab(tab.dataset.tab);
      });
    });

    $("office-form").addEventListener("submit", sendOffice);

    Array.prototype.forEach.call(
      $("target-seg").querySelectorAll("button"),
      function (button) {
        button.addEventListener("click", function () {
          state.target = button.dataset.target === "pickle" ? "pickle" : "agent-room";
          Array.prototype.forEach.call(
            $("target-seg").querySelectorAll("button"),
            function (other) {
              other.classList.toggle("active", other === button);
            }
          );
        });
      }
    );

    Array.prototype.forEach.call(
      $("meeting-toggle").querySelectorAll("button"),
      function (button) {
        button.addEventListener("click", function () {
          state.meetingOn = button.dataset.on === "1";
          try {
            sessionStorage.setItem(MEETING_KEY, state.meetingOn ? "1" : "0");
          } catch (err) {
            /* 무시 */
          }
          updateComposerHints();
        });
      }
    );

    Array.prototype.forEach.call(
      $("turn-pills").querySelectorAll(".pill"),
      function (pill) {
        pill.addEventListener("click", function () {
          state.turns = Number(pill.dataset.turns);
          try {
            sessionStorage.setItem(TURNS_KEY, String(state.turns));
          } catch (err) {
            /* 무시 */
          }
          updateComposerHints();
        });
      }
    );

    $("room-send").addEventListener("click", sendRoom);
    $("room-input").addEventListener("keydown", function (event) {
      if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        sendRoom();
      }
    });

    $("tidy").addEventListener("click", tidyView);
    $("undo").addEventListener("click", undoView);

    document.addEventListener("visibilitychange", function () {
      if (!document.hidden && loadSession()) syncFeed();
    });
  }

  // ───────────────────────────────────────── 시작

  function boot() {
    loadPreferences();
    loadQueue();
    updateComposerHints();
    bindEvents();

    if (loadSession()) {
      showApp();
    } else {
      setupLogin();
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
