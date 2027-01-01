'use strict';

/**
 * Drop the developer's own Discord credentials from this test process.
 *
 * `functions/discordConfig.js` reads the environment before settings, so a real
 * `DISCORD_BOT_TOKEN` would replace a test's token and be printed when an
 * assertion fails. Require this before anything that builds a LiveRelay
 * (`node --test` runs each file in its own process).
 */

for (const name of Object.keys(process.env)) {
  if (name.startsWith('DISCORD_')) delete process.env[name];
}
