/**
 * Host half of the session-cost bundle.
 *
 * Registers one client-visible session projection (`sessionCost`) over the
 * committed session log. The pure fold lives in ./fold.js; delivery to the
 * browser, caching and replay are owned by the session-projection seam.
 */
import {
  COST_KEY,
  applyEvent,
  emptyState,
  stateSchema,
  viewOf,
  viewSchema,
} from './fold.js'

export const name = 'session-cost'

/** Without the projection registry the fiber stays pending and contributes nothing. */
export const inject = ['sessionProjections']

/**
 * Register the sessionCost projection unit; the registration is an effect on
 * this plugin's fiber, so unloading removes the key.
 * @param {object} ctx - Cordis context carrying sessionProjections.
 * @returns {Promise<void>} resolves once the unit is registered.
 */
export async function apply(ctx) {
  await ctx.sessionProjections.register({
    key: COST_KEY,
    // v2: tier classification now excludes Chinese statutory holidays.
    stateVersion: 2,
    stateSchema,
    init: () => emptyState(),
    apply: applyEvent,
    wire: {
      viewSchema,
      view: viewOf,
      // The full cost breakdown is per-session UI state; keep it out of Session
      // list summaries. The opened Session still receives the full projection.
      summary: false,
    },
  })
}
