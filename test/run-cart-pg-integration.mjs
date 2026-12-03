import { randomBytes } from 'node:crypto';
import { createServer } from 'node:net';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const dockerCli =
  'C:\\Users\\Lenovo\\AppData\\Local\\Programs\\DockerDesktop\\resources\\bin\\docker.exe';
const here = dirname(fileURLToPath(import.meta.url));
const composeFile = resolve(here, 'postgres', 'cart.compose.yml');
const repoRoot = resolve(here, '..');
const runId = randomBytes(16).toString('hex');
const passwordBytes = randomBytes(32);
let password = passwordBytes.toString('base64url');
passwordBytes.fill(0);

const project = `esavdo-cart-integration-${runId}`;
const container = `esavdo-cart-pg-test-${runId}`;
const volume = `esavdo_cart_pg_test_data_${runId}`;
const runtimeEnv = {
  ...process.env,
  CART_TEST_RUN_ID: runId,
  CART_TEST_CONTAINER_NAME: container,
  CART_TEST_VOLUME_NAME: volume,
  CART_TEST_POSTGRES_PASSWORD: password,
};
let hostPort;
let composeStarted = false;
let exitCode = 1;

function run(executable, args, options = {}) {
  const result = spawnSync(executable, args, {
    cwd: repoRoot,
    env: runtimeEnv,
    encoding: 'utf8',
    windowsHide: true,
    timeout: options.timeout ?? 120_000,
    maxBuffer: 8 * 1024 * 1024,
  });
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`.replaceAll(password, '[REDACTED]');
  if (!options.quiet && output.trim()) process.stdout.write(output);
  if (result.error || result.status !== 0) {
    const reason = result.error?.code ? ` (${result.error.code})` : '';
    throw new Error(`${options.failureMessage ?? 'Cart PostgreSQL test infrastructure command failed'}${reason}`);
  }
  return result.stdout.trim();
}

function docker(args, options) {
  return run(dockerCli, args, options);
}

function tryDocker(args) {
  const result = spawnSync(dockerCli, args, {
    cwd: repoRoot,
    env: runtimeEnv,
    encoding: 'utf8',
    windowsHide: true,
    timeout: 10_000,
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  return result.status === 0 ? result.stdout.trim() : null;
}

async function chooseHostPort() {
  const server = createServer();
  await new Promise((resolveListen, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolveListen);
  });
  const address = server.address();
  if (!address || typeof address === 'string') {
    server.close();
    throw new Error('Unable to allocate a local ephemeral port for Cart PostgreSQL tests');
  }
  const port = address.port;
  await new Promise((resolveClose, reject) =>
    server.close((error) => (error ? reject(error) : resolveClose())),
  );
  if (port < 49152 || port > 65535) {
    throw new Error('Allocated Cart PostgreSQL port is outside the ephemeral-port allowlist');
  }
  return port;
}

function inspectContainer(field) {
  return tryDocker(['inspect', '--format', field, container]);
}

function assertGeneratedResourcesSafe() {
  const name = inspectContainer('{{.Name}}');
  if (name === null) return false;
  const checks = [
    [name, `/${container}`],
    [inspectContainer('{{.Config.Image}}'), 'postgres:17'],
    [inspectContainer('{{.State.Status}}'), 'running'],
    [inspectContainer('{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}'), 'healthy'],
    [inspectContainer('{{index .Config.Labels "com.docker.compose.project"}}'), project],
    [inspectContainer('{{index .Config.Labels "com.docker.compose.service"}}'), 'cart-postgres'],
    [docker(['port', container, '5432/tcp'], { quiet: true }).replace(/\r?\n/g, ''), `127.0.0.1:${hostPort}`],
    [inspectContainer('{{range .Mounts}}{{.Name}}={{.Destination}};{{end}}'), `${volume}=/var/lib/postgresql/data;`],
    [inspectContainer('{{range $name, $network := .NetworkSettings.Networks}}{{$name}};{{end}}'), `${project}_default;`],
  ];
  if (checks.some(([actual, expected]) => actual !== expected)) {
    throw new Error('Refusing Cart test cleanup: generated container did not match its per-run allowlist');
  }
  const volumeName = tryDocker(['volume', 'inspect', '--format', '{{.Name}}', volume]);
  const volumeProject = tryDocker(['volume', 'inspect', '--format', '{{index .Labels "com.docker.compose.project"}}', volume]);
  const volumeLabel = tryDocker(['volume', 'inspect', '--format', '{{index .Labels "com.docker.compose.volume"}}', volume]);
  if (volumeName !== volume || volumeProject !== project || volumeLabel !== 'cart_pg_test_data') {
    throw new Error('Refusing Cart test cleanup: generated volume did not match its per-run allowlist');
  }
  return true;
}

function composeArgs(...args) {
  return ['compose', '-f', composeFile, '--project-name', project, ...args];
}

try {
  if (docker(['context', 'show'], { quiet: true }) !== 'desktop-linux') {
    throw new Error('Refusing Cart PostgreSQL tests: Docker context is not the dedicated local context');
  }
  hostPort = await chooseHostPort();
  runtimeEnv.CART_TEST_POSTGRES_PORT = String(hostPort);

  if (
    tryDocker(['inspect', container]) !== null ||
    tryDocker(['volume', 'inspect', volume]) !== null ||
    tryDocker(['network', 'inspect', `${project}_default`]) !== null
  ) {
    throw new Error('Refusing Cart PostgreSQL tests: generated resource name already exists');
  }

  const services = docker(composeArgs('config', '--services'), { quiet: true })
    .split(/\r?\n/)
    .filter(Boolean);
  if (services.length !== 1 || services[0] !== 'cart-postgres') {
    throw new Error('Refusing Cart PostgreSQL tests: Compose file contains an unexpected service');
  }

  docker(composeArgs('up', '--detach', '--wait', '--no-deps', 'cart-postgres'), {
    timeout: 180_000,
    failureMessage: 'Unable to start the isolated per-run Cart PostgreSQL test container',
  });
  composeStarted = true;
  assertGeneratedResourcesSafe();

  const vitestCli = resolve(repoRoot, 'node_modules', 'vitest', 'vitest.mjs');
  run(process.execPath, [vitestCli, 'run', '--config', './vitest.config.cart-pg.ts'], {
    timeout: 600_000,
    failureMessage: 'Cart PostgreSQL integration tests failed',
  });
  exitCode = 0;
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : 'Cart PostgreSQL test runner failed'}\n`);
} finally {
  try {
    if (composeStarted || inspectContainer('{{.Name}}') !== null) {
      if (assertGeneratedResourcesSafe()) {
        docker(composeArgs('down', '--volumes', '--remove-orphans'), {
          timeout: 120_000,
          failureMessage: 'Cart test resources could not be safely cleaned up',
        });
      }
    }
  } catch (error) {
    process.stderr.write(
      `${error instanceof Error ? error.message : 'Cart test resource cleanup failed'}\n`,
    );
    exitCode = 1;
  }
  delete runtimeEnv.CART_TEST_POSTGRES_PASSWORD;
  delete runtimeEnv.CART_TEST_POSTGRES_PORT;
  delete runtimeEnv.CART_TEST_CONTAINER_NAME;
  delete runtimeEnv.CART_TEST_VOLUME_NAME;
  delete runtimeEnv.CART_TEST_RUN_ID;
  password = '';
}

process.exitCode = exitCode;
