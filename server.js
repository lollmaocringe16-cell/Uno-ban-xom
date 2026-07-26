/* ============================================================
   UNO Ban Xom — MULTIPLAYER SERVER
   Node.js + Express + ws
   Server la "trong tai" giu toan bo state van bai.
============================================================ */
const express = require("express");
const http = require("http");
const { WebSocketServer } = require("ws");
const path = require("path");
const crypto = require("crypto");

const app = express();
app.use(express.static(path.join(__dirname, "public")));
const server = http.createServer(app);
const wss = new WebSocketServer({ server });

const PORT = process.env.PORT || 3000;
const COLORS = ["red", "yellow", "green", "blue"];
const UNO_CALL_WINDOW_MS = 4000;
const BOT_THINK_MS = 900;
const SIX_LABELS = ["Subo Kex", "Suna Lex", "Sortex Vex"];
const SIX_REVEAL_MS = 1800;
const SIX_TOTAL_MS = 6000;

/* ============================================================
   DECK HELPERS
============================================================ */
function makeDeck() {
  const deck = [];
  COLORS.forEach((c) => {
    deck.push({ color: c, type: "number", value: 0 });
    for (let v = 1; v <= 9; v++) {
      deck.push({ color: c, type: "number", value: v });
      deck.push({ color: c, type: "number", value: v });
    }
    for (let i = 0; i < 2; i++) {
      deck.push({ color: c, type: "skip" });
      deck.push({ color: c, type: "reverse" });
      deck.push({ color: c, type: "draw2" });
    }
  });
  for (let i = 0; i < 4; i++) {
    deck.push({ color: null, type: "wild" });
    deck.push({ color: null, type: "wild4" });
  }
  return deck.map((c) => ({ ...c, id: crypto.randomUUID() }));
}
function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}
function isDrawCard(c) {
  return c.type === "draw2" || c.type === "wild4";
}
function describeCard(c) {
  const names = { red: "Đỏ", yellow: "Vàng", green: "Xanh lá", blue: "Xanh dương" };
  if (c.type === "number") return `${names[c.color] || ""} ${c.value}`;
  if (c.type === "skip") return `${names[c.color] || ""} Skip`;
  if (c.type === "reverse") return `${names[c.color] || ""} Reverse`;
  if (c.type === "draw2") return `${names[c.color] || ""} +2`;
  if (c.type === "wild") return "Wild";
  if (c.type === "wild4") return "Wild +4";
  return "?";
}

/* ============================================================
   ROOM MANAGEMENT
============================================================ */
const rooms = new Map();

function makeRoomCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code;
  do {
    code = Array.from({ length: 5 }, () => chars[Math.floor(Math.random() * chars.length)]).join("");
  } while (rooms.has(code));
  return code;
}

function defaultSettings() {
  return {
    ruleStack: true,
    rule07: false,
    rule6: false,
    ruleChallenge: true,
    ruleColorBlock: false,
    ruleColorReverse: false,
    ruleDrawTillPlayable: false,
    timeMode: "unlimited", // "unlimited" | "limited"
    timeSeconds: 20,
  };
}

function createRoom(hostName, ws) {
  const code = makeRoomCode();
  const hostId = crypto.randomUUID();
  const room = {
    code,
    hostId,
    totalSeats: 4,
    settings: defaultSettings(),
    players: [
      { id: hostId, name: hostName || "Chủ phòng", isBot: false, ws, connected: true, hand: [], uno: false },
    ],
    started: false,
    game: null,
    unoTimer: null,
    turnTimeoutHandle: null,
    turnDeadline: null,
  };
  rooms.set(code, room);
  return room;
}
function findRoom(code) {
  return rooms.get((code || "").toUpperCase());
}
function fillWithBots(room) {
  let botN = 1;
  while (room.players.length < room.totalSeats) {
    room.players.push({
      id: "bot-" + crypto.randomUUID(),
      name: "Bot " + botN,
      isBot: true,
      ws: null,
      connected: true,
      hand: [],
      uno: false,
    });
    botN++;
  }
}
function broadcastRoomLobby(room) {
  const payload = {
    type: "room_update",
    code: room.code,
    hostId: room.hostId,
    totalSeats: room.totalSeats,
    started: room.started,
    settings: room.settings,
    players: room.players.map((p) => ({ id: p.id, name: p.name, isBot: p.isBot, connected: p.connected })),
  };
  room.players.forEach((p) => sendTo(p, payload));
}
function sendTo(player, payload) {
  if (player && player.ws && player.ws.readyState === 1) {
    player.ws.send(JSON.stringify(payload));
  }
}

