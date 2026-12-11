// Starts a server for `npm start` and `npm run site`: reads the address from the environment, prints where the page
// is, and says in one line what to change when the server cannot start, instead of Node's stack trace.

const DEFAULT_HOST = '127.0.0.1';

/** The address the settings ask for. An empty HOST is the default: Node would listen on every interface. */
export function startSettings({ host, port, defaultPort }) {
  return { host: host?.trim() || DEFAULT_HOST, port: Number(port?.trim() || defaultPort) };
}

/**
 * The address to open on this machine. A wildcard host is none (the dashboard's API refuses it as a host name), so it
 * becomes the loopback address, in any spelling ("::", "::0", "0:0:0:0:0:0:0:0"); an IPv6 address gets its brackets.
 */
export function pageUrl(host, port) {
  const ipv6 = host.includes(':');
  const wildcard = /^[0:.]+$/.test(host);
  const name = wildcard ? (ipv6 ? '::1' : DEFAULT_HOST) : host;
  return `http://${ipv6 ? `[${name}]` : name}:${port}`;
}

/** One line on why the server did not start, and what to change. */
export function startProblem(error, { host, port, portVar }) {
  switch (error.code) {
    case 'EADDRINUSE':
      return `Port ${port} on ${host} is already in use, perhaps by this same server in another terminal. `
        + `Stop that one, or set ${portVar} to another port.`;
    case 'EACCES':
      return `This user may not open port ${port}. Set ${portVar} to a port from 1024 up.`;
    case 'EADDRNOTAVAIL':
    case 'ENOTFOUND':
    case 'EAI_AGAIN':
      return `HOST is "${host}", which is not an address of this machine. Unset HOST to use ${DEFAULT_HOST}.`;
    default:
      return `The server could not start: ${error.message}`;
  }
}

/**
 * Starts `server` on HOST and `wanted` (the value of the `portVar` setting) and prints `label` with its address.
 * A server that cannot start prints why and exits 1.
 */
export function startServer(server, { label, portVar, port: wanted, defaultPort }) {
  const { host, port } = startSettings({ host: process.env.HOST, port: wanted, defaultPort });
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    console.error(`${portVar} must be a port number from 0 to 65535, not "${wanted}".`);
    process.exitCode = 1;
    return;
  }
  const refused = (error) => {
    console.error(startProblem(error, { host, port, portVar }));
    process.exitCode = 1;
  };
  server.once('error', refused);
  server.listen(port, host, () => {
    server.off('error', refused);
    console.log(`${label} → ${pageUrl(host, server.address().port)}`);
  });
}
