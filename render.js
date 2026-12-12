/* AI 비서실 · 말풍선 렌더링 (index.html과 preview-390.html이 함께 쓴다) */
(function (global) {
  "use strict";

  var SPEAKERS = {
    web: { key: "me", label: "나", initial: "나" },
    pickle: { key: "pickle", label: "피클AI", initial: "피" },
    "agent-room": { key: "muse", label: "메타 뮤즈", initial: "뮤" }
  };

  var HEADER_RE = /^\[자동 회의 (\d+)\/(\d+)\]/;

  function speakerOf(source) {
    return SPEAKERS[source] || SPEAKERS.web;
  }

  /** 1턴 머리말 `[자동 회의 n/m] 주제: ...`를 떼고 주제 원문만 남긴다. */
  function stripHeader(message) {
    var text = String(message == null ? "" : message);
    var lines = text.split("\n");
    if (lines.length && HEADER_RE.test(lines[0])) {
      lines.shift();
      while (lines.length && lines[0].trim() === "") lines.shift();
    }
    return lines.join("\n");
  }

  function topicOf(item) {
    if (item && item.topic) return String(item.topic);
    var match = HEADER_RE.exec(String((item && item.message) || ""));
    if (!match) return "";
    var first = String(item.message).split("\n")[0];
    return first.replace(/^\[자동 회의 \d+\/\d+\]\s*주제:\s*/, "").trim();
  }

  function isMeeting(item) {
    return !!(item && item.meeting_id);
  }

  /** 2턴 이후 중계문은 말풍선 대신 가운데 배지 한 줄로 접는다. */
  function isRelay(item) {
    return isMeeting(item) && Number(item.turn_index) >= 2;
  }

  function isLastTurn(item) {
    return isMeeting(item) && Number(item.turn_index) === Number(item.max_turns);
  }

  function fmtTime(iso) {
    if (!iso) return "";
    var date = new Date(iso);
    if (isNaN(date.getTime())) return "";
    return date.toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" });
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = String(text);
    return node;
  }

  function badge(item) {
    if (!isMeeting(item)) return null;
    var span = el(
      "span",
      "badge" + (isLastTurn(item) ? " last" : ""),
      "회의 " + item.turn_index + "/" + item.max_turns
    );
    return span;
  }

  function avatar(speaker) {
    return el("span", "avatar", speaker.initial);
  }

  function meetingHead(item) {
    var topic = topicOf(item) || "자동 회의";
    var text = "🤝 자동 회의 · " + topic + " · " + item.max_turns + "턴";
    return el("div", "meeting-head", text);
  }

  function relayRow(item) {
    var speaker = speakerOf(item.source);
    var done = item.status === "done";
    var text =
      "🤝 회의 " +
      item.turn_index +
      "/" +
      item.max_turns +
      " · " +
      speaker.label +
      (done ? " 응답 도착" : "에게 전달 중");
    return el("div", "relay" + (done ? " done" : ""), text);
  }

  function userBubble(item) {
    var wrap = el("div", "msg me");
    var meta = el("div", "msg-meta");
    var time = el("span", null, fmtTime(item.created_at));
    var mark = badge(item);
    if (mark) meta.appendChild(mark);
    meta.appendChild(el("span", "name", "나"));
    meta.appendChild(time);
    wrap.appendChild(meta);
    wrap.appendChild(el("div", "bubble", stripHeader(item.message)));
    return wrap;
  }

  function replyBubble(item) {
    var speaker = speakerOf(item.source);
    var wrap = el("div", "msg " + speaker.key);
    var meta = el("div", "msg-meta");
    meta.appendChild(avatar(speaker));
    meta.appendChild(el("span", "name", speaker.label));
    var mark = badge(item);
    if (mark) meta.appendChild(mark);
    meta.appendChild(el("span", null, fmtTime(item.replied_at)));
    wrap.appendChild(meta);
    wrap.appendChild(el("div", "bubble", item.reply));
    return wrap;
  }

  function waitingBubble(item) {
    var speaker = speakerOf(item.source);
    var wrap = el("div", "msg " + speaker.key);
    var meta = el("div", "msg-meta");
    meta.appendChild(avatar(speaker));
    meta.appendChild(el("span", "name", speaker.label));
    var mark = badge(item);
    if (mark) meta.appendChild(mark);
    wrap.appendChild(meta);
    var bubble = el("div", "bubble");
    var typing = el("span", "typing");
    typing.appendChild(el("i"));
    typing.appendChild(el("i"));
    typing.appendChild(el("i"));
    bubble.appendChild(typing);
    wrap.appendChild(bubble);
    return wrap;
  }

  /**
   * @param {HTMLElement} container
   * @param {Array} items  피드 항목(시간순)
   * @param {Object} opts  {limit, compact}
   */
  function renderFeed(container, items, opts) {
    opts = opts || {};
    var list = (items || []).slice();
    if (opts.limit && list.length > opts.limit) list = list.slice(-opts.limit);

    container.innerHTML = "";
    var fragment = document.createDocumentFragment();
    var lastMeeting = null;

    list.forEach(function (item) {
      if (!item || !item.id) return;
      if (isMeeting(item) && item.meeting_id !== lastMeeting) {
        fragment.appendChild(meetingHead(item));
      }
      lastMeeting = isMeeting(item) ? item.meeting_id : null;

      if (isRelay(item)) {
        if (!opts.compact) fragment.appendChild(relayRow(item));
      } else {
        fragment.appendChild(userBubble(item));
      }

      if (item.reply) {
        fragment.appendChild(replyBubble(item));
      } else if (item.status === "pending") {
        fragment.appendChild(waitingBubble(item));
      }
    });

    container.appendChild(fragment);
    return container;
  }

  global.AIOfficeRender = {
    renderFeed: renderFeed,
    stripHeader: stripHeader,
    speakerOf: speakerOf,
    topicOf: topicOf,
    isMeeting: isMeeting,
    isRelay: isRelay,
    isLastTurn: isLastTurn,
    fmtTime: fmtTime
  };
})(window);