/* ============================================================
   GAME LOGIC
============================================================ */
function startGame(room) {
  fillWithBots(room);
  const deck = shuffle(makeDeck());
  room.players.forEach((p) => {
    p.hand = [];
    p.finished = false;
    p.uno = false;
  });
  for (let r = 0; r < 7; r++) room.players.forEach((p) => p.hand.push(deck.pop()));

  let startCard,
    guard = 0;
  do {
    startCard = deck.pop();
    guard++;
  } while (startCard.type !== "number" && guard < 300);
  if (!startCard || startCard.type !== "number") startCard = { color: "red", type: "number", value: 0, id: crypto.randomUUID() };

  room.started = true;
  room.game = {
    deck,
    discard: [startCard],
    currentIndex: 0,
    direction: 1,
    currentColor: startCard.color,
    drawStack: 0,
    drawStackKind: null,
    lastWild4Player: null,
    lastWild4PrevColor: null,
    log: [],
    gameOver: false,
    winnerId: null,
    pendingDraw: false,
    phase: "turn", // "turn" | "await_target" | "await_six"
    pendingTargetFor: null,
    six: null,
  };
  logMsg(room, `Bắt đầu ván! Lá mở đầu: ${describeCard(startCard)}`);
  broadcastState(room);
  beginTurn(room, 0);
}

function logMsg(room, msg) {
  room.game.log.unshift(msg);
  if (room.game.log.length > 40) room.game.log.pop();
}
function nextIndex(room, from, dir, skip) {
  skip = skip || 0;
  const n = room.players.length;
  let idx = from;
  let steps = 1 + skip;
  let guard = 0;
  while (steps > 0 && guard < 2000) {
    idx = (idx + dir + n) % n;
    guard++;
    if (!room.players[idx].finished) steps--;
  }
  return idx;
}
function reshuffleIfNeeded(room) {
  const g = room.game;
  if (g.deck.length === 0) {
    const top = g.discard[g.discard.length - 1];
    const rest = g.discard.slice(0, -1);
    g.deck = shuffle(rest.map((c) => ({ ...c })));
    g.discard = [top];
  }
}
function drawOne(room) {
  reshuffleIfNeeded(room);
  const g = room.game;
  if (g.deck.length === 0) return null;
  return g.deck.pop();
}
function cardPlayable(room, card) {
  const g = room.game;
  if (g.drawStack > 0) {
    if (isDrawCard(card) && room.settings.ruleStack) return true;
    if (room.settings.ruleColorBlock && card.type === "skip" && card.color === g.currentColor) return true;
    if (room.settings.ruleColorReverse && card.type === "reverse" && card.color === g.currentColor) return true;
    return false;
  }
  const top = g.discard[g.discard.length - 1];
  if (card.type === "wild" || card.type === "wild4") return true;
  if (card.color === g.currentColor) return true;
  if (card.type === "number" && top.type === "number" && card.value === top.value) return true;
  if (card.type !== "number" && card.type === top.type) return true;
  return false;
}
function playableCards(room, player) {
  return player.hand.filter((c) => cardPlayable(room, c));
}
function clearUnoTimer(room) {
  if (room.unoTimer) {
    clearTimeout(room.unoTimer);
    room.unoTimer = null;
  }
}

