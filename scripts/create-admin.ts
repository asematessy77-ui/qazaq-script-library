import { createInterface } from 'node:readline/promises';
import { hashPassword } from '../src/auth.ts';
import { audit, one, pool, tx } from '../src/db.ts';

/** npm run admin -- почта [Имя Фамилия]. Пароль: из ADMIN_PASSWORD или с клавиатуры. */
const [rawEmail, first = 'Администратор', last = 'Платформы'] = process.argv.slice(2);
const email = rawEmail?.toLowerCase();
if (!email?.includes('@')) { console.error('Использование: npm run admin -- почта [Имя Фамилия]'); process.exit(1); }

const existing = await one('select id from users where email = $1', [email]);
if (existing) {
  await tx(async (db) => {
    await db.query(`update users set role = 'admin', blocked_at = null where id = $1`, [existing.id]);
    await audit(db, existing.id, 'user.role', email, 'admin (командная строка)');
  });
  console.log(`${email}: роль администратора выдана, пароль прежний`);
} else {
  let password = process.env.ADMIN_PASSWORD;
  if (!password) {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    password = await rl.question('Пароль (от 10 символов): ');
    rl.close();
  }
  if (password.length < 10) { console.error('Пароль короче 10 символов'); process.exit(1); }
  await pool.query(`insert into users (email, password_hash, first_name, last_name, occupation, account_type, role, email_verified_at) values ($1,$2,$3,$4,'other','reader','admin',now())`,
    [email, await hashPassword(password), first, last]);
  console.log(`${email}: администратор создан`);
}
await pool.end();
