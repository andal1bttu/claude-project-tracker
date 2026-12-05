// Pulls API usage and cost from Anthropic's Usage and Cost Analytics API with an Admin API key.
// Docs: https://platform.claude.com/docs/en/manage-claude/usage-cost-analytics-api
const BASE = 'https://api.anthropic.com/v1/organizations';
const HEADERS = {
  'anthropic-version': '2026-10-21',
  'anthropic-beta': 'analytics-usage-cost-2026-08-24',
  'user-agent': 'claude-project-tracker/1.0',
};

async function get(adminKey, pathAndQuery) {
  const res = await fetch(BASE + pathAndQuery, { headers: { ...HEADERS, 'x-api-key': adminKey } });
  if (!res.ok) {
    let msg = `${res.status} ${res.statusText}`;
    try { const j = await res.json(); if (j.error && j.error.message) msg += ': ' + j.error.message; } catch {}
    const err = new Error(msg);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

async function listKeyNames(adminKey) {
  const names = {};
  let after = '';
  for (let i = 0; i < 50; i++) {
    const page = await get(adminKey, `/api_keys?limit=1000${after ? '&after_id=' + encodeURIComponent(after) : ''}`);
    for (const k of page.data || []) names[k.id] = k.name || k.id;
    if (!page.has_more || !page.last_id) break;
    after = page.last_id;
  }
  return names;
}

async function pages(adminKey, endpoint, params) {
  const rows = [];
  let refreshed = null;
  let page = '';
  for (let i = 0; i < 100; i++) {
    const q = params + (page ? '&page=' + encodeURIComponent(page) : '');
    const r = await get(adminKey, `/analytics/${endpoint}?${q}`);
    rows.push(...(r.data || []));
    refreshed = r.data_refreshed_at || refreshed;
    if (!r.has_more || !r.next_page) break;
    page = r.next_page;
  }
  return { rows, refreshed };
}

function rangeParams(days) {
  const end = new Date();
  end.setUTCMinutes(0, 0, 0);
  const start = new Date(end.getTime() - days * 86400000);
  start.setUTCHours(0, 0, 0, 0);
  return `starting_at=${start.toISOString()}&ending_at=${end.toISOString()}` +
    '&time_bucket_width=1d&group_by[]=api_key_id&group_by[]=model&limit=1000';
}

async function fetchApiUsage(adminKey, days = 30) {
  const params = rangeParams(Math.min(days, 30));
  const [keyNames, usage, cost] = await Promise.all([
    listKeyNames(adminKey),
    pages(adminKey, 'usage', params),
    pages(adminKey, 'cost', params),
  ]);
  const day = r => r.starting_at.slice(0, 10);
  return {
    fetchedAt: new Date().toISOString(),
    dataRefreshedAt: usage.refreshed || cost.refreshed,
    keyNames,
    usage: usage.rows.map(r => ({
      date: day(r),
      keyId: r.group.api_key_id,
      model: r.group.model,
      input: r.usage.uncached_input_tokens || 0,
      output: r.usage.output_tokens || 0,
      cacheRead: r.usage.cache_read_input_tokens || 0,
      cacheWrite: (r.usage.cache_creation?.ephemeral_5m_input_tokens || 0) + (r.usage.cache_creation?.ephemeral_1h_input_tokens || 0),
      total: r.usage.total_tokens || 0,
      requests: r.usage.requests || 0,
    })),
    // amount is a decimal string in cents
    cost: cost.rows.map(r => ({
      date: day(r),
      keyId: r.group.api_key_id,
      model: r.group.model,
      usd: Number(r.cost.amount) / 100,
    })),
  };
}

// Quick check that a pasted key is an Admin key that works.
async function testAdminKey(adminKey) {
  await get(adminKey, '/api_keys?limit=1');
  return true;
}

module.exports = { fetchApiUsage, testAdminKey };