/* ---------------- TURN / TIMER ---------------- */
function clearTurnTimer(room) {
  if (room.turnTimeoutHandle) {
    clearTimeout(room.turnTimeoutHandle);
    room.turnTimeoutHandle = null;
  }
  room.turnDeadline = null;
}
function beginTurn(room, idx) {
  const g = room.game;
  if (g.gameOver) return;
  g.currentIndex = idx;
  g.phase = "turn";
  g.pendingDraw = false;
  clearTurnTimer(room);
  if (room.settings.timeMode === "limited") {
    room.turnDeadline = Date.now() + room.settings.timeSeconds * 1000;
    room.turnTimeoutHandle = setTimeout(() => handleTurnTimeout(room), room.settings.timeSeconds * 1000);
  }
  broadcastState(room);
  maybeBotTurn(room);
}
function handleTurnTimeout(room) {
  const g = room.game;
  if (!g || g.gameOver || g.phase !== "turn") return;
  const idx = g.currentIndex;
  const player = room.players[idx];
  logMsg(room, `${player.name} hết giờ! Bốc bài phạt.`);
  if (g.drawStack > 0) {
    applyStackDraw(room, idx); // het gio thi khong duoc challenge, tu dong boc
  } else if (g.pendingDraw) {
    applyPass(room, idx);
  } else {
    if (room.settings.ruleDrawTillPlayable) {
      let guard = 0;
      while (guard < 200) {
        guard++;
        const c = drawOne(room);
        if (!c) break;
        player.hand.push(c);
        if (cardPlayable(room, c)) break;
      }
    } else {
      const c = drawOne(room);
      if (c) player.hand.push(c);
    }
    g.currentIndex = nextIndex(room, idx, g.direction, 0);
    broadcastState(room);
    beginTurn(room, g.currentIndex);
  }
}

/* ---------------- PLAY ---------------- */
function applyPlay(room, playerIdx, cardId, chosenColor) {
  const g = room.game;
  if (g.phase !== "turn") return { error: "Đang xử lý luật đặc biệt, chờ chút." };
  const player = room.players[playerIdx];
  const cIdx = player.hand.findIndex((c) => c.id === cardId);
  if (cIdx === -1) return { error: "Bài không hợp lệ." };
  const card = player.hand[cIdx];
  if (!cardPlayable(room, card)) return { error: "Không thể đánh lá này." };
  if ((card.type === "wild" || card.type === "wild4") && !COLORS.includes(chosenColor)) {
    return { error: "Cần chọn màu." };
  }

  clearUnoTimer(room);
  clearTurnTimer(room);
  const prevColor = g.currentColor;
  player.hand.splice(cIdx, 1);
  g.discard.push(card);
  g.currentColor = card.type === "wild" || card.type === "wild4" ? chosenColor : card.color;
  logMsg(room, `${player.name} đánh ${describeCard(card)}${card.type === "wild" || card.type === "wild4" ? " → " + chosenColor : ""}`);

  if (player.hand.length === 0) {
    player.finished = true;
    g.gameOver = true;
    g.winnerId = player.id;
    logMsg(room, `🎉 ${player.name} thắng ván này!`);
    broadcastState(room);
    return {};
  }

  if (player.hand.length === 1) {
    player.uno = false;
    room.unoTimer = setTimeout(() => {
      if (player.hand.length === 1 && !player.uno && !g.gameOver) {
        const p1 = drawOne(room);
        const p2 = drawOne(room);
        if (p1) player.hand.push(p1);
        if (p2) player.hand.push(p2);
        logMsg(room, `${player.name} quên hô UNO — bốc phạt 2 lá!`);
        broadcastState(room);
      }
    }, UNO_CALL_WINDOW_MS);
  } else {
    player.uno = false;
  }

  let skip = 0,
    dirFlip = 1;
  const wasStacked = g.drawStack > 0;
  if (card.type === "reverse") {
    const activeCount = room.players.filter((p) => !p.finished).length;
    if (activeCount === 2) skip = 1;
    else dirFlip = -1;
    if (wasStacked && card.color === prevColor && room.settings.ruleColorReverse) {
      logMsg(room, `🔁 ${player.name} Reverse cùng màu — chuyển hướng bài phạt!`);
    }
  }
  if (card.type === "skip") {
    skip = 1;
    if (wasStacked && card.color === prevColor && room.settings.ruleColorBlock) {
      g.drawStack = 0;
      g.drawStackKind = null;
      g.lastWild4Player = null;
      g.lastWild4PrevColor = null;
      logMsg(room, `🛡️ ${player.name} Skip cùng màu — chặn sạch bài phạt!`);
    }
  }
  if (card.type === "draw2") {
    g.drawStack += 2;
    g.drawStackKind = "draw2";
  }
  if (card.type === "wild4") {
    g.drawStack += 4;
    g.drawStackKind = "wild4";
    g.lastWild4Player = playerIdx;
    g.lastWild4PrevColor = prevColor;
  }
  g.direction *= dirFlip;
  const nxt = nextIndex(room, playerIdx, g.direction, skip);

  // luat dac biet: 0 xoay bai, 7 doi bai, 6 minigame
  if (room.settings.rule07 && card.type === "number" && card.value === 0) {
    broadcastState(room);
    doRule0(room, () => beginTurn(room, nxt));
    return {};
  }
  if (room.settings.rule07 && card.type === "number" && card.value === 7) {
    startRule7(room, playerIdx, nxt);
    return {};
  }
  if (room.settings.rule6 && card.type === "number" && card.value === 6) {
    startRule6(room, nxt);
    return {};
  }

  beginTurn(room, nxt);
  return {};
}

