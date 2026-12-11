/* Hub: mini board heatmap on team cards + compact usage summary strip. */
import { t } from './i18n.js';
import {
  COLS,
  SRC,
  DAY_MS,
  ago,
  esc,
  editorUsage,
  gaugeModel,
  isBusy,
  openCard,
  hubBoardForProject,
  envPeer,
  hubPanelsForFilter,
  hubProjectsForFilter,
  panelById,
  panelIsLiveForEnv,
  projectById,
  projectByIdEnv,
  projectName,
  projectOfPath,
  sessions,
  srcName,
  state,
} from './model.js';

const COL_LABEL = { backlog: 'BL', todo: 'TD', doing: 'DO', review: 'RV', qa: 'QA', done: 'DN' };

function panelShortLabel(panel) {
  if (!panel) return '—';
  if (panel.teamTemplateId === 'custom') return (panel.name?.trim() || t('hub.defaultCustomName')).slice(0, 10);
  const key = `hub.cardTitle.${panel.teamTemplateId}`;
  const label = t(key);
  return label === key ? panel.teamTemplateId.slice(0, 8).toUpperCase() : label;
}

function linkedOpenCards() {
  return hubProjectsForFilter()
    .filter((p) => !p.archived && !p.watched && p.panelId)
    .flatMap((p) =>
      (hubBoardForProject(p.id, p.envId ?? 'primary')?.cards ?? [])
        .filter(openCard)
        .map((c) => ({ ...c, pid: p.id, panelId: p.panelId, envId: p.envId ?? 'primary' })),
    );
}

export function panelHeatmapHtml(panel) {
  const counts = Object.fromEntries(COLS.map((col) => [col, 0]));
  const envId = panel.envId ?? 'primary';
  for (const c of linkedOpenCards().filter((x) => x.panelId === panel.id && (x.envId ?? 'primary') === envId)) {
    const col = COLS.includes(c.status) ? c.status : 'backlog';
    counts[col]++;
  }
  const max = Math.max(1, ...Object.values(counts));
  const cells = COLS.map((col) => {
    const n = counts[col];
    const h = n ? Math.max(4, Math.round((n / max) * 100)) : 0;
    const full = t(`hub.mcCol.${col}`);
    return `<span class="hub-heat__cell" data-col="${col}" style="--h:${h}%" title="${esc(full)}: ${n}"><i></i><b>${n || '·'}</b><span class="hub-heat__lab">${COL_LABEL[col]}</span></span>`;
  }).join('');
  return `<div class="hub-heat-wrap"><span class="hub-heat__title muted">${t('hub.mcHeatmap')}</span><div class="hub-heat" role="img" aria-label="${esc(t('hub.mcHeatmapAria'))}">${cells}</div></div>`;
}

function ideRows() {
  const since = Date.now() - DAY_MS;
  const list = gaugeModel()
    .map((g) => {
      const u = editorUsage(g.src);
      const busy = sessions().filter((s) => s.source === g.src && isBusy(s)).length;
      const recent = sessions().filter((s) => s.source === g.src && s.lastAt >= since && projectOfPath(s.project) && !projectOfPath(s.project).archived).length;
      const score = busy * 4 + recent + (g.live ? 2 : 0);
      const pct = g.worst === null ? null : Math.round(g.worst);
      return { src: g.src, score, pct, live: g.live, wait: g.wait, sessions: u.sessions };
    })
    .filter((x) => x.score > 0 || x.pct !== null)
    .sort((a, b) => b.score - a.score || (b.pct ?? 0) - (a.pct ?? 0))
    .slice(0, 5);
  const top = Math.max(1, ...list.map((x) => x.score));
  return list.map((row) => {
    const c = SRC[row.src]?.color ?? 'var(--muted)';
    const w = Math.round((row.score / top) * 100);
    const meta = row.pct !== null ? `${row.pct}%` : `${row.sessions}s`;
    return `<li class="hub-sum__ide" style="--c:${c}">
      <span class="hub-sum__edot" title="${esc(srcName(row.src))}"></span>
      <span class="hub-sum__lbl">${esc(srcName(row.src))}</span>
      <span class="hub-sum__val">${meta}${row.live ? '<span class="hub-sum__live" aria-hidden="true"></span>' : ''}</span>
      <span class="hub-sum__bar" style="--w:${w}%"><i></i></span>
    </li>`;
  });
}

