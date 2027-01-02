// workshop-sync — the model list the host hands the character-card workshop
// (character/index.html) with SYNC_SETTINGS.
//
// The workshop is a separate page and only knows what the message carries.
// Since the pool replaced the three slots (2026-12-26) it could no longer
// read quality / balanced / fast off the settings object — every row read
// "未设置" (issue #17) — and the legacy apiUrl / apiKey pair follows the
// provider the settings page is browsing, not the one the chat model belongs
// to. So the host resolves every enabled pool entry into a self-contained row
// (model, provider, endpoint, key) and the page sends each request where its
// chosen model lives.
//
// Pure: no Vue, no fetches. Contract locks: tests/workshop-sync.test.mjs.

import { listPoolModels, poolEntryLabel, resolveChatProviderId } from './model-pool.mjs';

/**
 * One pool entry as the workshop picker lists it.
 *
 * @typedef {Object} WorkshopPoolModel
 * @property {string} id            Model id exactly as the provider spells it.
 * @property {string} label         What the picker shows (alias, else id).
 * @property {string} providerId
 * @property {string} providerName
 * @property {string} apiUrl        The provider's base URL, trailing slashes off.
 * @property {string} apiKey        The key requests to this model go with.
 * @property {boolean} chat         Bound as the chat model.
 */

/**
 * Where a provider's requests go. Null for an id the app does not know.
 *
 * @typedef {(providerId: string) => { apiUrl: string, apiKey: string } | null} WorkshopProviderResolver
 */

/**
 * @typedef {Object} WorkshopPoolResolvers
 * @property {(providerId: string) => string} getProviderDisplayName
 * @property {WorkshopProviderResolver} describeProvider
 */

/**
 * Every enabled pool entry across providers, in pool order, each carrying
 * what a request to it needs. Entries of a provider the app cannot resolve
 * are left out rather than sent with a blank endpoint.
 *
 * @param {import('./model-pool.mjs').ModelPoolSettings} settings
 * @param {WorkshopPoolResolvers} resolvers
 * @returns {WorkshopPoolModel[]}
 */
export function buildWorkshopPool(settings, resolvers) {
    const chatProviderId = resolveChatProviderId(settings);
    return listPoolModels(settings).flatMap(entry => {
        const provider = resolvers.describeProvider(entry.providerId);
        if (!provider) return [];
        return [{
            id: entry.id,
            label: poolEntryLabel(entry),
            providerId: entry.providerId,
            providerName: resolvers.getProviderDisplayName(entry.providerId),
            apiUrl: String(provider.apiUrl || '').replace(/\/+$/, ''),
            apiKey: String(provider.apiKey || ''),
            chat: entry.providerId === chatProviderId && entry.id === settings.model
        }];
    });
}