/* ---------------- DRAW / PASS ---------------- */
function applyStackDraw(room, playerIdx) {
  const g = room.game;
  const player = room.players[playerIdx];
  const n = g.drawStack;
  for (let i = 0; i < n; i++) {
    const c = drawOne(room);
    if (c) player.hand.push(c);
  }
  logMsg(room, `${player.name} bốc ${n} lá phạt.`);
  g.drawStack = 0;
  g.drawStackKind = null;
  g.lastWild4Player = null;
  g.lastWild4PrevColor = null;
  const nxt = nextIndex(room, playerIdx, g.direction, 0);
  broadcastState(room);
  beginTurn(room, nxt);
}
function applyDraw(room, playerIdx) {
  const g = room.game;
  if (g.phase !== "turn") return { error: "Đang xử lý luật đặc biệt, chờ chút." };
  const player = room.players[playerIdx];

  if (g.drawStack > 0) {
    clearTurnTimer(room);
    applyStackDraw(room, playerIdx);
    return {};
  }

  if (room.settings.ruleDrawTillPlayable) {
    let drawnCount = 0,
      guard = 0;
    while (guard < 200) {
      guard++;
      const c = drawOne(room);
      if (!c) break;
      player.hand.push(c);
      drawnCount++;
      if (cardPlayable(room, c)) break;
    }
    if (drawnCount === 0) return { error: "Hết bài để bốc." };
    logMsg(room, `${player.name} bốc ${drawnCount} lá đến khi có bài đánh được.`);
    g.pendingDraw = true;
    broadcastState(room);
    if (player.isBot) setTimeout(() => botResolveAfterDraw(room, playerIdx), BOT_THINK_MS);
    return {};
  }

  const c = drawOne(room);
  if (!c) return { error: "Hết bài để bốc." };
  player.hand.push(c);
  logMsg(room, `${player.name} bốc 1 lá.`);
  g.pendingDraw = true;
  broadcastState(room);
  if (player.isBot) setTimeout(() => botResolveAfterDraw(room, playerIdx), BOT_THINK_MS);
  return {};
}
function applyPass(room, playerIdx) {
  const g = room.game;
  if (!g.pendingDraw) return { error: "Chưa bốc bài." };
  const nxt = nextIndex(room, playerIdx, g.direction, 0);
  broadcastState(room);
  beginTurn(room, nxt);
  return {};
}
function applyCallUno(room, playerIdx) {
  const player = room.players[playerIdx];
  if (player.hand.length <= 1) {
    player.uno = true;
    clearUnoTimer(room);
    logMsg(room, `${player.name} hô UNO!`);
    broadcastState(room);
  }
  return {};
}

