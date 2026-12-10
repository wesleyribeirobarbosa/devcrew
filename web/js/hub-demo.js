/**
 * Localhost-only hub illustration (`?hub-demo`): fake panels, projects and sessions for docs screenshots.
 * No server state is changed; EventSource stays off.
 */

const DEMO_HOST = /^(localhost|127\.0\.0\.1)$/;

export function isHubDemo() {
  try {
    const u = new URL(location.href);
    return u.searchParams.has('hub-demo') && DEMO_HOST.test(location.hostname);
  } catch {
    return false;
  }
}

/** @returns {import('./model.js').Snapshot-ish} */
export function hubDemoSnapshot() {
  const now = Date.now();
  const iso = (t) => new Date(t).toISOString();
  const teamIds = ['software-delivery', 'product-design', 'platform-sre', 'game-development', 'data-ml'];
  const teamTemplates = teamIds.map((id) => ({
    id,
    title: id,
    titlePt: id,
    benchmarkRoles: ['po', 'tech-lead', 'dev', 'security', 'qa', 'designer', 'coordinator'],
  }));

  const defaultRoles = [
    { id: 'po', name: 'po', title: 'Product Owner', short: 'PO', color: '#ffb22e', main: false },
    { id: 'tech-lead', name: 'tech-lead', title: 'Tech Lead', short: 'TL', color: '#8b5cff', main: false },
    { id: 'dev', name: 'dev', title: 'Developer', short: 'DEV', color: '#05f5ff', main: false },
    { id: 'security', name: 'security', title: 'Security Engineer', short: 'SEC', color: '#ff7a45', main: false },
    { id: 'qa', name: 'qa', title: 'QA Engineer', short: 'QA', color: '#b6ff3b', main: false },
    { id: 'designer', name: 'designer', title: 'Designer', short: 'DES', color: '#c58bff', main: false },
    { id: 'coordinator', name: 'coordinator', title: 'Coordinator', short: 'COO', color: '#ff5fa2', main: true },
  ];

  const mkProj = (id, name, panelId) => ({
    id,
    name,
    path: `/demo/${name}`,
    panelId,
    addedAt: iso(now - 86400000 * 3),
  });

  const inbox = ['legacy-monolith', 'spike-auth', 'docs-site', 'infra-playbook', 'ml-experiment'].map((name, i) =>
    mkProj(`in${i}`, name, undefined),
  );

  const software = ['api-gateway', 'web-checkout', 'mobile-app', 'admin-console'].map((name, i) => mkProj(`sw${i}`, name, 'panel-sw'));
  const games = ['hero-rush', 'puzzle-rogue', 'tools-pipeline'].map((name, i) => mkProj(`gm${i}`, name, 'panel-gm'));
  const design = ['design-system', 'research-lab'].map((name, i) => mkProj(`pd${i}`, name, 'panel-pd'));
  const sre = ['k8s-platform', 'observability'].map((name, i) => mkProj(`sr${i}`, name, 'panel-sre'));
  const data = ['feature-store'].map((name, i) => mkProj(`dt${i}`, name, 'panel-dt'));

  const projects = [...inbox, ...software, ...games, ...design, ...sre, ...data];

  const mkCard = (id, status, title) => ({
    id,
    title,
    status,
    assignee: status === 'doing' ? 'dev' : status === 'review' ? 'tech-lead' : 'po',
    updatedAt: iso(now - 3600000),
  });

  const boards = {};
  const cardPlan = {
    sw0: ['doing', 'review', 'review', 'todo', 'backlog'],
    sw1: ['qa', 'doing', 'done', 'done'],
    sw2: ['review', 'doing'],
    sw3: ['backlog'],
    gm0: ['doing', 'todo', 'doing'],
    gm1: ['review'],
    pd0: ['doing', 'review'],
    sr0: ['todo', 'doing'],
    dt0: ['backlog', 'todo'],
  };
  for (const [pid, statuses] of Object.entries(cardPlan)) {
    boards[pid] = {
      version: 1,
      next: statuses.length + 1,
      cards: statuses.map((status, i) => mkCard(`C-${pid}-${i}`, status, `Sprint work ${i + 1}`)),
    };
  }

  const sessions = [
    {
      key: 'claude:demo-1',
      source: 'claude',
      project: '/demo/api-gateway',
      lastAt: now - 4000,
      agents: [{ id: 'a1', role: 'dev', card: 'sw0/C-sw0-0', last: 'Edit src/api.ts' }],
      models: {},
    },
    {
      key: 'cursor:demo-1',
      source: 'cursor',
      project: '/demo/web-checkout',
      lastAt: now - 120000,
      agents: [{ id: 'd1', role: 'dev', card: 'sw1/C-sw1-1', last: 'Implement checkout' }],
      models: {},
    },
    {
      key: 'kiro:demo-1',
      source: 'kiro',
      project: '/demo/hero-rush',
      lastAt: now - 600000,
      agents: [{ id: 'g1', role: 'dev', card: 'gm0/C-gm0-0', last: 'Balance levels' }],
      models: {},
    },
    {
      key: 'codex:demo-1',
      source: 'codex',
      project: '/demo/k8s-platform',
      lastAt: now - 900000,
      agents: [{ id: 's1', role: 'dev', card: 'sr0/C-sr0-1', last: 'Helm chart' }],
      models: {},
    },
    {
      key: 'antigravity:demo-1',
      source: 'antigravity',
      project: '/demo/design-system',
      lastAt: now - 1800000,
      agents: [{ id: 'p1', role: 'designer', card: 'pd0/C-pd0-0', last: 'Token spec' }],
      models: {},
    },
  ];

  const panels = [
    {
      id: 'panel-sw',
      name: 'Software delivery',
      teamTemplateId: 'software-delivery',
      projectIds: software.map((p) => p.id),
      createdAt: iso(now - 86400000 * 14),
      lastActiveAt: iso(now - 4000),
    },
    {
      id: 'panel-gm',
      name: 'Game development',
      teamTemplateId: 'game-development',
      projectIds: games.map((p) => p.id),
      createdAt: iso(now - 86400000 * 20),
      lastActiveAt: iso(now - 600000),
    },
    {
      id: 'panel-pd',
      name: 'Product design',
      teamTemplateId: 'product-design',
      projectIds: design.map((p) => p.id),
      createdAt: iso(now - 86400000 * 10),
      lastActiveAt: iso(now - 1800000),
    },
    {
      id: 'panel-sre',
      name: 'Platform SRE',
      teamTemplateId: 'platform-sre',
      projectIds: sre.map((p) => p.id),
      createdAt: iso(now - 86400000 * 30),
      lastActiveAt: iso(now - 900000),
    },
    {
      id: 'panel-dt',
      name: 'Data ML',
      teamTemplateId: 'data-ml',
      projectIds: data.map((p) => p.id),
      createdAt: iso(now - 86400000 * 7),
      lastActiveAt: iso(now - 7200000),
    },
  ];

  return {
    projects,
    panels,
    teamTemplates,
    panelRoles: {},
    boards,
    roles: {},
    defaultRoles,
    sessions,
    events: [],
    turns: [],
    limits: {
      claude: { meters: [{ label: '5-hour window', percent: 62 }] },
      kiro: { meters: [{ label: 'Credits', percent: 41 }] },
      codex: { meters: [{ label: 'Week', percent: 28 }] },
    },
  };
}