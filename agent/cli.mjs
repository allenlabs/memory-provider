import { parseArgs } from 'node:util';
import { sync } from './sync.mjs';

export async function main(args) {
  const string = { type: 'string' };
  const { values, positionals } = parseArgs({
    args, allowPositionals: true, options: { vault: string, server: string, token: string },
  });
  if (positionals.length !== 1 || positionals[0] !== 'sync' ||
      !values.vault || !values.server || !values.token)
    throw Error('Usage: node agent/cli.mjs sync --vault <path> --server <url> --token <t>');
  return sync(values);
}

if (import.meta.main) try {
  console.log(JSON.stringify(await main(process.argv.slice(2))));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