/* ---------------- CHALLENGE (tố gian +4) ---------------- */
function applyChallenge(room, challengerIdx) {
  const g = room.game;
  if (g.phase !== "turn") return { error: "Không hợp lệ lúc này." };
  const offerChallenge =
    room.settings.ruleChallenge &&
    g.drawStackKind === "wild4" &&
    g.lastWild4Player !== null &&
    g.lastWild4Player !== challengerIdx &&
    g.currentIndex === challengerIdx;
  if (!offerChallenge) return { error: "Không thể Challenge lúc này." };

  clearTurnTimer(room);
  const accuser = room.players[challengerIdx];
  const accusedIdx = g.lastWild4Player;
  const accused = room.players[accusedIdx];
  const prevColor = g.lastWild4PrevColor;
  const hadMatch = accused.hand.some((c) => c.color === prevColor);
  const amount = g.drawStack;

  g.drawStack = 0;
  g.drawStackKind = null;
  g.lastWild4Player = null;
  g.lastWild4PrevColor = null;

  if (hadMatch) {
    logMsg(room, `${accuser.name} Challenge thành công! ${accused.name} phải bốc ${amount} lá.`);
    for (let i = 0; i < amount; i++) {
      const c = drawOne(room);
      if (c) accused.hand.push(c);
    }
    broadcastState(room);
    beginTurn(room, challengerIdx);
  } else {
    const total = amount + 2;
    logMsg(room, `${accuser.name} Challenge thất bại! Bốc thêm 2 lá, tổng ${total} lá.`);
    for (let i = 0; i < total; i++) {
      const c = drawOne(room);
      if (c) accuser.hand.push(c);
    }
    const nxt = nextIndex(room, challengerIdx, g.direction, 0);
    broadcastState(room);
    beginTurn(room, nxt);
  }
  return {};
}

/* ---------------- RULE 0 — xoay bài ---------------- */
function doRule0(room, cb) {
  const g = room.game;
  clearTurnTimer(room);
  g.phase = "turn";
  const act = room.players.filter((p) => !p.finished);
  if (act.length < 2) {
    cb();
    return;
  }
  const hands = act.map((p) => p.hand);
  const n = act.length;
  const dir = g.direction;
  const newHands = act.map((p, i) => {
    const srcIndex = ((i - dir) % n + n) % n;
    return hands[srcIndex];
  });
  act.forEach((p, i) => {
    p.hand = newHands[i];
  });
  logMsg(room, "🔄 Luật 0: tất cả bài xoay vòng theo chiều đánh!");
  broadcastState(room);
  setTimeout(cb, 900);
}

/* ---------------- RULE 7 — đổi bài ---------------- */
function startRule7(room, playerIdx, nextIdxAfter) {
  const g = room.game;
  clearTurnTimer(room);
  const player = room.players[playerIdx];
  const others = room.players.filter((p, i) => i !== playerIdx && !p.finished);
  if (others.length === 0) {
    beginTurn(room, nextIdxAfter);
    return;
  }
  g.phase = "await_target";
  g.pendingTargetFor = { playerIdx, nextIdxAfter };
  broadcastState(room);
  if (player.isBot) {
    const target = others.reduce((a, b) => (a.hand.length <= b.hand.length ? a : b));
    const targetIdx = room.players.indexOf(target);
    setTimeout(() => resolveRule7(room, playerIdx, targetIdx, nextIdxAfter), BOT_THINK_MS);
  }
}
function resolveRule7(room, playerIdx, targetIdx, nextIdxAfter) {
  const g = room.game;
  if (g.phase !== "await_target") return;
  const a = room.players[playerIdx];
  const b = room.players[targetIdx];
  const tmp = a.hand;
  a.hand = b.hand;
  b.hand = tmp;
  logMsg(room, `🔀 ${a.name} đổi bài với ${b.name}!`);
  g.phase = "turn";
  g.pendingTargetFor = null;
  broadcastState(room);
  beginTurn(room, nextIdxAfter);
}

