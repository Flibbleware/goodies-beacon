#!/usr/bin/env node
// PreToolUse hook for Bash: refuses any command that names a .env file other than .env.example,
// so an agent cannot print secrets by cat, grep, sed or similar. It matches the command text only;
// a script that loads .env itself (pnpm db:migrate, tsx --env-file in package.json) still works.
let input = '';
process.stdin.on('data', (chunk) => {
  input += chunk;
});
process.stdin.on('end', () => {
  let command = '';
  try {
    command = JSON.parse(input).tool_input?.command ?? '';
  } catch {
    process.exit(0);
  }
  // `.env` as a file name: not `process.env`, not `.env.example`, not `.envrc`.
  if (/(?<![\w$])\.env(?!\.example\b)(?![\w-])/.test(command)) {
    process.stderr.write(
      'Blocked: this command names a .env file, which holds secrets. Read .env.example for the ' +
        'variable names, and ask the user if you need to know whether a value is set.\n',
    );
    process.exit(2);
  }
  process.exit(0);
});
