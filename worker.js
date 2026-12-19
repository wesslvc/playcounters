import openNextHandler from './.open-next/worker.js';

const CRON_ROUTES = {
  '*/2 * * * *': '/api/apple/poll',
  '*/20 * * * *': '/api/sync',
};

export default {
  fetch(request, env, ctx) {
    return openNextHandler.fetch(request, env, ctx);
  },

  async scheduled(controller, env, ctx) {
    const path = CRON_ROUTES[controller.cron];
    if (!path) {
      console.warn('Unknown cron trigger:', controller.cron);
      return;
    }
    const secret = env.CRON_SECRET || env.PHONES_REFRESH_SECRET || '';
    const req = new Request(`https://playcounters.seorisae.com${path}`, {
      method: 'GET',
      headers: secret ? { Authorization: `Bearer ${secret}` } : {},
    });
    const run = (async () => {
      const res = await openNextHandler.fetch(req, env, ctx);
      const body = await res.text().catch(() => '');
      if (!res.ok) {
        console.error(`Cron ${controller.cron} (${path}) failed [${res.status}]:`, body.slice(0, 500));
      } else {
        console.log(`Cron ${controller.cron} (${path}) ok [${res.status}]:`, body.slice(0, 300));
      }
    })();
    ctx.waitUntil(run);
    await run;
  },
};