/* ---------------- RULE 6 — minigame Subo Kex ---------------- */
function startRule6(room, nextIdxAfter) {
  const g = room.game;
  clearTurnTimer(room);
  const correctIdx = Math.floor(Math.random() * 3);
  g.phase = "await_six";
  g.six = { correctIdx, resolved: false, nextIdxAfter, revealAt: Date.now() + SIX_REVEAL_MS };
  logMsg(room, "🎯 Minigame Sáu bắt đầu! Bấm đúng đáp án nhanh nhất.");
  broadcastState(room);

  // bots doan sau 1 khoang thoi gian ngau nhien
  room.players.forEach((p, idx) => {
    if (!p.isBot || p.finished) return;
    const reaction = 300 + Math.random() * (SIX_REVEAL_MS + 1600);
    setTimeout(() => {
      if (!g.six || g.six.resolved) return;
      const guess = Math.random() < 0.7 ? correctIdx : Math.floor(Math.random() * 3);
      if (guess === correctIdx) resolveRule6(room, idx, correctIdx);
    }, reaction);
  });

  setTimeout(() => {
    if (g.six && !g.six.resolved) {
      g.six.resolved = true;
      logMsg(room, "🎯 Minigame Sáu: không ai bấm kịp — mọi người bốc 1 lá.");
      room.players.forEach((p) => {
        if (!p.finished) {
          const c = drawOne(room);
          if (c) p.hand.push(c);
        }
      });
      g.phase = "turn";
      const doneNext = g.six.nextIdxAfter;
      g.six = null;
      broadcastState(room);
      beginTurn(room, doneNext);
    }
  }, SIX_TOTAL_MS);
}
function resolveRule6(room, winnerIdx, pick) {
  const g = room.game;
  if (!g.six || g.six.resolved) return;
  g.six.resolved = true;
  const winner = room.players[winnerIdx];
  logMsg(room, `🎯 Minigame Sáu: ${winner.name} bấm đúng nhanh nhất — miễn phạt!`);
  room.players.forEach((p, i) => {
    if (!p.finished && i !== winnerIdx) {
      const c = drawOne(room);
      if (c) p.hand.push(c);
    }
  });
  g.phase = "turn";
  const nxt = g.six.nextIdxAfter;
  g.six = null;
  broadcastState(room);
  beginTurn(room, nxt);
}

/* ============================================================
   BOT AI
============================================================ */
function botAct(room, idx) {
  const g = room.game;
  if (g.gameOver || g.phase !== "turn") return;
  const player = room.players[idx];
  if (player.finished) return;

  if (g.drawStack > 0) {
    const blockCards = room.settings.ruleColorBlock
      ? player.hand.filter((c) => c.type === "skip" && c.color === g.currentColor)
      : [];
    if (blockCards.length > 0) {
      applyPlay(room, idx, blockCards[0].id);
      return;
    }
    const stackCards = room.settings.ruleStack ? player.hand.filter(isDrawCard) : [];
    if (stackCards.length > 0) {
      const card = stackCards[0];
      const color = card.type === "wild4" ? botPickColor(player) : undefined;
      applyPlay(room, idx, card.id, color);
      return;
    }
    const redirectCards = room.settings.ruleColorReverse
      ? player.hand.filter((c) => c.type === "reverse" && c.color === g.currentColor)
      : [];
    if (redirectCards.length > 0) {
      applyPlay(room, idx, redirectCards[0].id);
      return;
    }
    const offerChallenge =
      room.settings.ruleChallenge && g.drawStackKind === "wild4" && g.lastWild4Player !== null && g.lastWild4Player !== idx;
    if (offerChallenge && Math.random() < 0.3) {
      applyChallenge(room, idx);
      return;
    }
    applyStackDraw(room, idx);
    return;
  }

  const playable = playableCards(room, player);
  if (playable.length === 0) {
    applyDraw(room, idx);
    return;
  }
  const priority = ["wild4", "draw2", "skip", "reverse", "wild", "number"];
  playable.sort((a, b) => priority.indexOf(a.type) - priority.indexOf(b.type));
  const chosen = playable[0];
  const color = chosen.type === "wild" || chosen.type === "wild4" ? botPickColor(player) : undefined;
  if (player.hand.length === 1) player.uno = true;
  applyPlay(room, idx, chosen.id, color);
}
function botPickColor(player) {
  const counts = { red: 0, yellow: 0, green: 0, blue: 0 };
  player.hand.forEach((c) => {
    if (c.color) counts[c.color]++;
  });
  let best = "red",
    bestN = -1;
  COLORS.forEach((c) => {
    if (counts[c] > bestN) {
      bestN = counts[c];
      best = c;
    }
  });
  return best;
}
function botResolveAfterDraw(room, idx) {
  const g = room.game;
  if (g.gameOver || !g.pendingDraw || g.phase !== "turn") return;
  const player = room.players[idx];
  const justDrawn = player.hand[player.hand.length - 1];
  if (justDrawn && cardPlayable(room, justDrawn)) {
    const color = justDrawn.type === "wild" || justDrawn.type === "wild4" ? botPickColor(player) : undefined;
    applyPlay(room, idx, justDrawn.id, color);
  } else {
    applyPass(room, idx);
  }
}
function maybeBotTurn(room) {
  const g = room.game;
  if (!g || g.gameOver || g.phase !== "turn") return;
  const player = room.players[g.currentIndex];
  if (player && player.isBot && !g.pendingDraw) {
    setTimeout(() => botAct(room, g.currentIndex), BOT_THINK_MS);
  }
}

