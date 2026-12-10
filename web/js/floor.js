/* devcrew dashboard: the team floor. One station per role of the scope; figures arrive, leave and
   walk cards from one station to another (handoffs). Motion follows the toggle and prefers-reduced-motion. */
import { esc, hooks, instances, roleById, roleStatus, scopeRoles, ui } from './model.js';

const $ = (sel, root = document) => root.querySelector(sel);
const invalidate = () => hooks.invalidate();
/** A role with nothing to do stays at its desk this long before it leaves, so a stop and an immediate restart do not flicker. */
const LEAVE_GRACE_MS = 2500;
const WALK_EASE = 'cubic-bezier(.45, 0, .25, 1)';
/** How far from the chair a figure appears or fades out, in units of the scene: a few steps. */
const STEPS_AWAY = 30;
const reduced = () => !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
export const motionOn = () => ui.motion && !reduced();

const GHOST = (dx, dy, o) => `<g class="ghost" transform="translate(${dx} ${dy})" opacity="${o}"><circle cx="17" cy="13" r="5.2"/><path d="M17 21.5 16 34"/></g>`;
/** A desk with a seated operator: head without a face, simple body, one accent band in the role colour. */
export function deskSceneSvg(n) {
  return `<svg class="scene" viewBox="0 0 72 46" aria-hidden="true">
    ${n > 2 ? GHOST(-11, -2, 0.2) : ''}${n > 1 ? GHOST(-6, -1, 0.36) : ''}
    <path class="chair" d="M9 24v12h13M15 36v10"/>
    <g class="fig"><circle class="fig__head" cx="17" cy="13" r="5.2"/><path class="fig__body" d="M17 21.5 16 34"/><path class="fig__leg" d="M17 35.5h12v9.5h3.5"/><path class="fig__accent" d="M14 22.5h6"/><path class="fig__arm" d="M18 24l5 6.5 10-1.5"/></g>
    <path class="desk" d="M30 32.5h36M62 32.5V46"/><path class="kb" d="M33 30.5h9"/>
    <g class="mon"><rect x="46" y="13" width="17" height="12.5" rx="1.6"/><path class="mon__stand" d="M54.5 25.5v7"/><path class="mon__code" d="M49 17h6M49 20h4"/><rect class="mon__caret" x="57.4" y="15.6" width="1.8" height="5"/></g>
  </svg>`;
}
/** The same figure standing, with a two-pose walk cycle (legs-a / legs-b). */
const walkerSvg = () => `<svg viewBox="0 0 24 46" aria-hidden="true"><g class="fig"><circle class="fig__head" cx="12" cy="7.2" r="5.2"/><path class="fig__body" d="M12 15.5V29"/><path class="fig__leg legs-a" d="M12 30 7 43.5M12 30l5 13.5"/><path class="fig__leg legs-b" d="M12 30l-1 13.5M12 30l1.5 13.5"/><path class="fig__accent" d="M9 16.5h6"/><path class="fig__arm" d="M12.5 18l4 6 4-1.5"/></g></svg>`;

/** The stations: one per role of the scope, with its count (×N) and status. Returns the HTML. */
export function teamHtml() {
  syncSeats();
  return scopeRoles()
    .map((r) => {
      const st = roleStatus(r);
      // The figure is at the desk only while the role has work (plus a short grace). Otherwise the desk is empty.
      const empty = ui.seat[r.id]?.at !== 'in';
      const recv = (ui.recv[r.id] ?? 0) > Date.now();
      return `<button type="button" class="station ${st.n ? 'busy' : ''} ${empty ? 'vacant' : ''} ${recv ? 'recv' : ''}" data-role="${esc(r.id)}" data-k="st-${esc(r.id)}" style="--c:${esc(r.color)}" aria-label="${esc(r.title)}: ${esc(st.text)}" title="${esc(r.title)} · ${esc(st.text)}">
      <span class="station__scene">${deskSceneSvg(empty ? 0 : st.n)}${st.n > 1 && !empty ? `<span class="station__badge">×${st.n}</span>` : ''}</span>
      <span class="station__label"><b>${esc(r.short)}</b><span>${esc(r.label)}</span></span>
      <span class="station__status">${esc(st.text).replace(/^working · |holds /, '<span class="xw">$&</span>')}</span>
    </button>`;
    })
    .join('');
}

