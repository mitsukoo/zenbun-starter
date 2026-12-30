// Test an initial export with real Pages and rate-limit Workers and a local R2.
// Only the generated site is served. Keep packs, logs and bindings outside it.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../', import.meta.url))
const cli = join(root, 'data/local-admin/tools/node_modules/wrangler/bin/wrangler.js')
const json = path => JSON.parse(readFileSync(path, 'utf8'))

function preview() {
  const [folder, port = '8858', ...extra] = process.argv.slice(2)
  if (!folder || extra.length || !/^\d{4,5}$/.test(port) || +port < 1024 || +port > 65535)
    throw Error('使い方　npm run admin:cf-local -- data/bootstrap/版番号 [ポート番号]')
  const source = resolve(folder, 'cloudflare')
  if (!existsSync(join(source, 'wrangler.json')) || !existsSync(join(source, 'site/_worker.js')))
    throw Error('Cloudflareを含む初回配信の書き出し先を指定してください。')
  if (!existsSync(cli))
    throw Error('先に npm install --prefix data/local-admin/tools --no-save --no-audit --no-fund wrangler@4.177.0 を実行してください。')
  const config = json(join(source, 'wrangler.json'))
  const archive = config.r2_buckets?.find(b => b.binding === 'ARCHIVE')
  const gate = config.services?.find(b => b.binding === 'GATE')
  if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(archive?.bucket_name ?? '') ||
      !/^[a-zA-Z0-9][\w-]*$/.test(gate?.service ?? '') || config.pages_build_output_dir !== './site')
    throw Error('配信用の ARCHIVE と GATE の設定を確認してください。')
  const files = readdirSync(join(source, 'objects')).filter(name => name.endsWith('.bin'))
  if (!files.length) throw Error('配信用の .bin が見つかりません。')

  const dir = mkdtempSync(join(root, 'data/cf-local-'))
  const state = join(dir, 'state')
  const env = { ...process.env }
  for (const key in env) if (/^(?:CLOUDFLARE_|CF_|WRANGLER_|AWS_)/i.test(key)) delete env[key]
  Object.assign(env, { XDG_CONFIG_HOME: dir, WRANGLER_LOG_PATH: join(dir, 'logs'),
    WRANGLER_HIDE_BANNER: 'true', WRANGLER_SEND_METRICS: 'false' })
  function run(...args) {
    const child = spawnSync(process.execPath, [cli, ...args], { cwd: dir, env, stdio: 'inherit' })
    if (child.error) throw child.error
    if (child.status !== 0) {
      if (child.signal === 'SIGINT' || child.status === 130) return false
      throw Error('Wranglerの起動またはローカルR2への保存に失敗しました。')
    }
    return true
  }
  // The terminal sends Ctrl+C to both processes. Let Wrangler exit before
  // cleaning its temporary R2 storage, including on Windows.
  const interrupted = () => {}
  process.on('SIGINT', interrupted)
  try {
    // Recreate only local bindings. Never inherit a remote flag or a custom build.
    cpSync(join(source, 'site'), join(dir, 'site'), { recursive: true })
    writeFileSync(join(dir, 'wrangler.json'), JSON.stringify({
      name: config.name, compatibility_date: config.compatibility_date, pages_build_output_dir: './site',
      r2_buckets: [{ binding: 'ARCHIVE', bucket_name: archive.bucket_name }],
      services: [{ binding: 'GATE', service: gate.service }]
    }))
    const limiter = json(new URL('limit.example.jsonc', import.meta.url))
    limiter.name = gate.service
    writeFileSync(join(dir, 'limit.json'), JSON.stringify(limiter))
    copyFileSync(new URL('limit.mjs', import.meta.url), join(dir, 'limit.mjs'))
    for (const file of files) {
      const path = join(source, 'objects', file)
      if (createHash('sha256').update(readFileSync(path)).digest('hex') + '.bin' !== file)
        throw Error('配信用の .bin が壊れています。再度書き出してください。')
      if (!run('r2', 'object', 'put', archive.bucket_name + '/' + file,
        '--file', path, '--local', '--persist-to', state)) return
    }
    console.log('ローカル版を起動します。終了は Ctrl + C です。')
    console.log('起動後に http://127.0.0.1:' + port + '/ を開きます。')
    run('pages', 'dev', 'site', '--config', 'wrangler.json', '--config', 'limit.json',
      '--ip', '127.0.0.1', '--port', port, '--persist-to', state,
      '--log-level', 'warn', '--no-show-interactive-dev-session')
  } finally {
    process.off('SIGINT', interrupted)
    rmSync(dir, { recursive: true, force: true, maxRetries: 4 })
  }
}
try { preview() }
catch (err) { console.error(err.message); process.exitCode = 1 }
