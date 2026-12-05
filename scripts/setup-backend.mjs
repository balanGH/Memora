// Cross-platform backend setup: create the venv and install requirements.
// Invoked via `npm run backend:install` (add `--ai` for real face recognition).
// Avoids shell path/quoting pitfalls (notably cmd.exe treating '/' as an
// option char) by resolving paths in Node.
//
// Flags:
//   --ai        also install InsightFace + the onnxruntime build for this GPU
//   --recreate  delete and rebuild the venv (e.g. it uses an unsupported Python)
// Env:
//   MEMORA_VENV override the venv location (default: backend/.venv)
import { spawnSync } from 'node:child_process'
import { closeSync, existsSync, openSync, readdirSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const backend = join(root, 'backend')
const venv = process.env.MEMORA_VENV ? resolve(process.env.MEMORA_VENV) : join(backend, '.venv')
// Only Windows differs: its venvs use Scripts\python.exe, every other OS bin/python.
const isWin = process.platform === 'win32'
const isMac = process.platform === 'darwin'
const venvPython = isWin ? join(venv, 'Scripts', 'python.exe') : join(venv, 'bin', 'python')
const wantAi = process.argv.includes('--ai')
const recreate = process.argv.includes('--recreate')

// Pythons that InsightFace + onnxruntime ship prebuilt wheels for, best first.
// Newer interpreters often have no onnxruntime wheel at all ("from versions:
// none"), and older ones lack current FastAPI/Pillow.
const PREFERRED = ['3.12', '3.11', '3.13', '3.10']
const MIN = [3, 10]

function run(cmd, args) {
  console.log(`\n> ${cmd} ${args.join(' ')}`)
  const res = spawnSync(cmd, args, { stdio: 'inherit', cwd: root })
  if (res.error) throw res.error
  if (res.status !== 0) process.exit(res.status ?? 1)
}

/** "3.12" for a Python command (+ args), or null if it doesn't run. */
function versionOf(cmd, args = []) {
  const res = spawnSync(
    cmd,
    [...args, '-c', 'import sys; print("%d.%d" % sys.version_info[:2])'],
    { encoding: 'utf8' }
  )
  return res.status === 0 ? res.stdout.trim() : null
}

/** onnxruntime binaries under the venv's lib dir that another process holds
 *  open (a loaded DLL can't be opened for writing on Windows). */
function lockedFiles(libDir) {
  if (!isWin || !existsSync(libDir)) return []
  const out = []
  const walk = (dir, depth) => {
    let entries = []
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) {
      const p = join(dir, e.name)
      if (e.isDirectory()) {
        if (depth < 4 && (depth < 2 || p.toLowerCase().includes('onnxruntime'))) walk(p, depth + 1)
      } else if (/\.(dll|pyd)$/i.test(e.name) && p.toLowerCase().includes('onnxruntime')) {
        try {
          closeSync(openSync(p, 'r+'))
        } catch (err) {
          if (['EBUSY', 'EPERM', 'EACCES'].includes(err.code)) out.push(p)
        }
      }
    }
  }
  walk(libDir, 0)
  return out
}

const atLeastMin = (v) => {
  const [maj, min] = v.split('.').map(Number)
  return maj > MIN[0] || (maj === MIN[0] && min >= MIN[1])
}

/** Pick a system Python to bootstrap the venv: a preferred version if one is
 *  installed, otherwise any Python >= 3.10 (fine without --ai). */
function findPython() {
  const candidates = []
  for (const v of PREFERRED) {
    if (isWin) candidates.push(['py', [`-${v}`]])
    candidates.push([`python${v}`, []])
  }
  for (const cmd of isWin ? ['py', 'python'] : ['python3', 'python']) candidates.push([cmd, []])

  let fallback = null
  for (const [cmd, args] of candidates) {
    const v = versionOf(cmd, args)
    if (!v || !atLeastMin(v)) continue
    if (PREFERRED.includes(v)) return { cmd, args, version: v }
    fallback ??= { cmd, args, version: v }
  }
  if (fallback && !wantAi) return fallback
  if (fallback) {
    console.error(
      `Found Python ${fallback.version}, but real face recognition (--ai) needs Python ` +
        `${PREFERRED.join(', ')}: onnxruntime has no prebuilt packages for ${fallback.version}.\n` +
        'Install Python 3.12 from https://www.python.org/downloads/ and run this again.'
    )
  } else {
    console.error('Could not find Python 3.10+ on PATH. Install Python 3.12 and try again.')
  }
  process.exit(1)
}

// ---- venv -------------------------------------------------------------------

if (existsSync(venvPython)) {
  const current = versionOf(venvPython)
  const unusable = !current || !atLeastMin(current)
  const noAiWheels = wantAi && current && !PREFERRED.includes(current)
  if (recreate || unusable || noAiWheels) {
    if (!recreate) {
      console.error(
        `\nThe existing venv (${venv}) uses Python ${current ?? '(broken)'}` +
          (noAiWheels ? ', which onnxruntime/InsightFace do not support.' : '.') +
          '\nRebuild it with a supported Python (it only holds installed packages):\n' +
          `  npm run backend:install${wantAi ? '-ai' : ''} -- --recreate`
      )
      process.exit(1)
    }
    console.log(`\nRemoving venv ${venv} (Python ${current ?? 'unknown'})`)
    rmSync(venv, { recursive: true, force: true })
  }
}

