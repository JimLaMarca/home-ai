import net from "node:net";

/**
 * Checks if something on this computer already answers on a port.
 */
export function isPortInUse(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const connection = net.connect(port, "127.0.0.1");
    connection.on("connect", () => {
      connection.destroy();
      resolve(true);
    });
    connection.on("error", () => resolve(false));
  });
}
