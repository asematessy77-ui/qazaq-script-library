import { buildApp } from './app.ts';
import { purgeExpired } from './auth.ts';
import { assertProductionConfig, config } from './config.ts';
import { pool } from './db.ts';

assertProductionConfig();
const app = await buildApp();
await purgeExpired();
setInterval(() => purgeExpired().catch((e) => console.error(e)), 3_600_000).unref();

await app.listen({ port: config.port, host: config.host });
console.log(`QAZAQ SCRIPT LIBRARY: ${config.baseUrl}${config.smtpUrl ? '' : ` (SMTP не настроен, письма сохраняются в ${config.mailDir})`}`);

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, async () => { await app.close(); await pool.end(); process.exit(0); });
}
