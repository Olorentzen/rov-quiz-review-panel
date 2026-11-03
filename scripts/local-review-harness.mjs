#!/usr/bin/env node
/**
 * Run the panel's local review harness end to end.
 *
 * WHAT IT DOES
 * ------------
 * 1. Prepares the DISPOSABLE local stack: the rehearsal environment, the
 *    harness's own rows, and REAL local auth users with a staff shadow.
 * 2. Starts the isolated local approval application on 127.0.0.1:8001.
 * 3. Starts the panel's LOCAL review entry point on 127.0.0.1:5273.
 * 4. Runs the browser acceptance tests against them.
 * 5. Tears everything down again.
 *
 * IT FAILS, IT DOES NOT SKIP
 * --------------------------
 * If the local stack is not there, this script exits NON-ZERO. A browser test
 * that was skipped is not a pass: the script reads the Playwright report and
 * fails if anything was skipped, so an unavailable stack can never be
 * reported as a successful validation.
 *
 * USAGE
 * -----
 *   node scripts/local-review-harness.mjs
 *   PDFINGESTION_ROOT=... node scripts/local-review-harness.mjs
 */

import { spawn, spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { createConnection } from 'node:net'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as sleep } from 'node:timers/promises'

const PANEL_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const PDFINGESTION_ROOT = resolve(
  process.env.PDFINGESTION_ROOT ?? join(PANEL_ROOT, '..', 'PDFingestion')
)
const MANIFEST_PATH = join(PANEL_ROOT, 'local-review-harness.json')
const RESULTS_PATH = join(PANEL_ROOT, 'test-results', 'results.json')

const API_PORT = Number(process.env.LOCAL_REVIEW_API_PORT ?? 8001)
const PANEL_PORT = Number(process.env.LOCAL_REVIEW_PANEL_PORT ?? 5273)

/** The exit code for "the local stack was not available". */
const EXIT_STACK_UNAVAILABLE = 2

function pythonExecutable() {
  const candidates = [
    join(PDFINGESTION_ROOT, '.venv', 'Scripts', 'python.exe'),
    join(PDFINGESTION_ROOT, '.venv', 'bin', 'python'),
  ]
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate
  }
  throw new Error(
    `no backend virtual environment under ${PDFINGESTION_ROOT}. ` +
      'Create it, or point PDFINGESTION_ROOT at a checkout that has one.'
  )
}

function portIsOpen(port, host = '127.0.0.1') {
  return new Promise((resolveOpen) => {
    const socket = createConnection({ port, host })
    const done = (result) => {
      socket.destroy()
      resolveOpen(result)
    }
    socket.setTimeout(1000)
    socket.once('connect', () => done(true))
    socket.once('timeout', () => done(false))
    socket.once('error', () => done(false))
  })
}

async function waitForPort(port, label, timeoutMs = 120000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await portIsOpen(port)) return
    await sleep(400)
  }
  throw new Error(`${label} did not answer on 127.0.0.1:${port} within ${timeoutMs}ms`)
}

function run(command, args, options = {}) {
  return spawnSync(command, args, {
    cwd: PANEL_ROOT,
    stdio: 'inherit',
    shell: false,
    ...options,
  })
}

const children = []

function start(label, command, args, options = {}) {
  const child = spawn(command, args, {
    cwd: PANEL_ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
    shell: false,
    ...options,
  })
  const log = []
  const capture = (chunk) => {
    log.push(chunk.toString())
    if (log.length > 200) log.shift()
  }
  child.stdout.on('data', capture)
  child.stderr.on('data', capture)
  child.on('exit', (code) => {
    if (code !== 0 && code !== null) {
      console.error(`\n[${label}] exited with ${code}:\n${log.join('').slice(-4000)}`)
    }
  })
  children.push({ label, child, log })
  return child
}

function stopAll() {
  for (const { child } of children) {
    try {
      child.kill()
    } catch {
      // The process is already gone.
    }
  }
  children.length = 0
}

