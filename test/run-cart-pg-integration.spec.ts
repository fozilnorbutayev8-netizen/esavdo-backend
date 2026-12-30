import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const runner = resolve(here, 'run-cart-pg-integration.mjs');
const containerId = 'a'.repeat(64);
const unexpectedContainerId = 'b'.repeat(64);

function runWithFakeDocker(projectContainerId: string, listedNetwork: 'expected' | 'unexpected' = 'expected') {
  const directory = mkdtempSync(join(tmpdir(), 'cart-pg-runner-'));
  const fakeDocker = join(directory, 'fake-docker.mjs');
  const callsFile = join(directory, 'calls.log');
  writeFileSync(fakeDocker, `
    import { appendFileSync } from 'node:fs';

    const args = process.argv.slice(2);
    const [command, subcommand] = args;
    const callsFile = process.env.CART_TEST_FAKE_DOCKER_CALLS;
    appendFileSync(callsFile, JSON.stringify(args) + '\\n');
    const runId = process.env.CART_TEST_RUN_ID;
    const project = 'esavdo-cart-integration-' + runId;
    const container = process.env.CART_TEST_CONTAINER_NAME;
    const volume = process.env.CART_TEST_VOLUME_NAME;
    const network = project + '_default';
    const networkListName = process.env.CART_TEST_FAKE_NETWORK_MODE === 'unexpected' ? 'other-project_default' : network;
    const id = '${containerId}';
    const projectContainerId = '${projectContainerId}';

    if (command === 'context' && subcommand === 'show') {
      process.stdout.write('desktop-linux\\n');
    } else if (
      command === 'inspect' ||
      (command === 'volume' && subcommand === 'inspect') ||
      (command === 'network' && subcommand === 'inspect')
    ) {
      const kind = command === 'inspect' ? 'container' : command;
      const target = args.at(-1);
      const format = args[command === 'inspect' ? 2 : 3];
      const values = kind === 'container'
        ? {
            '{{.Id}}': id,
            '{{.Name}}': '/' + container,
            '{{.Config.Image}}': 'postgres:17',
            '{{index .Config.Labels "com.docker.compose.project"}}': project,
            '{{index .Config.Labels "com.docker.compose.service"}}': 'cart-postgres',
            '{{.HostConfig.NetworkMode}}': network,
            '{{range .Mounts}}{{.Name}}={{.Destination}};{{end}}': volume + '=/var/lib/postgresql/data;',
            '{{json .HostConfig.PortBindings}}': JSON.stringify({
              '5432/tcp': [{ HostIp: '127.0.0.1', HostPort: process.env.CART_TEST_POSTGRES_PORT }],
            }),
          }
        : kind === 'volume'
          ? {
              '{{.Name}}': volume,
              '{{index .Labels "com.docker.compose.project"}}': project,
              '{{index .Labels "com.docker.compose.volume"}}': 'cart_pg_test_data',
              '{{.Driver}}': 'local',
            }
          : {
              '{{.Name}}': network,
              '{{index .Labels "com.docker.compose.project"}}': project,
              '{{index .Labels "com.docker.compose.network"}}': 'default',
              '{{.Driver}}': 'bridge',
            };
      const expectedTarget = kind === 'container' ? container : kind === 'volume' ? volume : network;
      if (target !== expectedTarget) {
        process.stderr.write('Unexpected fake inspect target: ' + target + '\\n');
        process.exit(2);
      }
      process.stdout.write((values[format] ?? '') + '\\n');
    } else if (command === 'ps') {
      process.stdout.write(projectContainerId + '\\n');
    } else if (command === 'volume' && subcommand === 'ls') {
      process.stdout.write(volume + '\\n');
    } else if (command === 'network' && subcommand === 'ls') {
      process.stdout.write(networkListName + '\\n');
    } else if (command === 'compose' && args.includes('config')) {
      process.stdout.write('cart-postgres\\n');
    } else if (command === 'compose' && args.includes('up')) {
      process.stderr.write('Unexpected fake Compose up\\n');
      process.exit(2);
    } else if (command === 'compose' && args.includes('down')) {
      process.stdout.write('fake cleanup succeeded\\n');
    } else {
      process.stderr.write('Unexpected fake Docker invocation: ' + JSON.stringify(args) + '\\n');
      process.exit(2);
    }
  `);

  try {
    const result = spawnSync(process.execPath, [runner], {
      cwd: here,
      env: {
        ...process.env,
        CART_TEST_DOCKER_CLI: fakeDocker,
        CART_TEST_FAKE_DOCKER_CALLS: callsFile,
        CART_TEST_FAKE_NETWORK_MODE: listedNetwork,
      },
      encoding: 'utf8',
      timeout: 30_000,
      windowsHide: true,
    });
    if (!existsSync(callsFile)) {
      throw new Error(
        `Fake Docker did not create calls.log (status=${result.status ?? 'null'}, error=${result.error?.message ?? 'none'}, stderr=${result.stderr ?? ''})`,
      );
    }
    return {
      result,
      calls: readFileSync(callsFile, 'utf8').trim().split(/\r?\n/).map((line) => JSON.parse(line) as string[]),
    };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

describe('Cart PostgreSQL runner cleanup ownership', () => {
  it('uses full container IDs and accepts the generated 64-character ID', () => {
    const { result, calls } = runWithFakeDocker(containerId);
    const psCall = calls.find((args) => args[0] === 'ps');

    expect(result.error).toBeUndefined();
    expect(psCall).toContain('--no-trunc');
    expect(result.stderr).not.toContain('unexpected container found in the generated Compose project');
    expect(calls.some((args) => args[0] === 'compose' && args.includes('down')), JSON.stringify({ stderr: result.stderr, calls })).toBe(true);
  });

  it('refuses cleanup when the project container ID differs from inspect', () => {
    const { result, calls } = runWithFakeDocker(unexpectedContainerId);

    expect(result.error).toBeUndefined();
    expect(result.stderr, JSON.stringify(calls)).toContain('unexpected container found in the generated Compose project');
    expect(calls.some((args) => args[0] === 'compose' && args.includes('down'))).toBe(false);
  });

  it('lists network names and allows the generated default network', () => {
    const { result, calls } = runWithFakeDocker(containerId);
    const networkCall = calls.find((args) => args[0] === 'network' && args[1] === 'ls');

    expect(result.error).toBeUndefined();
    expect(networkCall).toContain('--format');
    expect(networkCall?.[networkCall.indexOf('--format') + 1]).toBe('{{.Name}}');
    expect(result.stderr).not.toContain('unexpected network found in the generated Compose project');
    expect(calls.some((args) => args[0] === 'compose' && args.includes('down'))).toBe(true);
  });

  it('refuses cleanup when the project network list contains an unexpected name', () => {
    const { result, calls } = runWithFakeDocker(containerId, 'unexpected');
    const networkCall = calls.find((args) => args[0] === 'network' && args[1] === 'ls');

    expect(result.error).toBeUndefined();
    expect(networkCall).toContain('--format');
    expect(result.stderr).toContain('unexpected network found in the generated Compose project');
    expect(calls.some((args) => args[0] === 'compose' && args.includes('down'))).toBe(false);
  });
});
