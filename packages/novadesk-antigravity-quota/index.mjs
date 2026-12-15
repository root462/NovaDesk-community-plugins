import { startServer } from './server.mjs';

let starting;

export default {
  id: 'novadesk-antigravity-quota',
  async server(_input, options) {
    const value = Number(options?.port);
    const port = Number.isInteger(value) && value > 0 && value < 65536 ? value : 46187;
    starting ??= startServer({ port }).catch((error) => {
      starting = undefined;
      throw error;
    });
    await starting;
    return { ok: true, port };
  },
};