function stationPoint(roleId) {
  const svg = document.querySelector(`.station[data-role="${CSS.escape(roleId)}"] .scene`);
  if (!svg) return null;
  const r = svg.getBoundingClientRect();
  if (!r.width) return null;
  const f = $('#floor').getBoundingClientRect();
  const u = r.width / 72; // one unit of the scene's viewBox, in px
  return { x: r.left - f.left + 17 * u, desk: r.left - f.left + 70 * u, left: r.left - f.left, top: r.top - f.top, bottom: r.bottom - f.top, h: r.height, u };
}
/** A standing figure in the walkers layer, facing 'r' or 'l'. With a card id it carries the card. */
function walkerEl(color, p, x, dir, cardId) {
  const el = document.createElement('div');
  el.className = `walker ${dir} ${cardId ? '' : 'solo'}`;
  el.style.cssText = `--c:${color};width:${24 * p.u}px;height:${p.h}px;top:${p.bottom - p.h}px;transform:translateX(${x}px)`;
  el.innerHTML = `<span class="walker__fig">${walkerSvg()}</span>${cardId ? `<span class="token">${esc(cardId)}</span>` : ''}`;
  $('#walkers').append(el);
  return el;
}
const dropSeatWalker = (seat) => (seat.el?.remove(), (seat.el = null));
/** Keeps each desk in step with the data: a role with work is at its desk, a role without work leaves after a short grace. */
function syncSeats() {
  const snap = ui.seatSnap;
  ui.seatSnap = false;
  for (const r of scopeRoles()) {
    const n = instances(r).length;
    const seat = (ui.seat[r.id] ??= { at: n ? 'in' : 'out', idleAt: 0, el: null });
    if (snap) {
      dropSeatWalker(seat);
      Object.assign(seat, { at: n ? 'in' : 'out', idleAt: 0 });
    } else if (n) {
      seat.idleAt = 0;
      if (seat.at === 'out' || seat.at === 'leaving') arrive(r, seat);
    } else if (seat.at === 'in') {
      if (!seat.idleAt) (seat.idleAt = Date.now()), setTimeout(invalidate, LEAVE_GRACE_MS + 40);
      else if (Date.now() - seat.idleAt >= LEAVE_GRACE_MS) leave(r, seat);
    }
    if (seat.at === 'in') pickUp(r.id);
  }
}
/** Drops every walker and laid card: the floor shows another scope, or a fresh snapshot. */
export function resetFloor() {
  const layer = $('#walkers');
  if (layer) layer.innerHTML = '';
  for (const k of Object.keys(ui.seat)) delete ui.seat[k];
  for (const k of Object.keys(ui.laid)) delete ui.laid[k];
  ui.seatSnap = true;
}
/** The figure walks in from a few steps away, sits, and the monitor lights up. Without motion it is simply there. */
function arrive(role, seat) {
  dropSeatWalker(seat);
  const p = motionOn() && !document.hidden ? stationPoint(role.id) : null;
  if (!p) return void (seat.at = 'in');
  seat.at = 'arriving';
  const x1 = p.x - 12 * p.u;
  const x0 = x1 - STEPS_AWAY * p.u;
  const el = (seat.el = walkerEl(role.color, p, x0, 'r'));
  el.animate([{ transform: `translateX(${x0}px)`, opacity: 0 }, { opacity: 1, offset: 0.4 }, { transform: `translateX(${x1}px)`, opacity: 1 }], { duration: 900, easing: WALK_EASE, fill: 'forwards' }).onfinish = () => {
    if (seat.el !== el) return;
    seat.el = null;
    seat.at = 'in';
    invalidate();
    el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 160, fill: 'forwards' }).onfinish = () => el.remove();
  };
}
/** The figure stands up, takes a few steps away along the floor and fades out. Without motion it is simply gone. */
function leave(role, seat) {
  seat.idleAt = 0;
  dropSeatWalker(seat);
  const p = motionOn() && !document.hidden ? stationPoint(role.id) : null;
  if (!p) return void (seat.at = 'out');
  seat.at = 'leaving';
  const x1 = p.x - 12 * p.u;
  const x0 = x1 - STEPS_AWAY * p.u;
  const el = (seat.el = walkerEl(role.color, p, x1, 'l'));
  el.animate([{ transform: `translateX(${x1}px)`, opacity: 1 }, { opacity: 1, offset: 0.5 }, { transform: `translateX(${x0}px)`, opacity: 0 }], { duration: 1000, easing: WALK_EASE, fill: 'forwards' }).onfinish = () => {
    if (seat.el !== el) return;
    dropSeatWalker(seat);
    seat.at = 'out';
    invalidate();
  };
}
/** The card is laid on an empty desk and waits there for the role, which takes it when it sits down. */
function layCard(roleId, cardId, color) {
  const p = stationPoint(roleId);
  if (!p) return;
  const el = document.createElement('span');
  el.className = 'token token--laid';
  el.style.cssText = `--c:${color};left:${p.left + 26 * p.u}px;top:${p.top + 32 * p.u}px`;
  el.textContent = cardId;
  $('#walkers').append(el);
  (ui.laid[roleId] ??= []).push(el);
  setTimeout(() => takeCard(roleId, el), 6000); // nobody came: the card stays with the role ("holds C-031"), the token goes
}
function takeCard(roleId, el) {
  const list = ui.laid[roleId] ?? [];
  if (!list.includes(el)) return;
  ui.laid[roleId] = list.filter((x) => x !== el);
  el.classList.add('taken');
  setTimeout(() => el.remove(), 320);
}
const pickUp = (roleId) => (ui.laid[roleId] ?? []).forEach((el) => takeCard(roleId, el));
/** A card changed hands on the board: a figure in the giver's colour walks it to the receiver. */
export function handoff(fromId, toId, cardId) {
  if (document.hidden) return;
  const from = roleById(fromId);
  const to = roleById(toId);
  if (!from || !to) return;
  const a = stationPoint(from.id);
  const b = stationPoint(to.id);
  if (!a || !b) return;
  const light = (ms) => {
    ui.recv[to.id] = Date.now() + ms;
    setTimeout(invalidate, ms + 40);
    invalidate();
  };
  const dir = b.x > a.x ? 1 : -1;
  if (!motionOn()) {
    // No motion: a short line on the floor from one station to the other, with the card id.
    const el = document.createElement('div');
    el.className = `hline ${dir === 1 ? 'r' : 'l'}`;
    el.style.cssText = `--c:${from.color};left:${Math.min(a.x, b.x)}px;width:${Math.abs(b.x - a.x)}px;top:${a.bottom - 2}px`;
    el.innerHTML = `<span class="token">${esc(cardId)}</span>`;
    $('#walkers').append(el);
    light(1500);
    return void setTimeout(() => el.remove(), 1500);
  }
  // A giver with nothing left to do gets up with the card and does not come back: its desk is empty from now on.
  // With other instances still at work, a second figure walks the card and returns.
  const fromSeat = (ui.seat[from.id] ??= { at: 'out', idleAt: 0, el: null });
  const leaves = instances(from).length === 0;
  const wasSeated = fromSeat.at === 'in';
  if (leaves) (dropSeatWalker(fromSeat), Object.assign(fromSeat, { at: 'out', idleAt: 0 }));
  const toEmpty = () => ui.seat[to.id]?.at !== 'in';
  const w = 24 * a.u;
  const start = a.x - w / 2;
  // Stop beside the receiver: left of the chair when coming from the left (at the chair when nobody sits there), at the desk's end otherwise.
  const stop = (dir === 1 ? b.x - (toEmpty() ? 4 : 19) * b.u : b.desk + 2 * b.u) - w / 2;
  const el = walkerEl(from.color, a, start, dir === 1 ? 'r' : 'l', cardId);
  invalidate();
  const walk = (x0, x1, ms, o0 = 1, o1 = 1) => el.animate([{ transform: `translateX(${x0}px)`, opacity: o0 }, { opacity: 1, offset: 0.45 }, { transform: `translateX(${x1}px)`, opacity: o1 }], { duration: ms, easing: WALK_EASE, fill: 'forwards' });
  walk(start, stop, 820, wasSeated ? 1 : 0).onfinish = () => {
    // Nobody at the receiving desk: the card is laid on the desk, never handed to an empty chair.
    if (toEmpty()) (el.classList.add('laid'), layCard(to.id, cardId, from.color));
    el.classList.add('gave');
    light(900);
    setTimeout(() => {
      el.classList.remove('r', 'l', 'gave');
      el.classList.add(dir === 1 ? 'l' : 'r', 'back');
      const end = leaves ? stop - dir * STEPS_AWAY * a.u : start;
      walk(stop, end, leaves ? 760 : 720, 1, leaves ? 0 : 1).onfinish = () => el.remove();
    }, 300);
  };
}