/* ============================================================
   STATE BROADCAST
============================================================ */
function broadcastState(room) {
  const g = room.game;
  if (!g) return;
  room.players.forEach((viewer) => {
    const offerChallengeForViewer =
      g.phase === "turn" &&
      room.players[g.currentIndex] === viewer &&
      g.drawStack > 0 &&
      room.settings.ruleChallenge &&
      g.drawStackKind === "wild4" &&
      g.lastWild4Player !== null &&
      room.players[g.lastWild4Player] !== viewer;
    const payload = {
      type: "state",
      code: room.code,
      you: { id: viewer.id, hand: viewer.hand, uno: viewer.uno },
      players: room.players.map((p, i) => ({
        id: p.id,
        name: p.name,
        isBot: p.isBot,
        connected: p.connected,
        handCount: p.hand.length,
        finished: p.finished,
        uno: p.uno,
        isCurrent: g.currentIndex === i,
      })),
      discardTop: g.discard[g.discard.length - 1],
      currentColor: g.currentColor,
      direction: g.direction,
      drawStack: g.drawStack,
      drawStackKind: g.drawStackKind,
      ruleStack: room.settings.ruleStack,
      ruleColorBlock: room.settings.ruleColorBlock,
      ruleColorReverse: room.settings.ruleColorReverse,
      pendingDraw: g.pendingDraw,
      currentIndex: g.currentIndex,
      phase: g.phase,
      canChallenge: offerChallengeForViewer,
      targetChoice:
        g.phase === "await_target" && room.players[g.pendingTargetFor.playerIdx] === viewer
          ? room.players
              .map((p, i) => ({ id: p.id, name: p.name, handCount: p.hand.length, idx: i }))
              .filter((p, i) => i !== g.pendingTargetFor.playerIdx && !room.players[i].finished)
          : null,
      six:
        g.phase === "await_six" && g.six
          ? { labels: SIX_LABELS, resolved: g.six.resolved, revealAt: g.six.revealAt, endsAt: g.six.revealAt - SIX_REVEAL_MS + SIX_TOTAL_MS }
          : null,
      turnDeadline: room.turnDeadline,
      timeSeconds: room.settings.timeSeconds,
      log: g.log.slice(0, 12),
      gameOver: g.gameOver,
      winnerId: g.winnerId,
      deckCount: g.deck.length,
    };
    sendTo(viewer, payload);
  });
}

