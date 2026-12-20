import { ensureSchema } from '../netlify/functions/_shared/db.mjs';

await ensureSchema();
console.log('Netlify DB schema initialized successfully (tables, indexes, default event & packages).');
