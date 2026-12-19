const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const output = path.join(root, 'dist');
const supabaseUrl = process.env.SUPABASE_URL?.trim();
const supabaseAnonKey =
  process.env.SUPABASE_PUBLISHABLE_KEY?.trim() || process.env.SUPABASE_ANON_KEY?.trim();

if (!supabaseUrl || !supabaseAnonKey) {
  throw new Error(
    'Set SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY (or SUPABASE_ANON_KEY) in Netlify environment variables.'
  );
}

let parsedSupabaseUrl;
try {
  parsedSupabaseUrl = new URL(supabaseUrl);
} catch {
  throw new Error('SUPABASE_URL must be a valid HTTPS Supabase project URL.');
}
if (parsedSupabaseUrl.protocol !== 'https:' || parsedSupabaseUrl.pathname !== '/') {
  throw new Error('SUPABASE_URL must be the HTTPS origin of the Supabase project.');
}

fs.rmSync(output, { recursive: true, force: true });
fs.mkdirSync(output, { recursive: true });

[
  'index.html',
  'event.html',
  'admin.html',
  'styles.css',
  'event-page.css',
  'script.js',
  'event-list.js',
  'event-page.js',
  'admin.js',
].forEach((file) => fs.copyFileSync(path.join(root, file), path.join(output, file)));

fs.cpSync(path.join(root, 'assets'), path.join(output, 'assets'), { recursive: true });
fs.writeFileSync(
  path.join(output, 'event-config.js'),
  `window.EVENT_SUPABASE_CONFIG = ${JSON.stringify({
    url: parsedSupabaseUrl.origin,
    anonKey: supabaseAnonKey,
  })};\n`
);