/* ============================================================
   WEBSOCKET WIRING
============================================================ */
wss.on("connection", (ws) => {
  let room = null;
  let playerId = null;

  ws.on("message", (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }

    if (msg.type === "create_room") {
      room = createRoom((msg.name || "Chủ phòng").slice(0, 20), ws);
      playerId = room.hostId;
      ws.send(JSON.stringify({ type: "joined", playerId, code: room.code, isHost: true }));
      broadcastRoomLobby(room);
      return;
    }
    if (msg.type === "join_room") {
      const r = findRoom(msg.code);
      if (!r) {
        ws.send(JSON.stringify({ type: "error", message: "Không tìm thấy phòng." }));
        return;
      }
      if (r.started) {
        ws.send(JSON.stringify({ type: "error", message: "Ván đã bắt đầu, không thể vào giữa chừng." }));
        return;
      }
      if (r.players.filter((p) => !p.isBot).length >= r.totalSeats) {
        ws.send(JSON.stringify({ type: "error", message: "Phòng đã đầy." }));
        return;
      }
      room = r;
      playerId = crypto.randomUUID();
      room.players.push({ id: playerId, name: (msg.name || "Người chơi").slice(0, 20), isBot: false, ws, connected: true, hand: [], uno: false });
      ws.send(JSON.stringify({ type: "joined", playerId, code: room.code, isHost: false }));
      broadcastRoomLobby(room);
      return;
    }

    if (!room) return;
    const idx = room.players.findIndex((p) => p.id === playerId);
    if (idx === -1) return;

    if (msg.type === "set_total_seats" && playerId === room.hostId && !room.started) {
      room.totalSeats = Math.max(2, Math.min(4, parseInt(msg.total, 10) || 4));
      broadcastRoomLobby(room);
      return;
    }
    if (msg.type === "set_settings" && playerId === room.hostId && !room.started) {
      const s = msg.settings || {};
      if (typeof s.ruleStack === "boolean") room.settings.ruleStack = s.ruleStack;
      if (typeof s.rule07 === "boolean") room.settings.rule07 = s.rule07;
      if (typeof s.rule6 === "boolean") room.settings.rule6 = s.rule6;
      if (typeof s.ruleChallenge === "boolean") room.settings.ruleChallenge = s.ruleChallenge;
      if (typeof s.ruleColorBlock === "boolean") room.settings.ruleColorBlock = s.ruleColorBlock;
      if (typeof s.ruleColorReverse === "boolean") room.settings.ruleColorReverse = s.ruleColorReverse;
      if (typeof s.ruleDrawTillPlayable === "boolean") room.settings.ruleDrawTillPlayable = s.ruleDrawTillPlayable;
      if (s.timeMode === "limited" || s.timeMode === "unlimited") room.settings.timeMode = s.timeMode;
      if (s.timeSeconds) room.settings.timeSeconds = Math.max(10, Math.min(60, parseInt(s.timeSeconds, 10) || 20));
      broadcastRoomLobby(room);
      return;
    }
    if (msg.type === "start_game" && playerId === room.hostId && !room.started) {
      startGame(room);
      return;
    }
    if (msg.type === "play_again" && playerId === room.hostId) {
      startGame(room);
      return;
    }

    if (!room.started || !room.game) return;

    if (msg.type === "call_uno") {
      applyCallUno(room, idx);
      return;
    }
    if (msg.type === "choose_target" && room.game.phase === "await_target") {
      const pt = room.game.pendingTargetFor;
      if (pt && pt.playerIdx === idx) {
        const targetIdx = room.players.findIndex((p) => p.id === msg.targetId);
        if (targetIdx !== -1) resolveRule7(room, idx, targetIdx, pt.nextIdxAfter);
      }
      return;
    }
    if (msg.type === "six_pick" && room.game.phase === "await_six") {
      const g = room.game;
      if (g.six && !g.six.resolved && typeof msg.pick === "number") {
        if (msg.pick === g.six.correctIdx) resolveRule6(room, idx, msg.pick);
        else sendTo(room.players[idx], { type: "six_wrong" });
      }
      return;
    }

    if (idx !== room.game.currentIndex) return;

    let result = {};
    if (msg.type === "play_card") result = applyPlay(room, idx, msg.cardId, msg.chosenColor);
    else if (msg.type === "draw_card") result = applyDraw(room, idx);
    else if (msg.type === "pass_turn") result = applyPass(room, idx);
    else if (msg.type === "challenge_wild4") result = applyChallenge(room, idx);

    if (result && result.error) {
      sendTo(room.players[idx], { type: "error", message: result.error });
    }
  });

  ws.on("close", () => {
    if (!room) return;
    const p = room.players.find((pp) => pp.id === playerId);
    if (p) {
      p.connected = false;
      p.ws = null;
      if (!room.started) {
        room.players = room.players.filter((pp) => pp.id !== playerId);
        if (room.players.length === 0) rooms.delete(room.code);
        else {
          if (playerId === room.hostId) room.hostId = room.players[0].id;
          broadcastRoomLobby(room);
        }
      } else {
        broadcastRoomLobby(room);
        broadcastState(room);
      }
    }
  });
});

server.listen(PORT, () => {
  console.log("UNO server dang chay tren port " + PORT);
});
