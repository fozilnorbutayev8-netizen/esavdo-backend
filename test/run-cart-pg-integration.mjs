import { randomBytes } from 'node:crypto';
import { createServer } from 'node:net';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { describeDockerCliError, resolveDockerCli } from './docker-cli.mjs';

const dockerCli = resolveDockerCli();
const dockerCliScript = /\.(?:mjs|cjs|js)$/i.test(dockerCli);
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
let exitCode = 1;

function spawnDocker(args, options) {
  return spawnSync(
    dockerCliScript ? process.execPath : dockerCli,
    dockerCliScript ? [dockerCli, ...args] : args,
    options,
  );
}

function run(executable, args, options = {}) {
  const spawnOptions = {
    cwd: repoRoot,
    env: runtimeEnv,
    encoding: 'utf8',
    windowsHide: true,
    timeout: options.timeout ?? 120_000,
    maxBuffer: 8 * 1024 * 1024,
  };
  const result = executable === dockerCli
    ? spawnDocker(args, spawnOptions)
    : spawnSync(executable, args, spawnOptions);
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`.replaceAll(password, '[REDACTED]');
  if (!options.quiet && output.trim()) process.stdout.write(output);
  if (result.error || result.status !== 0) {
    const reason = result.error
      ? `: ${describeDockerCliError(result.error, executable)}`
      : result.status !== 0 && executable === dockerCli
        ? ': Docker CLI command failed; inspect Docker availability and context'
        : '';
    throw new Error(`${options.failureMessage ?? 'Cart PostgreSQL test infrastructure command failed'}${reason}`);
  }
  return result.stdout.trim();
}

function docker(args, options) {
  return run(dockerCli, args, options);
}

function dockerOptional(args, resourceKind) {
  const result = spawnDocker(args, {
    cwd: repoRoot,
    env: runtimeEnv,
    encoding: 'utf8',
    windowsHide: true,
    timeout: 10_000,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (result.error) {
    throw new Error(`Refusing Cart test cleanup: ${describeDockerCliError(result.error, dockerCli)}`);
  }
  if (result.status === 0) return result.stdout.trim();

  const stderr = result.stderr ?? '';
  const missingResource = resourceKind === 'container'
    ? /No such (?:object|container)|container .* not found/i.test(stderr)
    : resourceKind === 'volume'
      ? /No such volume|volume .* not found/i.test(stderr)
      : /No such network|network .* not found/i.test(stderr);
  if (missingResource) return null;
  throw new Error(`Refusing Cart test cleanup: Docker could not verify the generated ${resourceKind} identity`);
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
  return dockerOptional(['inspect', '--format', field, container], 'container');
}

function assertEqualIdentity(label, actual, expected) {
  if (actual !== expected) {
    throw new Error(`Refusing Cart test cleanup: generated resource identity mismatch (${label})`);
  }
}

function assertExactProjectResourceSet(resourceKind, output, expectedNames) {
  const names = output.split(/\r?\n/).filter(Boolean).sort();
  const expected = [...expectedNames].sort();
  if (names.length !== expected.length || names.some((name, index) => name !== expected[index])) {
    throw new Error(`Refusing Cart test cleanup: unexpected ${resourceKind} found in the generated Compose project`);
  }
}

function assertGeneratedResourcesOwned() {
  if (docker(['context', 'show'], { quiet: true }) !== 'desktop-linux') {
    throw new Error('Refusing Cart test cleanup: Docker context changed; generated resource ownership cannot be verified');
  }

  const containerIdsOutput = docker(['ps', '--all', '--quiet', '--no-trunc', '--filter', `label=com.docker.compose.project=${project}`], { quiet: true });
  const volumeNamesOutput = docker(['volume', 'ls', '--quiet', '--filter', `label=com.docker.compose.project=${project}`], { quiet: true });
  const networkNamesOutput = docker(['network', 'ls', '--format', '{{.Name}}', '--filter', `label=com.docker.compose.project=${project}`], { quiet: true });
  const containerIds = containerIdsOutput.split(/\r?\n/).filter(Boolean).sort();
  const volumeNames = volumeNamesOutput.split(/\r?\n/).filter(Boolean).sort();
  const networkNames = networkNamesOutput.split(/\r?\n/).filter(Boolean).sort();

  const containerId = dockerOptional(['inspect', '--format', '{{.Id}}', container], 'container');
  const volumeName = dockerOptional(['volume', 'inspect', '--format', '{{.Name}}', volume], 'volume');
  const networkName = dockerOptional(['network', 'inspect', '--format', '{{.Name}}', `${project}_default`], 'network');
  assertExactProjectResourceSet('container', containerIdsOutput, containerId ? [containerId] : []);
  assertExactProjectResourceSet('volume', volumeNamesOutput, volumeName ? [volume] : []);
  assertExactProjectResourceSet('network', networkNamesOutput, networkName ? [`${project}_default`] : []);

  if (!containerId && !volumeName && !networkName) return false;

  if (containerId) {
    if (!/^[0-9a-f]{64}$/i.test(containerId)) {
      throw new Error('Refusing Cart test cleanup: generated container ID is invalid');
    }
    assertEqualIdentity('container-name', inspectContainer('{{.Name}}'), `/${container}`);
    assertEqualIdentity('container-image', inspectContainer('{{.Config.Image}}'), 'postgres:17');
    assertEqualIdentity('container-project', inspectContainer('{{index .Config.Labels "com.docker.compose.project"}}'), project);
    assertEqualIdentity('container-service', inspectContainer('{{index .Config.Labels "com.docker.compose.service"}}'), 'cart-postgres');
    assertEqualIdentity('container-network-mode', inspectContainer('{{.HostConfig.NetworkMode}}'), `${project}_default`);
    assertEqualIdentity('container-volume-mount', inspectContainer('{{range .Mounts}}{{.Name}}={{.Destination}};{{end}}'), `${volume}=/var/lib/postgresql/data;`);

    let bindings;
    try {
      bindings = JSON.parse(inspectContainer('{{json .HostConfig.PortBindings}}') ?? 'null');
    } catch {
      throw new Error('Refusing Cart test cleanup: generated container port identity could not be parsed');
    }
    const postgresBindings = bindings?.['5432/tcp'];
    if (
      !Array.isArray(postgresBindings) || postgresBindings.length !== 1 ||
      postgresBindings[0]?.HostIp !== '127.0.0.1' || postgresBindings[0]?.HostPort !== String(hostPort)
    ) {
      throw new Error('Refusing Cart test cleanup: generated container port identity mismatch');
    }
  }

  if (volumeName) {
    assertEqualIdentity('volume-project', dockerOptional(['volume', 'inspect', '--format', '{{index .Labels "com.docker.compose.project"}}', volume], 'volume'), project);
    assertEqualIdentity('volume-label', dockerOptional(['volume', 'inspect', '--format', '{{index .Labels "com.docker.compose.volume"}}', volume], 'volume'), 'cart_pg_test_data');
    assertEqualIdentity('volume-driver', dockerOptional(['volume', 'inspect', '--format', '{{.Driver}}', volume], 'volume'), 'local');
  }

  if (networkName) {
    assertEqualIdentity('network-project', dockerOptional(['network', 'inspect', '--format', '{{index .Labels "com.docker.compose.project"}}', networkName], 'network'), project);
    assertEqualIdentity('network-label', dockerOptional(['network', 'inspect', '--format', '{{index .Labels "com.docker.compose.network"}}', networkName], 'network'), 'default');
    assertEqualIdentity('network-driver', dockerOptional(['network', 'inspect', '--format', '{{.Driver}}', networkName], 'network'), 'bridge');
  }

  if (containerId && (!volumeName || !networkName)) {
    throw new Error('Refusing Cart test cleanup: generated container dependencies are incomplete');
  }
  return true;
}

function assertGeneratedResourcesReady() {
  if (!assertGeneratedResourcesOwned()) {
    throw new Error('Refusing Cart PostgreSQL tests: generated container resources are missing');
  }
  assertEqualIdentity('container-state', inspectContainer('{{.State.Status}}'), 'running');
  assertEqualIdentity('container-health', inspectContainer('{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}'), 'healthy');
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
    dockerOptional(['inspect', '--format', '{{.Id}}', container], 'container') !== null ||
    dockerOptional(['volume', 'inspect', '--format', '{{.Name}}', volume], 'volume') !== null ||
    dockerOptional(['network', 'inspect', '--format', '{{.Name}}', `${project}_default`], 'network') !== null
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
  assertGeneratedResourcesReady();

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
    if (assertGeneratedResourcesOwned()) {
      docker(composeArgs('down', '--volumes', '--remove-orphans'), {
        timeout: 120_000,
        failureMessage: 'Cart test resources could not be safely cleaned up',
      });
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
