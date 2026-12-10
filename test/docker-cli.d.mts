export function resolveDockerCli(
  environment?: NodeJS.ProcessEnv,
  platform?: NodeJS.Platform,
): string;

export function describeDockerCliError(error: unknown, executable: string): string;
