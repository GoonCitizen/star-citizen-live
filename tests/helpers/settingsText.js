'use strict';

const { textOf } = require('./reactTree');

/**
 * Text of every Settings menu section (the overlay shows one at a time).
 * @param {object} page Settings instance with state.loading false
 * @returns {string}
 */
function settingsText (page) {
  const SettingsClass = page.constructor;
  const prev = page.state.section;
  const parts = SettingsClass.SECTION_IDS.map((id) => {
    page.state.section = id;
    return textOf(page.render());
  });
  page.state.section = prev;
  return parts.join('\n');
}

module.exports = { settingsText };
