import { defineSchema, defineTable } from 'convex/server';
import { v } from 'convex/values';

export default defineSchema({
  vaults: defineTable({ tokenHash: v.string(), label: v.string(), createdAt: v.number() }).index('by_token', ['tokenHash']),
  games: defineTable({ vaultId: v.id('vaults'), key: v.string(), data: v.any(), updatedAt: v.number() }).index('by_vault_key', ['vaultId', 'key']).index('by_vault_updated', ['vaultId', 'updatedAt']),
  hands: defineTable({ vaultId: v.id('vaults'), key: v.string(), gameId: v.string(), number: v.number(), data: v.any(), updatedAt: v.number() }).index('by_vault_key', ['vaultId', 'key']).index('by_vault_updated', ['vaultId', 'updatedAt']).index('by_vault_game', ['vaultId', 'gameId', 'number']),
});
