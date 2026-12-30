'use strict';

/*
 * Server-Sent Events hub + lightweight presence.
 *
 * Each browser opens /api/stream?room=CODE&who=him|her. We push tiny JSON
 * events so the other phone updates instantly, and we track which sides
 * currently have an open connection so we can show "online / offline".
 */

const conns = new Map(); // res -> { room, who }
const byRoom = new Map(); // room -> Set<res>
const typingByRoom = new Map(); // room -> { him: bool, her: bool }
const seenByRoom = new Map(); // room -> { him: ts, her: ts }

function add(room, who, res) {
  conns.set(res, { room, who });
  if (!byRoom.has(room)) byRoom.set(room, new Set());
  byRoom.get(room).add(res);
  emitPresence(room);
}

function remove(res) {
  const meta = conns.get(res);
  if (!meta) return;
  conns.delete(res);
  const set = byRoom.get(meta.room);
  if (set) {
    set.delete(res);
    if (set.size === 0) byRoom.delete(meta.room);
  }
  emitPresence(meta.room);
}

function presenceOf(room) {
  const set = byRoom.get(room);
  const p = { him: false, her: false, typing: { ...(typingByRoom.get(room) || { him: false, her: false }) }, seen: { ...(seenByRoom.get(room) || { him: 0, her: 0 }) } };
  if (!set) return p;
  for (const res of set) {
    const meta = conns.get(res);
    if (meta && (meta.who === 'him' || meta.who === 'her')) p[meta.who] = true;
  }
  return p;
}

function setTyping(room, who, val) {
  if (!room || (who !== 'him' && who !== 'her')) return;
  const cur = typingByRoom.get(room) || { him: false, her: false };
  cur[who] = !!val;
  typingByRoom.set(room, cur);
  broadcast(room, 'typing', { who, typing: !!val });
}

function setSeen(room, who, ts) {
  if (!room || (who !== 'him' && who !== 'her')) return;
  const cur = seenByRoom.get(room) || { him: 0, her: 0 };
  cur[who] = Math.max(cur[who] || 0, Number(ts) || 0);
  seenByRoom.set(room, cur);
  broadcast(room, 'presence', presenceOf(room));
}

function emitPresence(room) {
  if (!room) return;
  broadcast(room, 'presence', presenceOf(room));
}

function broadcast(room, event, payload) {
  const set = byRoom.get(room);
  if (!set || set.size === 0) return;
  const data = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const res of set) {
    try { res.write(data); } catch (e) { /* dropped */ }
  }
}

module.exports = { add, remove, broadcast, presenceOf, setTyping, setSeen, emitPresence };
