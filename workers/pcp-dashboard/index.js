const REPO = "rishi-banerjee1/prompt-control-plane";
const ALLOWED_ORIGINS = new Set([
  "https://rishi-banerjee1.github.io",
  "http://127.0.0.1:1113",
  "http://localhost:1113",
]);

function headers(origin) {
  return {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "access-control-allow-origin": ALLOWED_ORIGINS.has(origin) ? origin : "https://rishi-banerjee1.github.io",
    "access-control-allow-methods": "GET, OPTIONS",
    "vary": "Origin",
  };
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: headers(null) });
}

async function github(path, token) {
  const response = await fetch(`https://api.github.com/repos/${REPO}${path}`, {
    headers: {
      accept: "application/vnd.github+json",
      authorization: `Bearer ${token}`,
      "x-github-api-version": "2022-11-28",
      "user-agent": "pcp-visibility-dashboard",
    },
  });
  if (!response.ok) throw new Error(`GitHub returned ${response.status}`);
  return response.json();
}

async function cloudflare(env, from, to) {
  const query = `query PCPDashboard {
    viewer { accounts(filter: { accountTag: "${env.CF_ACCOUNT_ID}" }) {
      rumPageloadEventsAdaptiveGroups(
        limit: 200,
        filter: { date_geq: "${from}", date_leq: "${to}", requestHost: "getpcp.site" },
        orderBy: [date_ASC]
      ) { count sum { visits } dimensions { date } }
    } }
  }`;
  const response = await fetch("https://api.cloudflare.com/client/v4/graphql", {
    method: "POST",
    headers: {
      authorization: `Bearer ${env.CF_ANALYTICS_TOKEN}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ query }),
  });
  if (!response.ok) throw new Error(`Cloudflare returned ${response.status}`);
  const body = await response.json();
  if (body.errors?.length) throw new Error("Cloudflare analytics query failed");
  return body.data.viewer.accounts[0]?.rumPageloadEventsAdaptiveGroups ?? [];
}

// The initial snapshot includes one aggregate week without daily detail.
function mergeHistory(saved, rows) {
  if (!saved) throw new Error("Missing traffic history baseline");
  const days = new Map(saved.daily.map(row => [row.timestamp.slice(0, 10), row]));
  for (const { timestamp, count } of rows) {
    const day = timestamp.slice(0, 10);
    if (!Number.isSafeInteger(count) || count < 0 || !Number.isFinite(Date.parse(timestamp))) {
      throw new Error("Invalid GitHub traffic observation");
    }
    if (day > saved.early.end) days.set(day, { timestamp, count });
  }
  return { ...saved, daily: [...days.values()].sort((a, b) => a.timestamp.localeCompare(b.timestamp)) };
}

async function publishedReleases(token) {
  const releases = [];
  for (let page = 1; ; page++) {
    const batch = await github(`/releases?per_page=100&page=${page}`, token);
    releases.push(...batch.filter(item => !item.draft));
    if (batch.length < 100) return releases;
  }
}

function downloads(saved, releases, date) {
  const assets = { ...saved.assets };
  const bundles = { ...saved.bundles };
  for (const release of releases ?? []) {
    for (const asset of release.assets) {
      assets[asset.id] = asset.download_count;
      if (asset.name.endsWith(".mcpb")) bundles[asset.id] = asset.download_count;
    }
  }
  const total = Object.values(assets).reduce((a, b) => a + b, 0);
  const bundleTotal = Object.values(bundles).reduce((a, b) => a + b, 0);
  return { assets, bundles, totals: { ...saved.totals, [date]: total },
    bundleTotals: { ...saved.bundleTotals, [date]: bundleTotal } };
}

function webHistory(saved, rows) {
  const daily = new Map(saved.daily.map(row => [row.date, row]));
  for (const row of rows ?? []) {
    const date = row.dimensions.date;
    daily.set(date, { date, pageViews: row.count, visits: row.sum?.visits ?? 0 });
  }
  return { base: saved.base, daily: [...daily.values()].sort((a,b) => a.date.localeCompare(b.date)) };
}

function summaries(views, clones, web, archive, end) {
  const totals = archive?.totals;
  const dates = Object.keys(totals ?? {}).sort();
  return Object.fromEntries(["all", "7", "14", "30", "90"].map(period => {
    const start = period === "all" ? "" : new Date(Date.parse(end) - Number(period) * 86400000).toISOString().slice(0, 10);
    function traffic(history) {
      if (!history) return null;
      const week = history.early;
      const include = start <= week.start;
      const rows = history.daily.filter(row => row.timestamp.slice(0, 10) >= start);
      return {
        count: rows.length || include ? rows.reduce((n, row) => n + row.count, include ? week.count : 0) : null,
        from: include ? week.start : rows[0]?.timestamp.slice(0, 10),
        through: history.daily.at(-1)?.timestamp.slice(0, 10),
      };
    }
    function website(key) {
      if (!web) return null;
      const rows = web.daily.filter(row => start ? row.date >= start : row.date > web.base.end);
      if (start && !rows.length) return null;
      return rows.reduce((n, row) => n + row[key], start ? 0 : web.base[key]);
    }
    const before = dates.filter(day => day < start).at(-1);
    const latest = dates.at(-1);
    return [period, {
      views: traffic(views), clones: traffic(clones),
      pageViews: website("pageViews"), visits: website("visits"),
      downloads: !latest || (start && !before) ? null : totals[latest] - (before ? totals[before] : 0),
      bundleDownloads: archive?.bundleTotals?.[latest] == null || (start && archive.bundleTotals[before] == null)
        ? null : archive.bundleTotals[latest] - (before ? archive.bundleTotals[before] : 0),
      downloadsThrough: latest,
    }];
  }));
}

export default {
  async scheduled(event, env) {
    const kv = env.PCP_CLONE_HISTORY;
    const checked = new Date(event.scheduledTime).toISOString();
    const date = checked.slice(0, 10);
    const token = env.GITHUB_READ_TOKEN;
    const jobs = ["views", "clones"].map(async key => {
      const data = await github(`/traffic/${key}?per=day`, token);
      const saved = await kv.get(key, "json");
      if (Date.parse(saved.checked) >= event.scheduledTime) return;
      const history = mergeHistory(saved, data[key]);
      await kv.put(key, JSON.stringify({ ...history, checked }));
      return data;
    });
    const results = await Promise.allSettled([...jobs,
      github("/traffic/popular/referrers", token),
      github("/traffic/popular/paths", token),
      (async () => {
        const releases = await publishedReleases(token);
        const saved = await kv.get("assets", "json");
        await kv.put("assets", JSON.stringify(downloads(saved, releases, date)));
      })(),
      (async () => {
        const rows = await cloudflare(env, new Date(event.scheduledTime - 90 * 86400000).toISOString().slice(0, 10), date);
        const saved = await kv.get("web", "json");
        await kv.put("web", JSON.stringify(webHistory(saved, rows)));
      })(),
    ]);
    // These overlapping reports cannot be summed across days.
    const report = await kv.get("report/" + date, "json") ?? {};
    ["views", "clones", "referrers", "paths"].forEach((key, i) => {
      if (results[i].value) report[key] = results[i].value;
    });
    await kv.put("report/" + date, JSON.stringify(report));
    if (results.some(result => result.status === "rejected")) throw new Error("Incomplete analytics collection");
  },

  async fetch(request, env) {
    const origin = request.headers.get("origin");
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: headers(origin) });
    if (request.method !== "GET" || new URL(request.url).pathname !== "/api/dashboard") {
      return json({ error: "Not found" }, 404);
    }
    if (origin && !ALLOWED_ORIGINS.has(origin)) return json({ error: "Origin not allowed" }, 403);

    const now = new Date();
    const end = now.toISOString();
    const start = new Date(now.getTime() - 90 * 86400000).toISOString();
    const [viewsResult, clonesResult, releasesResult, referrersResult, pathsResult, cfResult] = await Promise.allSettled([
      github("/traffic/views?per=day", env.GITHUB_READ_TOKEN),
      github("/traffic/clones?per=day", env.GITHUB_READ_TOKEN),
      publishedReleases(env.GITHUB_READ_TOKEN),
      github("/traffic/popular/referrers", env.GITHUB_READ_TOKEN),
      github("/traffic/popular/paths", env.GITHUB_READ_TOKEN),
      cloudflare(env, start.slice(0, 10), end.slice(0, 10)),
    ]);
    const value = result => result.status === "fulfilled" ? result.value : null;
    const views = value(viewsResult);
    const clones = value(clonesResult);
    const [saved, viewsSaved, assets, web] = await Promise.all(
      ["clones", "views", "assets", "web"].map(key => env.PCP_CLONE_HISTORY.get(key, "json").catch(() => null))
    );
    const releases = value(releasesResult);
    const cfRows = value(cfResult);
    const latestRelease = releases?.[0] ?? null;
    const apiErrors = [viewsResult, clonesResult, releasesResult, referrersResult, pathsResult, cfResult]
      .filter(result => result.status === "rejected").length;
    const dataThrough = rows => rows?.at(-1)?.dimensions?.date ?? null;
    const viewHistory = viewsSaved ? mergeHistory(viewsSaved, views?.views ?? []) : null;
    const cloneHistory = saved ? mergeHistory(saved, clones?.clones ?? []) : null;
    const website = web ? webHistory(web, cfRows) : null;
    const archive = assets && releases ? downloads(assets, releases, end.slice(0, 10)) : assets;
    return new Response(JSON.stringify({
      generatedAt: end,
      periods: summaries(viewHistory, cloneHistory, website, archive, end),
      sources: {
        github: {
          status: views && clones && releases ? "ok" : (views || clones || releases ? "partial" : "unavailable"),
          checkedAt: end,
          apiErrors,
          views14d: views?.count ?? null,
          uniqueViewers14d: views?.uniques ?? null,
          viewHistory,
          cloneHistory,
          clones14d: clones?.count ?? null,
          uniqueCloners14d: clones?.uniques ?? null,
          viewsDaily: views?.views ?? [],
          clonesDaily: clones?.clones ?? [],
          latestRelease: latestRelease ? {
            tag: latestRelease.tag_name,
            publishedAt: latestRelease.published_at,
            assets: (latestRelease.assets ?? []).map(asset => ({ name: asset.name, downloads: asset.download_count })),
          } : null,
          referrers: value(referrersResult)?.slice(0, 5).map(row => ({ name: row.referrer, count: row.count })) ?? null,
          popularPaths: value(pathsResult)?.slice(0, 5).map(row => ({ path: row.path, views: row.count })) ?? null,
        },
        cloudflare: {
          history: website,
          status: cfRows === null ? "unavailable" : (cfRows.length ? "ok" : "empty"),
          checkedAt: end,
          dataThrough: dataThrough(cfRows),
          pageViewsAvailable: cfRows?.length ? cfRows.reduce((sum, row) => sum + (row.count ?? 0), 0) : null,
          visitsAvailable: cfRows?.length ? cfRows.reduce((sum, row) => sum + (row.sum?.visits ?? 0), 0) : null,
          daily: cfRows?.map(row => ({ date: row.dimensions.date, pageViews: row.count, visits: row.sum?.visits ?? 0 })) ?? null,
        },
        adoption: { confirmedInstallations: null, activeUsers: null, note: "Downloads and visits do not confirm installation or active use." },
      },
    }), { headers: headers(origin) });
  },
};
