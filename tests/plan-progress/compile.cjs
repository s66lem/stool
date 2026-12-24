// transpiles the real sources the bars are made of into ES modules beside this file, on a stub engine library
const fs = require('fs')
const path = require('path')
const { execSync } = require('child_process')

const load = () => {
  if (process.env.TYPESCRIPT) return require(process.env.TYPESCRIPT)
  try {
    return require('typescript')
  } catch {
    return require(path.join(execSync('npm root -g').toString().trim(), 'typescript'))
  }
}
const ts = load()
const hooks = path.join(__dirname, '../../hooks')
// source -> module, and the import path each is known by
const SOURCES = {
  'plan-progress/register.tsx': 'register',
  'plan-progress/strip.ts': 'strip',
  'plan-progress/strip-icons.ts': 'strip-icons',
  'burn-pace/burn.tsx': 'burn',
  'usage-pace/register.ts': 'usage-pace',
  'config.ts': 'config',
}
const NAMES = { 'claude-code': 'stub', '../config': 'config', './strip': 'strip', './strip-icons': 'strip-icons', '../burn-pace/burn': 'burn', '../usage-pace/register': 'usage-pace' }
for (const [src, out] of Object.entries(SOURCES)) {
  const js = ts
    .transpileModule(fs.readFileSync(path.join(hooks, src), 'utf8'), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, jsxFactory: 'h' } })
    .outputText.replace(/from ['"]([^'"]+)['"]/g, (all, name) => {
      if (!NAMES[name]) throw new Error(`${src} imports ${name}: add it to compile.cjs`)
      return `from './${NAMES[name]}.mjs'`
    })
  fs.writeFileSync(path.join(__dirname, `${out}.mjs`), js)
}
console.log('compiled', Object.values(SOURCES).join(', '))
