// Do not let old instructions bypass the verified target or release checks.
console.error('Retired deployment command. Use npm run clasp:release from reviewed main.');
process.exitCode = 1;
