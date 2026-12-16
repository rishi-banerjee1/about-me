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
  if (!saved) throw new Error("Missing clone history baseline");
  const days = new Map(saved.daily.map(row => [row.timestamp.slice(0, 10), row]));
  for (const { timestamp, count } of rows) {
    const day = timestamp.slice(0, 10);
    if (!Number.isSafeInteger(count) || count < 0 || !Number.isFinite(Date.parse(timestamp))) {
      throw new Error("Invalid GitHub clone observation");
    }
    if (day > saved.early.end) days.set(day, { timestamp, count });
  }
  return { ...saved, daily: [...days.values()].sort((a, b) => a.timestamp.localeCompare(b.timestamp)) };
}

export default {
  async scheduled(event, env) {
    const traffic = await github("/traffic/clones?per=day", env.GITHUB_READ_TOKEN);
    const saved = await env.PCP_CLONE_HISTORY.get("clones", "json");
    if (!traffic.clones?.length || Date.parse(saved.checked) >= event.scheduledTime) return;
    const history = mergeHistory(saved, traffic.clones);
    history.checked = new Date(event.scheduledTime).toISOString();
    await env.PCP_CLONE_HISTORY.put("clones", JSON.stringify(history));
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
      github("/releases?per_page=1", env.GITHUB_READ_TOKEN),
      github("/traffic/popular/referrers", env.GITHUB_READ_TOKEN),
      github("/traffic/popular/paths", env.GITHUB_READ_TOKEN),
      cloudflare(env, start.slice(0, 10), end.slice(0, 10)),
    ]);
    const value = result => result.status === "fulfilled" ? result.value : null;
    const views = value(viewsResult);
    const clones = value(clonesResult);
    const saved = await env.PCP_CLONE_HISTORY.get("clones", "json").catch(() => null);
    const releases = value(releasesResult);
    const cfRows = value(cfResult);
    const latestRelease = releases?.[0] ?? null;
    const apiErrors = [viewsResult, clonesResult, releasesResult, referrersResult, pathsResult, cfResult]
      .filter(result => result.status === "rejected").length;
    const dataThrough = rows => rows?.at(-1)?.dimensions?.date ?? null;
    return new Response(JSON.stringify({
      generatedAt: end,
      sources: {
        github: {
          status: views && clones && releases ? "ok" : (views || clones || releases ? "partial" : "unavailable"),
          checkedAt: end,
          apiErrors,
          views14d: views?.count ?? null,
          uniqueViewers14d: views?.uniques ?? null,
          cloneHistory: saved ? mergeHistory(saved, clones?.clones ?? []) : null,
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
