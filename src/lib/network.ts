import "server-only";

import os from "node:os";

/**
 * Detect the host machine's non-internal IPv4 LAN address.
 * Falls back to "localhost" when no suitable interface is found.
 */
export function getLanIp(): string {
  const interfaces = os.networkInterfaces();
  const candidates: string[] = [];

  for (const name of Object.keys(interfaces)) {
    for (const info of interfaces[name] ?? []) {
      // Node <18 used family: "IPv4"; newer versions use 4. Support both.
      const isIPv4 = info.family === "IPv4" || (info.family as unknown) === 4;
      if (!isIPv4 || info.internal) continue;
      if (info.address.startsWith("169.254.")) continue; // link-local
      candidates.push(info.address);
    }
  }

  // Prefer classic private LAN ranges.
  const preferred =
    candidates.find((ip) => ip.startsWith("192.168.")) ??
    candidates.find((ip) => ip.startsWith("10.")) ??
    candidates.find((ip) => /^172\.(1[6-9]|2\d|3[01])\./.test(ip)) ??
    candidates[0];

  return preferred ?? "localhost";
}

export function getJoinUrl(port: number = 3000): string {
  return `http://${getLanIp()}:${port}`;
}