function projectRows() {
  const since = Date.now() - DAY_MS;
  const rows = hubProjectsForFilter()
    .filter((p) => !p.archived && !p.watched && p.panelId)
    .map((p) => {
      const sess = sessions().filter((s) => s.project === p.path && s.lastAt >= since);
      const last = sess.length ? Math.max(...sess.map((s) => s.lastAt)) : 0;
      const busy = sess.some((s) => isBusy(s));
      return { p, last, busy, n: sess.length };
    })
    .filter((x) => x.last > 0)
    .sort((a, b) => b.last - a.last || b.n - a.n)
    .slice(0, 4);
  const top = Math.max(1, ...rows.map((x) => x.n));
  return rows.map(({ p, last, busy, n }) => {
    const w = Math.round((n / top) * 100);
    const panel = hubPanelsForFilter().find((x) => x.id === p.panelId && (x.envId ?? 'primary') === (p.envId ?? 'primary')) ?? panelById(p.panelId);
    return `<li class="hub-sum__proj">
      <span class="hub-sum__lbl" title="${esc(p.name)}">${esc(p.name)}<span class="hub-sum__tag">${esc(panelShortLabel(panel))}</span></span>
      <span class="hub-sum__val">${busy ? t('hub.sumLive') : ago(last)}</span>
      <span class="hub-sum__bar hub-sum__bar--soft" style="--w:${w}%"><i></i></span>
    </li>`;
  });
}

function teamRows() {
  return hubPanelsForFilter()
    .map((panel) => {
      const envId = panel.envId ?? 'primary';
      const paths = new Set((panel.projectIds ?? []).map((id) => projectByIdEnv(id, envId)?.path).filter(Boolean));
      const sess = envId === 'peer' ? (envPeer()?.sessions ?? []) : sessions();
      const busy = sess.filter((s) => s.project && paths.has(s.project) && isBusy(s)).length;
      const open = linkedOpenCards().filter((c) => c.panelId === panel.id && (c.envId ?? 'primary') === envId).length;
      const live = panelIsLiveForEnv(panel, envId);
      const score = busy * 3 + open + (live ? 2 : 0);
      return { panel, busy, open, live, score };
    })
    .sort((a, b) => b.score - a.score || b.busy - a.busy)
    .slice(0, 6)
    .map(({ panel, busy, open, live, score }) => {
      const w = Math.min(100, score * 12);
      const val = busy
        ? (open ? `${busy} · ${open}` : String(busy))
        : open
          ? String(open)
          : '—';
      return `<li class="hub-sum__team ${live ? 'hub-sum__team--live' : ''}" title="${esc(live ? t('hub.live') : t('hub.idleBadge'))}">
        <span class="hub-sum__lbl">${esc(panelShortLabel(panel))}</span>
        <span class="hub-sum__val">${esc(val)}</span>
        <span class="hub-sum__bar hub-sum__bar--team" style="--w:${w}%"><i></i></span>
      </li>`;
    });
}

/** Compact hub strip: IDEs, hot projects, per-team activity. */
export function hubSummaryHtml() {
  const ides = ideRows();
  const projs = projectRows();
  const teams = teamRows();
  if (!ides.length && !projs.length && !state.panels.length) return '';

  const col = (title, body, empty) =>
    body.length
      ? `<div class="hub-sum__col"><h3 class="hub-sum__h">${title}</h3><ul class="hub-sum__list">${body}</ul></div>`
      : `<div class="hub-sum__col hub-sum__col--empty"><h3 class="hub-sum__h">${title}</h3><p class="muted">${empty}</p></div>`;

  return `<section class="hub-sum" aria-label="${esc(t('hub.sumAria'))}">
    ${col(t('hub.sumIdes'), ides, t('hub.sumIdesEmpty'))}
    ${col(t('hub.sumProjects'), projs, t('hub.sumProjectsEmpty'))}
    ${state.panels.length ? col(t('hub.sumTeams'), teams, t('hub.sumTeamsEmpty')) : ''}
  </section>`;
}