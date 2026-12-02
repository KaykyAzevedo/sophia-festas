// Roda migrações + testes num Postgres embutido (PGlite, em WASM). Sem Docker, sem instalar Postgres.
//   cd supabase/tests && npm i @electric-sql/pglite && node run-local.mjs
// Aplica cada migração DUAS vezes (prova de idempotência) e depois os arquivos NN_*.sql de tests/.
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const aqui = dirname(fileURLToPath(import.meta.url));
const migr = join(aqui, '..', 'migrations');
const notas = [];
const db = new PGlite({ debug: 0 });
db.onNotice?.((n) => notas.push(n)); // quando suportado
const ler = (p) => readFileSync(p, 'utf8');

async function rodar(nome, sql, vezes = 1) {
  for (let i = 1; i <= vezes; i++) {
    try { await db.exec(sql); }
    catch (e) { console.error(`✗ ${nome} (execução ${i}): ${e.message}`); process.exit(1); }
  }
  console.log(`✓ ${nome}${vezes > 1 ? ` (x${vezes}, idempotente)` : ''}`);
}

await rodar('00_stub_supabase.sql', ler(join(aqui, '00_stub_supabase.sql')));
for (const f of readdirSync(migr).filter((f) => /^\d{4}_.*\.sql$/.test(f)).sort())
  await rodar(f, ler(join(migr, f)), 2);
await rodar('01_helpers.sql', ler(join(aqui, '01_helpers.sql')));

for (const f of readdirSync(aqui).filter((f) => /^[2-9]\d_.*\.sql$/.test(f)).sort()) {
  notas.length = 0;
  await rodar(f, ler(join(aqui, f)));
  const oks = notas.filter((n) => String(n.message ?? n).startsWith('ok - ')).length;
  if (oks) console.log(`   ${oks} verificações ok`);
}
console.log('\nTudo certo.');
