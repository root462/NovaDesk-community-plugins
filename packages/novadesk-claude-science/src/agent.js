import { SCIENCE_ICON } from './icon.js';

// NovaDesk owns writing and restoring this file; this module performs no I/O.
export const agent = {
  id: 'claude-science',
  name: 'Claude Science',
  config: '~/.config/novadesk/claude-science.json',
  format: 'json',
  model: 'model',
  dir: '/Applications/Claude Science.app',
  icon: SCIENCE_ICON,
  notice: '首次使用需在终端运行 / First-time setup: npx novadesk-claude-science@latest install — installing the NovaDesk plugin alone is not enough. After setup, reopen Claude Science.',
};

export function connect({ gateway, model }) {
  return {
    gateway: gateway.url,
    key: gateway.key,
    displayName: model.name || model.id,
  };
}
