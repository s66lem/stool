// Each bundled mod's tests assume only that mod is loaded (the others' hooks would call nouns the test did not mock),
// so run each hooks/<mod>/register.spec.ts alone: copy that mod + types to a scratch plugin and `claude plugin test` it.
// `plan-progress` is the bars' offline suite (tests/plan-progress), run in a scratch copy because it writes previews.
// Usage: node tests/run-specs.mjs [mod ...]
import { readFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawn } from 'node:child_process'

const PARALLEL = 4
const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const hasSpec = m => existsSync(join(root, 'hooks', m, 'register.spec.ts'))
const mods = process.argv.length > 2 ? process.argv.slice(2) : [...readdirSync(join(root, 'hooks')).filter(hasSpec), 'plan-progress']
const { userConfig } = JSON.parse(readFileSync(join(root, '.claude-plugin/plugin.json'), 'utf8'))

const run = (cmd, args, opts = {}) =>
  new Promise(done => {
    const p = spawn(cmd, args, opts)
    let out = ''
    for (const s of [p.stdout, p.stderr]) s.setEncoding('utf8').on('data', d => (out += d))
    p.on('error', e => done({ ok: false, out: out + e.message }))
    p.on('close', code => done({ ok: code === 0, out })) // null (killed) is a failure too
  })
const scratch = async (name, fn) => {
  const tmp = mkdtempSync(join(tmpdir(), `stool-${name}-`))
  try {
    return await fn(tmp)
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
}

const spec = m =>
  scratch(m, async tmp => {
    mkdirSync(join(tmp, '.claude-plugin'))
    writeFileSync(join(tmp, '.claude-plugin/plugin.json'), JSON.stringify({ name: 'stool', version: '0.0.0', description: `${m} alone`, types: './types/index.d.ts', userConfig }))
    for (const f of ['types', `hooks/${m}`, 'hooks/config.ts', 'hooks/reload-stamp.ts']) cpSync(join(root, f), join(tmp, f), { recursive: true })
    renameSync(join(tmp, 'hooks', m, 'register.spec.ts'), join(tmp, 'hooks', m, 'register.test.ts'))
    writeFileSync(join(tmp, 'hooks/hooks.json'), JSON.stringify({ modules: [`./${m}/register.ts`] }))
    const r = await run(`claude plugin test "${tmp}"`, [], { shell: true })
    // a failing test's error lines come with its name, so a failure reads without keeping the scratch plugin
    const all = r.out.split('\n')
    const tail = all.filter((l, i) => /^\(fail\)|^ \d+ (pass|fail)/.test(l) || (l.startsWith('  ') && l.trim() && all.slice(Math.max(0, i - 3), i).some(p => /^\(fail\)/.test(p)))).join('\n')
    return { ok: r.ok, out: tail || r.out }
  })

const bars = () =>
  scratch('bars', async tmp => {
    cpSync(join(root, 'hooks'), join(tmp, 'hooks'), { recursive: true })
    cpSync(join(root, 'tests/plan-progress'), join(tmp, 'tests/plan-progress'), { recursive: true })
    const cwd = join(tmp, 'tests/plan-progress')
    const node = (...args) => run(process.execPath, args, { cwd })
    const built = await node('compile.cjs')
    if (!built.ok) return built
    const rs = await Promise.all([node('regress.mjs'), node('strip.test.mjs'), node('--test', 'settings.test.mjs'), node('terminal-preview.mjs')])
    return { ok: rs.every(r => r.ok), out: rs.map(r => (r.ok ? r.out.trim().split('\n').filter(l => /passed|^. (pass|fail) |preview ok/.test(l)).join('\n') : r.out)).join('\n') }
  })

const jobs = mods.map(m => [m, m === 'plan-progress' ? bars : () => spec(m)])
if (mods.includes('start-session')) jobs.unshift(['start-session processes', () => run(process.execPath, ['--test', join(root, 'tests/start-session.test.mjs')])])
let failed = 0
await Promise.all(
  Array.from({ length: PARALLEL }, async () => {
    for (let job; (job = jobs.shift()); ) {
      const [name, fn] = job
      const r = await fn().catch(e => ({ ok: false, out: String(e?.stack ?? e) }))
      if (!r.ok) failed++
      console.log(`== ${name}${r.ok ? '' : ' FAILED'}\n${r.out.trimEnd()}`)
    }
  }),
)
process.exit(failed ? 1 : 0)
