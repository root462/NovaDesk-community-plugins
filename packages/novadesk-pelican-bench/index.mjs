import { connectPluginService } from './lib/plugin-service.mjs';

let service;
export default {
  id: "novadesk-pelican-bench",
  server: async (input, options) => {
    if (!service) {
      const pending = Promise.resolve().then(() => connectPluginService(input, options));
      service = pending;
      try {
        const connection = await pending;
        let releasing, requestedExit;
        const hostExit = process.exit;
        const drain = () => releasing ||= connection.release().catch(error => console.error(`[pelican-bench] shutdown: ${error.message}`));
        const exitAfterDrain = code => {
          requestedExit ||= { code: code ?? process.exitCode };
          drain().then(() => hostExit.call(process, requestedExit.code));
        };
        process.stdin.once('end', drain);
        process.exit = exitAfterDrain;
        if (process.stdin.readableEnded) drain();
        connection.closed.then(() => {
          process.stdin.removeListener('end', drain);
          if (process.exit === exitAfterDrain && !requestedExit) process.exit = hostExit;
          if (service === pending) service = undefined;
        });
      } catch (error) { if (service === pending) service = undefined; throw error; }
    }
    await service;
    return {};
  },
};