async function main() {
  const python = pythonExecutable()
  const backendEnv = {
    ...process.env,
    PYTHONPATH: join(PDFINGESTION_ROOT, 'src'),
  }

  console.log('== preparing the disposable local stack ==')
  const setup = spawnSync(
    python,
    [
      join(PANEL_ROOT, 'scripts', 'local_review_stack.py'),
      'setup',
      '--pdfingestion',
      PDFINGESTION_ROOT,
      '--out',
      MANIFEST_PATH,
    ],
    { cwd: PANEL_ROOT, stdio: 'inherit', shell: false, env: backendEnv }
  )
  if (setup.status !== 0) {
    console.error(
      '\nThe disposable local stack could not be prepared. The browser ' +
        'acceptance tests CANNOT run, so this is a FAILURE and not a skip.'
    )
    return EXIT_STACK_UNAVAILABLE
  }

  const manifest = JSON.parse(readFileSync(MANIFEST_PATH, 'utf-8'))
  console.log(
    `== the local stack is ready: ${manifest.users.reviewer.email} ` +
      `(${manifest.questions.plain}, ${manifest.questions.unresolved}) ==`
  )

  console.log(`== starting the local approval application on 127.0.0.1:${API_PORT} ==`)
  start(
    'local approval app',
    python,
    [
      '-m',
      'pdf_ingestion.tests.local_approval_app',
      '--no-rebuild',
      '--host',
      '127.0.0.1',
      '--port',
      String(API_PORT),
    ],
    { env: backendEnv }
  )
  await waitForPort(API_PORT, 'the local approval application')

  console.log(`== starting the panel's local review entry point on 127.0.0.1:${PANEL_PORT} ==`)
  start(
    'local review panel',
    process.execPath,
    [
      join(PANEL_ROOT, 'node_modules', 'vite', 'bin', 'vite.js'),
      '--config',
      join(PANEL_ROOT, 'vite.local-review.config.ts'),
      '--port',
      String(PANEL_PORT),
      '--host',
      '127.0.0.1',
      '--strictPort',
    ],
    {
      env: {
        ...process.env,
        VITE_LOCAL_REVIEW_API_BASE: `http://127.0.0.1:${API_PORT}`,
        VITE_LOCAL_SUPABASE_URL: manifest.supabaseUrl,
        VITE_LOCAL_SUPABASE_ANON_KEY: manifest.anonKey,
      },
    }
  )
  await waitForPort(PANEL_PORT, "the panel's local review entry point")

  console.log('== running the browser acceptance tests ==')
  const playwright = spawnSync(
    process.execPath,
    [join(PANEL_ROOT, 'node_modules', '@playwright', 'test', 'cli.js'), 'test'],
    {
      cwd: PANEL_ROOT,
      stdio: 'inherit',
      shell: false,
      env: {
        ...process.env,
        LOCAL_REVIEW_API_BASE: `http://127.0.0.1:${API_PORT}`,
        LOCAL_REVIEW_PANEL_URL: `http://127.0.0.1:${PANEL_PORT}`,
        LOCAL_REVIEW_MANIFEST: MANIFEST_PATH,
      },
    }
  )
  const exitCode = playwright.status ?? 1

  // A SKIPPED browser test is not a pass. The harness must fail when the
  // stack was not really there.
  let skipped = 0
  if (existsSync(RESULTS_PATH)) {
    const report = JSON.parse(readFileSync(RESULTS_PATH, 'utf-8'))
    const walk = (suites) => {
      for (const suite of suites ?? []) {
        for (const spec of suite.specs ?? []) {
          for (const test of spec.tests ?? []) {
            for (const result of test.results ?? []) {
              if (result.status === 'skipped') skipped += 1
            }
          }
        }
        walk(suite.suites)
      }
    }
    walk(report.suites)
  }

  if (skipped > 0) {
    console.error(
      `\n${skipped} browser test(s) were SKIPPED. A skipped test is not a ` +
        'pass: the local stack was not fully available.'
    )
    return 1
  }

  // Best effort clean-up: the harness's own rows and its local auth users
  // are removed again. A failure here does NOT change the result of the
  // tests, so it is reported and not raised.
  console.log('== cleaning up the harness rows and the local auth users ==')
  spawnSync(
    python,
    [
      join(PANEL_ROOT, 'scripts', 'local_review_stack.py'),
      'teardown',
      '--pdfingestion',
      PDFINGESTION_ROOT,
      '--manifest',
      MANIFEST_PATH,
    ],
    { cwd: PANEL_ROOT, stdio: 'inherit', shell: false, env: backendEnv }
  )

  return exitCode
}

try {
  const code = await main()
  stopAll()
  process.exit(code)
} catch (error) {
  stopAll()
  console.error(`\nThe harness could not run: ${error?.message ?? error}`)
  process.exit(EXIT_STACK_UNAVAILABLE)
}
