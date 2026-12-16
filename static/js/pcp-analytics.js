(() => {
  const root = document.querySelector("[data-pcp-dashboard]");
  if (!root) return;

  const API = "https://pcp-visibility-dashboard.pcp-024.workers.dev/api/dashboard";
  const filter = root.querySelector("[data-period-filter]");
  const status = root.querySelector("[data-dashboard-status]");
  const number = value => value == null ? "Unavailable" : new Intl.NumberFormat().format(value);
  let payload;

  const fillTable = (selector, rows, columns, emptyMessage) => {
    const body = root.querySelector(selector);
    body.replaceChildren();
    if (!rows?.length) {
      const row = document.createElement("tr");
      const cell = document.createElement("td");
      cell.colSpan = columns.length;
      cell.textContent = emptyMessage;
      row.append(cell);
      body.append(row);
      return;
    }
    for (const item of rows) {
      const row = document.createElement("tr");
      for (const column of columns) {
        const cell = document.createElement("td");
        cell.textContent = column(item);
        row.append(cell);
      }
      body.append(row);
    }
  };

  function render() {
    if (!payload) return;
    const days = filter.value;
    const cutoff = days === "all" ? null : Date.parse(payload.generatedAt.slice(0, 10)) - Number(days) * 86400000;
    const inRange = item => !cutoff || Date.parse(item.timestamp || item.date) >= cutoff;
    const github = payload.sources.github;
    const cloudflare = payload.sources.cloudflare;
    const views = github.viewsDaily?.filter(inRange) ?? [];
    const history = github.cloneHistory;
    const clones = (history?.daily ?? github.clonesDaily ?? []).filter(inRange);
    const early = history?.early;
    const includeWeek = early && (!cutoff || cutoff <= Date.parse(early.start));
    const cloneCount = clones.reduce((n, row) => n + row.count, includeWeek ? early.count : 0);
    const website = cloudflare.daily?.filter(inRange) ?? [];
    const total = (rows, key) => rows.reduce((sum, item) => sum + (item[key] ?? 0), 0);
    const dateRange = rows => rows.length
      ? `${new Date(rows[0].timestamp).toLocaleDateString()} to ${new Date(rows.at(-1).timestamp).toLocaleDateString()}`
      : "no daily observations";
    const label = days === "all" ? "All available history" : `Selected ${days}-day period where reported`;
    const githubLabel = days === "all"
      ? "All available data in GitHub's rolling 14-day window"
      : `Selected ${days}-day period within GitHub's rolling 14-day window`;

    const put = (key, value, note) => {
      root.querySelector(`[data-dashboard-value="${key}"]`).textContent = number(value);
      root.querySelector(`[data-dashboard-note="${key}"]`).textContent = note;
    };
    put("github-views", github.views14d == null ? null : total(views, "count"), `${githubLabel}. GitHub coverage: ${dateRange(views)}. Checked ${new Date(github.checkedAt).toLocaleString()}.`);
    const cloneNote = history
      ? 'Recorded clones · UTC. ' + (includeWeek ? early.start + ' to ' + early.end + ' included as one weekly total. ' : '') +
        'Daily data ' + dateRange(clones) + '. Archive saved ' + new Date(history.checked).toLocaleString() + '.'
      : 'Clone archive unavailable.';
    put("github-clones", history && (clones.length || includeWeek) ? cloneCount : null, cloneNote);
    put("cf-views", cloudflare.pageViewsAvailable == null ? null : total(website, "pageViews"), `${label}. Cloudflare data through ${cloudflare.dataThrough ? new Date(cloudflare.dataThrough).toLocaleDateString() : "no observations"}.`);
    put("cf-visits", cloudflare.visitsAvailable == null ? null : total(website, "visits"), `${label}. Cloudflare data through ${cloudflare.dataThrough ? new Date(cloudflare.dataThrough).toLocaleDateString() : "no observations"}.`);

    const release = github.latestRelease;
    const downloads = release?.assets?.reduce((sum, asset) => sum + asset.downloads, 0);
    put("downloads", downloads ?? null, release ? `${release.tag} · cumulative asset downloads. Published ${new Date(release.publishedAt).toLocaleDateString()}.` : "Latest release data unavailable.");

    const byDate = new Map();
    for (const item of views) byDate.set(item.timestamp.slice(0, 10), { ...(byDate.get(item.timestamp.slice(0, 10)) || {}), views: item.count });
    for (const item of clones) byDate.set(item.timestamp.slice(0, 10), { ...(byDate.get(item.timestamp.slice(0, 10)) || {}), clones: item.count });
    for (const item of website) byDate.set(item.date, { ...(byDate.get(item.date) || {}), pageViews: item.pageViews, visits: item.visits });
    const trends = [...byDate.entries()].sort(([a], [b]) => b.localeCompare(a)).map(([date, values]) => ({ date, ...values }));
    fillTable("[data-dashboard-trends]", trends, [
      item => item.date,
      item => item.views == null ? "" : number(item.views),
      item => item.clones == null ? "" : number(item.clones),
      item => item.pageViews == null ? "" : number(item.pageViews),
      item => item.visits == null ? "" : number(item.visits),
    ], "No source data for this period.");
    fillTable("[data-dashboard-referrers]", github.referrers, [item => item.name, item => number(item.count)], "No referrer data reported.");
    fillTable("[data-dashboard-paths]", github.popularPaths, [item => item.path, item => number(item.views)], "No popular path data reported.");

    const cloudflareState = cloudflare.status === "empty" ? "no observations" : cloudflare.status;
    status.textContent = `Updated ${new Date(payload.generatedAt).toLocaleString()} · GitHub ${github.status} · Cloudflare ${cloudflareState}`;
    status.dataset.state = github.status === "ok" && ["ok", "empty"].includes(cloudflare.status) ? "ok" : "error";
  }

  const refreshIntervalMs = 7 * 24 * 60 * 60 * 1000;
  let lastRefreshAt = 0;
  let refreshPromise;

  async function refresh() {
    if (refreshPromise) return refreshPromise;
    refreshPromise = (async () => {
      try {
        const response = await fetch(API, { headers: { accept: "application/json" }, cache: "no-store" });
        if (!response.ok) throw new Error("Dashboard service unavailable");
        payload = await response.json();
        render();
        lastRefreshAt = Date.now();
      } catch {
        status.textContent = "Live analytics are unavailable. Reload to try again.";
        status.dataset.state = "error";
      } finally {
        refreshPromise = null;
      }
    })();
    return refreshPromise;
  }

  filter.addEventListener("change", render);
  void refresh();
  window.setInterval(() => {
    if (document.visibilityState === "visible") void refresh();
  }, refreshIntervalMs);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && Date.now() - lastRefreshAt >= refreshIntervalMs) void refresh();
  });
})();