if (!existsSync(venvPython)) {
  const py = findPython()
  console.log(`\nCreating venv with Python ${py.version}`)
  const args = [...py.args, '-m', 'venv', venv]
  console.log(`\n> ${py.cmd} ${args.join(' ')}`)
  const made = spawnSync(py.cmd, args, { stdio: 'inherit', cwd: root })
  if (made.error) throw made.error
  if (made.status !== 0) {
    // Debian/Ubuntu ship the venv module (and ensurepip) as a separate package.
    if (process.platform === 'linux') {
      console.error(
        '\nCould not create the venv. On Debian/Ubuntu install the venv module first:\n' +
          `  sudo apt install python${py.version}-venv   (or python3-venv)\n` +
          'then run this again.'
      )
    }
    rmSync(venv, { recursive: true, force: true }) // don't leave a half-made venv behind
    process.exit(made.status ?? 1)
  }
}
console.log(`\nUsing ${venvPython} (Python ${versionOf(venvPython)})`)
run(venvPython, ['-m', 'pip', 'install', '--upgrade', 'pip'])
run(venvPython, ['-m', 'pip', 'install', '-r', join(backend, 'requirements.txt')])

// ---- real face recognition ----------------------------------------------------
// `--ai`: InsightFace plus the onnxruntime build that matches this machine's
// GPU (detected by backend/app/ai/device.py).
if (wantAi) {
  const probe = spawnSync(
    venvPython,
    ['-c', 'import json; from app.ai.device import detect_gpus, recommended_package as r; ' +
      'g = detect_gpus(); print(json.dumps({"gpus": [x.name for x in g], "pkg": r(g)}))'],
    { cwd: backend, encoding: 'utf8' }
  )
  let detected = { gpus: [], pkg: null }
  try {
    detected = JSON.parse(probe.stdout.trim().split('\n').pop())
  } catch {
    console.warn('GPU probe failed; falling back to the CPU build of onnxruntime.')
  }
  const ort = detected.pkg ?? 'onnxruntime'
  console.log(`\nGPUs found: ${detected.gpus.join(', ') || 'none'}`)
  console.log(`Using onnxruntime build: ${ort}`)

  // InsightFace depends on plain `onnxruntime`, so installing it pulls that
  // build in. All builds install the same `onnxruntime` Python package and
  // overwrite each other: the GPU build silently loses and inference runs on
  // the CPU. So: install InsightFace, remove every build, then install
  // exactly the chosen one.
  const builds = ['onnxruntime', 'onnxruntime-gpu', 'onnxruntime-directml']
  // A running Memora backend keeps onnxruntime's DLLs loaded. pip can then
  // uninstall part of the package and fail to write the rest, leaving a
  // broken mix of two builds. Refuse before touching anything.
  const locked = lockedFiles(join(venv, isWin ? 'Lib' : 'lib'))
  if (locked.length) {
    console.error(
      `\n${locked[0]} is in use, probably by a running Memora.\n` +
        'Close Memora (and any backend started with `npm run backend:dev`), then run this again.'
    )
    process.exit(1)
  }
  run(venvPython, ['-m', 'pip', 'install', 'insightface', 'opencv-python'])
  spawnSync(venvPython, ['-m', 'pip', 'uninstall', '-y', ...builds], { stdio: 'inherit' })
  run(venvPython, ['-m', 'pip', 'install', ort])

  // Verify the provider the chosen build exists for is really available.
  const expected = {
    'onnxruntime-directml': 'DmlExecutionProvider',
    'onnxruntime-gpu': 'CUDAExecutionProvider'
  }[ort]
  // On a Mac the plain build carries CoreML. Not every Mac can use it, so only warn.
  const wantCoreml = isMac && ort === 'onnxruntime' && detected.gpus.length > 0
  const check = spawnSync(
    venvPython,
    ['-c', 'import json, onnxruntime as o; print(json.dumps(o.get_available_providers()))'],
    { encoding: 'utf8' }
  )
  let providers = []
  try {
    providers = JSON.parse(check.stdout.trim())
  } catch {
    console.error('onnxruntime failed to import after install:\n' + check.stderr)
    process.exit(1)
  }
  console.log(`\nonnxruntime providers: ${providers.join(', ')}`)
  const listCmd = `pip list | ${isWin ? 'findstr' : 'grep'} onnxruntime`
  if (expected && !providers.includes(expected)) {
    console.error(
      `Expected ${expected} from ${ort}, but it is not available. Face recognition ` +
        `would run on the CPU. Check \`${listCmd}\` shows only one build.`
    )
    process.exit(1)
  }
  if (wantCoreml && !providers.includes('CoreMLExecutionProvider')) {
    console.warn(
      'CoreMLExecutionProvider is not available, so face recognition will run on the CPU.\n' +
        `Check \`${listCmd}\` shows only the plain onnxruntime build.`
    )
  }
  if (ort === 'onnxruntime-gpu' && isWin) {
    console.log(
      'Note: CUDA needs the NVIDIA CUDA 12 + cuDNN 9 runtime. If it is missing, Memora\n' +
        'falls back to CPU (Settings shows this). onnxruntime-directml works without it.'
    )
  }
}
console.log('\n✔ Backend environment ready.')
