// NovaDesk 工具钩子：agent / CLI 通过 novadesk 的 Plugin tools MCP 调用（名字为 <插件短名>_hud_*）。
// 所有工具都只是本机只读状态或显式动作；停止走 HUD 自己的退出路径，不强杀。

/**
 * @param {ReturnType<import('./hud.mjs').createHud>} hud
 */
export function createHudTools(hud) {
  return {
    hud_status: {
      description:
        'Show the novadesk-hud floating window status: running, pid, version, heartbeat age, window bounds/opacity/always-on-top/click-through, exe path.',
      args: { type: 'object', properties: {} },
      async execute() {
        return hud.status();
      },
    },
    hud_start: {
      description: 'Start the novadesk-hud floating window if it is not already running. Launches it detached through explorer.exe.',
      args: { type: 'object', properties: {} },
      async execute() {
        return hud.start();
      },
    },
    hud_stop: {
      description:
        'Ask the running novadesk-hud window to quit gracefully through its own tray-quit path. Never force-kills; fails with a message if it does not exit in time.',
      args: { type: 'object', properties: {} },
      async execute() {
        return hud.stop();
      },
    },
    hud_restart: {
      description: 'Gracefully stop novadesk-hud and start it again. Restarts are explicit; the launcher watchdog will not kill a running HUD.',
      args: { type: 'object', properties: {} },
      async execute() {
        return hud.restart();
      },
    },
    hud_config: {
      description:
        'Read or change novadesk-hud settings. Without arguments it returns the current settings. With a patch it writes settings.json and asks a running HUD to apply at once; the value stays after restart.',
      args: {
        type: 'object',
        properties: {
          opacity: { type: 'number', description: '0.4 to 1' },
          alwaysOnTop: { type: 'boolean' },
          clickThrough: { type: 'boolean' },
          width: { type: 'number', description: 'window width in px, at least 320' },
          height: { type: 'number', description: 'window height in px, at least 120' },
          rateView: {
            type: 'string',
            enum: ['5m', '10m', 'today', '5req', '10req'],
            description:
              'secondary rate view: 5m/10m sliding window, today average, last 5/10 requests',
          },
          resetPosition: { type: 'boolean', description: 'center the window on the primary display' },
        },
      },
      async execute(args = {}) {
        const { resetPosition, ...patch } = args;
        if (patch.rateView !== undefined && !['5m', '10m', 'today', '5req', '10req'].includes(patch.rateView)) {
          return {
            ok: false,
            error: `未知速率口径: ${patch.rateView}（可用值 5m / 10m / today / 5req / 10req）`,
          };
        }
        const hasPatch = Object.keys(patch).length > 0;
        const configured = hasPatch ? await hud.configure(patch) : { ok: true, settings: hud.readSettings() };
        if (resetPosition === true) {
          const reset = await hud.resetPosition();
          return { ...configured, reset };
        }
        return { ...configured, settings: hud.readSettings(), status: hud.status() };
      },
    },
  };
}
