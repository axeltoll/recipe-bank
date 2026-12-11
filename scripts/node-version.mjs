// Imported first by the server and the scripts, for its effect: on a Node.js without import.meta.dirname (older than
// 20.11) the next module would stop with a TypeError that does not name the cause. `npm start` does not check
// "engines" in package.json. A version between that and 22 is not supported, but it is not stopped here.

if (import.meta.dirname === undefined) {
  console.error(`Recipe Bank needs Node.js 22 or newer, and this is ${process.versions.node}. `
    + 'Install a newer one (https://nodejs.org) and run the command again.');
  process.exit(1);
}
