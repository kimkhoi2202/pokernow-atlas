import { httpRouter } from 'convex/server';
import { httpAction } from './_generated/server';
import { internal } from './_generated/api';

const router = httpRouter();
const headers = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS', 'Access-Control-Allow-Headers': 'Authorization,Content-Type', 'Cache-Control': 'no-store' };
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers });
router.route({ path: '/v1/health', method: 'GET', handler: httpAction(async () => json({ service: 'PokerNow Atlas', version: '1.1.0', deployment: 'frugal-mongoose-110' })) });
for (const path of ['/v1/sync', '/v1/archive']) {
  router.route({ path, method: 'OPTIONS', handler: httpAction(async () => new Response(null, { status: 204, headers })) });
  router.route({ path, method: 'POST', handler: httpAction(async (ctx, request) => {
    const token = request.headers.get('Authorization')?.match(/^Bearer (atlas_[A-Za-z0-9_-]{40,100})$/)?.[1];
    if (!token) return json({ error: 'Recording key required' }, 401);
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
    const tokenHash = Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, '0')).join('');
    const vaultId = await ctx.runQuery(internal.archive.authenticate, { tokenHash });
    if (!vaultId) return json({ error: 'Recording key not recognized' }, 401);
    try {
      const text = await request.text();
      if (text.length > 1500000) return json({ error: 'Upload too large; local archive retained' }, 413);
      const body = JSON.parse(text);
      if (path === '/v1/sync') {
        if (!Array.isArray(body.hands) || body.hands.length > 10 || !Array.isArray(body.games) || body.games.length > 20) return json({ error: 'Invalid batch' }, 400);
        return json(await ctx.runMutation(internal.archive.upsert, { vaultId, hands: body.hands, games: body.games }));
      }
      const result = await ctx.runQuery(internal.archive.page, { vaultId, paginationOpts: { cursor: typeof body.cursor === 'string' ? body.cursor : null, numItems: 10 } });
      const games = body.cursor ? [] : await ctx.runQuery(internal.archive.games, { vaultId });
      return json({ hands: result.page, games, done: result.isDone, cursor: result.continueCursor });
    } catch {
      return json({ error: 'Archive request failed; local copy retained' }, 400);
    }
  }) });
}
export default router;
