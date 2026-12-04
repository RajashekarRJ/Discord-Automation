import { BlockList, isIP } from "node:net";

/** Returns a checker for the given IPs/CIDRs. An empty list allows every client. */
export function createIpAllowlist(entries: string[]) {
  if (entries.length === 0) return (_ip: string | undefined) => true;

  const list = new BlockList();
  for (const entry of entries) {
    const [addr = "", bits] = entry.split("/");
    const family = isIP(addr) === 6 ? "ipv6" : "ipv4";
    if (!isIP(addr)) throw new Error(`Invalid LOGIN_ALLOWED_IPS entry: ${entry}`);
    if (bits === undefined) list.addAddress(addr, family);
    else list.addSubnet(addr, Number(bits), family);
  }

  return (ip: string | undefined) => {
    if (!ip) return false;
    // Sockets on dual-stack listeners report IPv4 clients as ::ffff:a.b.c.d.
    const normalized = ip.startsWith("::ffff:") ? ip.slice(7) : ip;
    return list.check(normalized, isIP(normalized) === 6 ? "ipv6" : "ipv4");
  };
}
