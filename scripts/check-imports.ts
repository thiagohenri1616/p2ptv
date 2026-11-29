/**
 * Checagem estática: todo import nomeado de '@/lib/*' existe no módulo alvo?
 * Uso: bun scripts/check-imports.ts
 */
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dir, '..')
const SRC = path.join(ROOT, 'src')

function walk(dir: string): string[] {
  const out: string[] = []
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) out.push(...walk(p))
    else if (/\.tsx?$/.test(e.name)) out.push(p)
  }
  return out
}

function exportsOf(file: string): Set<string> {
  const text = fs.readFileSync(file, 'utf8')
  const names = new Set<string>()
  const re = /export\s+(?:async\s+)?(?:function|const|let|var|class|interface|type|enum)\s+([A-Za-z0-9_]+)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(text))) names.add(m[1])
  // export { a, b } from / export { a, b }
  const re2 = /export\s*\{([^}]+)\}/g
  while ((m = re2.exec(text))) {
    for (const part of m[1].split(',')) {
      const n = part.trim().split(/\s+as\s+/).pop()?.trim()
      if (n && /^[A-Za-z0-9_]+$/.test(n)) names.add(n)
    }
  }
  return names
}

const files = walk(SRC)
const exportCache = new Map<string, Set<string>>()
let bad = 0

for (const file of files) {
  const text = fs.readFileSync(file, 'utf8')
  const re = /import\s*(?:type\s*)?\{([^}]+)\}\s*from\s*'(@\/lib\/[\w.-]+)'/g
  let m: RegExpExecArray | null
  while ((m = re.exec(text))) {
    const targetRel = m[2].replace('@/', 'src/')
    const target = path.join(ROOT, targetRel)
    let names: Set<string> | undefined
    for (const cand of [target, `${target}.ts`, `${target}.tsx`, path.join(target, 'index.ts')]) {
      if (fs.existsSync(cand) && fs.statSync(cand).isFile()) {
        names = exportCache.get(cand) ?? exportsOf(cand)
        exportCache.set(cand, names)
        break
      }
    }
    if (!names) {
      console.log(`[ALVO AUSENTE] ${path.relative(ROOT, file)}: '${m[2]}'`)
      bad++
      continue
    }
    for (const raw of m[1].split(',')) {
      const n = raw.trim().replace(/^type\s+/, '').split(/\s+as\s+/)[0].trim()
      if (!n) continue
      if (!names.has(n)) {
        console.log(`[EXPORT AUSENTE] ${path.relative(ROOT, file)}: '${n}' não existe em ${m[2]}`)
        bad++
      }
    }
  }
}

console.log(bad === 0 ? 'OK: todos os imports @/lib/* resolvem.' : `ERROS: ${bad}`)
process.exit(bad === 0 ? 0 : 1)
