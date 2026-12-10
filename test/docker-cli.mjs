const CLI_ENVIRONMENT_VARIABLE = 'CART_TEST_DOCKER_CLI';

/** Resolve the Docker executable without invoking a shell. */
export function resolveDockerCli(environment = process.env, platform = process.platform) {
  const configuredPath = environment[CLI_ENVIRONMENT_VARIABLE];
  if (configuredPath !== undefined) {
    const normalizedPath = configuredPath.trim();
    if (!normalizedPath) {
      throw new Error(`${CLI_ENVIRONMENT_VARIABLE} is set but empty; provide a Docker CLI executable path`);
    }
    return normalizedPath;
  }

  // libuv resolves executable names through PATH; using the executable suffix
  // avoids shell/PATHEXT ambiguity on Windows while retaining path-with-spaces support.
  return platform === 'win32' ? 'docker.exe' : 'docker';
}

export function describeDockerCliError(error, executable) {
  const code = typeof error === 'object' && error !== null && 'code' in error
    ? String(error.code)
    : 'UNKNOWN';
  const name = executable === 'docker' || executable === 'docker.exe'
    ? `Docker CLI (${executable})`
    : `Docker CLI at the configured path`;

  if (code === 'ENOENT') return `${name} could not be found; set ${CLI_ENVIRONMENT_VARIABLE} or add Docker to PATH`;
  if (code === 'EACCES' || code === 'EPERM') return `${name} could not be executed because access was denied`;
  return `${name} could not be started (${code})`;
}
