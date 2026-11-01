import { internalMutation, internalQuery } from './_generated/server';
import { paginationOptsValidator } from 'convex/server';
import { v } from 'convex/values';

export const provision = internalMutation({
  args: { tokenHash: v.string(), label: v.string() },
  handler: async (ctx, { tokenHash, label }) => {
    if (!/^[a-f0-9]{64}$/.test(tokenHash)) throw new Error('Invalid recording-key hash');
    const existing = await ctx.db.query('vaults').withIndex('by_token', q => q.eq('tokenHash', tokenHash)).unique();
    if (existing) return { ready: true, created: false };
    await ctx.db.insert('vaults', { tokenHash, label: label.slice(0, 100), createdAt: Date.now() });
    return { ready: true, created: true };
  },
});
export const authenticate = internalQuery({
  args: { tokenHash: v.string() },
  handler: async (ctx, { tokenHash }) => (await ctx.db.query('vaults').withIndex('by_token', q => q.eq('tokenHash', tokenHash)).unique())?._id ?? null,
});
export const upsert = internalMutation({
  args: { vaultId: v.id('vaults'), hands: v.array(v.any()), games: v.array(v.any()) },
  handler: async (ctx, { vaultId, hands, games }) => {
    if (!await ctx.db.get(vaultId)) throw new Error('Unknown archive');
    const acknowledged: string[] = [];
    for (const record of hands) {
      if (typeof record.key !== 'string' || record.key.length > 300 || typeof record.gameId !== 'string' || !Number.isInteger(record.number) || record.number < 1 || !Array.isArray(record.rawEntries) || !Array.isArray(record.snapshots)) throw new Error('Invalid hand record');
      if (JSON.stringify(record).length > 800000) throw new Error('Hand exceeds the cloud document limit; local copy retained');
      const existing = await ctx.db.query('hands').withIndex('by_vault_key', q => q.eq('vaultId', vaultId).eq('key', record.key)).unique();
      const prior = existing?.data;
      // Recording may arrive after a review edit from another device. Preserve the newer note.
      const review = (prior?.review?.updatedAt || 0) > (record.review?.updatedAt || 0) ? prior.review : record.review;
      const rawEntries = [...new Map([...(prior?.rawEntries || []), ...record.rawEntries].map(e => [String(e.createdAt), e])).values()].sort((a: any,b: any)=>Number(a.createdAt)-Number(b.createdAt));
      const snapshots = [...new Map([...(prior?.snapshots || []), ...record.snapshots].map(s => [s.id, s])).values()].sort((a: any,b: any)=>a.at-b.at);
      const base = prior?.status === 'complete' && record.status !== 'complete' ? prior : record;
      const data = { ...base, review, rawEntries, snapshots, heroCards: (prior?.heroCards?.length || 0) >= (record.heroCards?.length || 0) ? prior?.heroCards || [] : record.heroCards, status: prior?.status === 'complete' ? 'complete' : record.status };
      if (new TextEncoder().encode(JSON.stringify(data)).length > 900000) throw new Error('Hand exceeds cloud document size; local archive retained');
      const row = { vaultId, key: record.key, gameId: record.gameId, number: record.number, data, updatedAt: Date.now() };
      if (existing) await ctx.db.replace(existing._id, row); else await ctx.db.insert('hands', row);
      acknowledged.push(record.key);
    }
    for (const game of games) {
      if (typeof game.key !== 'string' || game.key.length > 200 || typeof game.gameId !== 'string') throw new Error('Invalid table record');
      const existing = await ctx.db.query('games').withIndex('by_vault_key', q => q.eq('vaultId', vaultId).eq('key', game.key)).unique();
      const data = !existing || (game.updatedAt || 0) >= (existing.data.updatedAt || 0) ? game : existing.data;
      const row = { vaultId, key: game.key, data, updatedAt: Date.now() };
      if (existing) await ctx.db.replace(existing._id, row); else await ctx.db.insert('games', row);
    }
    return { acknowledged, games: games.map(g => g.key), savedAt: Date.now() };
  },
});
export const page = internalQuery({
  args: { vaultId: v.id('vaults'), paginationOpts: paginationOptsValidator },
  handler: async (ctx, { vaultId, paginationOpts }) => {
    const result = await ctx.db.query('hands').withIndex('by_vault_updated', q => q.eq('vaultId', vaultId)).order('asc').paginate(paginationOpts);
    return { ...result, page: result.page.map(r => r.data) };
  },
});
export const games = internalQuery({ args: { vaultId: v.id('vaults') }, handler: async (ctx, { vaultId }) => (await ctx.db.query('games').withIndex('by_vault_updated', q => q.eq('vaultId', vaultId)).order('desc').take(1000)).map(g => g.data) });
export const health = internalQuery({ args: {}, handler: async ctx => ({ deployment: 'frugal-mongoose-110', service: 'PokerNow Atlas', version: '1.1.0', vaults: (await ctx.db.query('vaults').take(100)).length, hands: (await ctx.db.query('hands').take(10000)).length }) });
