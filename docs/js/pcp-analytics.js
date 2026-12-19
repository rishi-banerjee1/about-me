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
    const metrics = payload.periods[days];
    const views = github.viewHistory?.daily.filter(inRange) ?? [];
    const clones = github.cloneHistory?.daily.filter(inRange) ?? [];
    const website = cloudflare.history?.daily.filter(inRange) ?? [];
    const trafficNote = metric => metric?.from ? `Recorded from ${metric.from} through ${metric.through} UTC.` : "No archived data for this period.";
    const webNote = days === "all" && cloudflare.history
      ? `Includes the saved total through ${cloudflare.history.base.end} and later daily activity.`
      : "Available daily Cloudflare estimates for this period.";
    const put = (key, value, note) => {
      root.querySelector(`[data-dashboard-value="${key}"]`).textContent = number(value);
      root.querySelector(`[data-dashboard-note="${key}"]`).textContent = note;
    };
    put("github-views", metrics.views?.count, trafficNote(metrics.views));
    put("github-clones", metrics.clones?.count, trafficNote(metrics.clones));
    put("cf-views", metrics.pageViews, webNote);
    put("cf-visits", metrics.visits, webNote);
    root.querySelector('[data-dashboard-value="downloads"]').closest("article").hidden = metrics.downloads == null;
    root.querySelector('[data-dashboard-value="bundles"]').closest("article").hidden = metrics.bundleDownloads == null;
    put("downloads", metrics.downloads, `All published releases · ${days === "all" ? "total downloads" : "change in downloads"} through ${metrics.downloadsThrough}.`);
    put("bundles", metrics.bundleDownloads, "Included in asset downloads. Counts MCP bundles from all sources, including direct links.");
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
