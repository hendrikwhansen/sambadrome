// Looks for servers on the network the way clients do. Runs in a container, which gets it on stdin
// (see LanStack.probe in harness.ts), so it can only import what Node.js has. Usage:
//   wsd              the address and name of each computer
//   browse <name>    the mDNS records for a service, such as _smb._tcp.local
//   address <name>   the mDNS addresses of a name, such as nas.local
// Prints what it found as a JSON array.
import { randomUUID } from "node:crypto";
import { createSocket, type RemoteInfo } from "node:dgram";
import { networkInterfaces } from "node:os";
import { setTimeout as sleep } from "node:timers/promises";

/** The answers to one message sent to a multicast group. */
async function ask(
  message: Buffer | string,
  port: number,
  group: string,
): Promise<[Buffer, RemoteInfo][]> {
  const own = Object.values(networkInterfaces())
    .flat()
    .find((info) => info?.family === "IPv4" && !info.internal);
  if (own === undefined) throw new Error("no network");
  const answers: [Buffer, RemoteInfo][] = [];
  const socket = createSocket("udp4");
  socket.on("message", (answer, from) => answers.push([answer, from]));
  await new Promise<void>((resolve) => socket.bind(0, own.address, resolve));
  socket.setMulticastInterface(own.address);
  socket.setMulticastTTL(255);
  socket.send(message, port, group);
  await sleep(2000);
  socket.close();
  return answers;
}

const SOAP = `xmlns:soap="http://www.w3.org/2003/05/soap-envelope" xmlns:wsa="http://schemas.xmlsoap.org/ws/2004/08/addressing"`;
const envelope = (to: string, action: string, more: string, body: string): string =>
  `<?xml version="1.0" encoding="utf-8"?><soap:Envelope ${SOAP} xmlns:wsd="http://schemas.xmlsoap.org/ws/2005/04/discovery" xmlns:wsdp="http://schemas.xmlsoap.org/ws/2006/02/devprof"><soap:Header><wsa:To>${to}</wsa:To><wsa:Action>${action}</wsa:Action><wsa:MessageID>urn:uuid:${randomUUID()}</wsa:MessageID>${more}</soap:Header><soap:Body>${body}</soap:Body></soap:Envelope>`;

/** Asks for computers and then for the name of each one, like "Network" in Windows. */
async function wsDiscovery(): Promise<string[]> {
  const probe = envelope(
    "urn:schemas-xmlsoap-org:ws:2005:04:discovery",
    "http://schemas.xmlsoap.org/ws/2005/04/discovery/Probe",
    "",
    "<wsd:Probe><wsd:Types>wsdp:Device</wsd:Types></wsd:Probe>",
  );
  const found = new Set<string>();
  for (const [answer, from] of await ask(probe, 3702, "239.255.255.250")) {
    const id = /<wsa:Address>urn:uuid:([0-9a-f-]+)</.exec(answer.toString())?.[1];
    if (id === undefined) continue;
    const anonymous = "http://schemas.xmlsoap.org/ws/2004/08/addressing/role/anonymous";
    const response = await fetch(`http://${from.address}:5357/${id}`, {
      method: "POST",
      headers: { "content-type": "application/soap+xml" },
      body: envelope(
        `urn:uuid:${id}`,
        "http://schemas.xmlsoap.org/ws/2004/09/transfer/Get",
        `<wsa:ReplyTo><wsa:Address>${anonymous}</wsa:Address></wsa:ReplyTo><wsa:From><wsa:Address>urn:uuid:${randomUUID()}</wsa:Address></wsa:From>`,
        "",
      ),
    });
    const name = /<pub:Computer>([^<]*)</.exec(await response.text())?.[1];
    found.add(`${from.address} ${name}`);
  }
  return [...found];
}

const PTR = 12;
const SRV = 33;
const A = 1;
const TXT = 16;

/** Reads the name at an offset in a DNS message. Returns it with the offset after it. */
function readName(message: Buffer, start: number): [string, number] {
  const labels: string[] = [];
  let at = start;
  let end: number | undefined;
  for (;;) {
    const length = message.readUInt8(at);
    if (length === 0) return [labels.join("."), end ?? at + 1];
    if (length >= 0xc0) {
      end ??= at + 2;
      at = message.readUInt16BE(at) & 0x3fff;
    } else {
      labels.push(message.toString("utf8", at + 1, at + 1 + length));
      at += length + 1;
    }
  }
}

/** The PTR, SRV, A and TXT records of an answer, such as "nas.local A 192.168.1.10". */
function records(message: Buffer): string[] {
  let at = 12;
  for (let i = 0; i < message.readUInt16BE(4); i++) at = readName(message, at)[1] + 4;
  const count = message.readUInt16BE(6) + message.readUInt16BE(8) + message.readUInt16BE(10);
  const found: string[] = [];
  for (let i = 0; i < count; i++) {
    const [name, after] = readName(message, at);
    const type = message.readUInt16BE(after);
    const data = after + 10;
    at = data + message.readUInt16BE(after + 8);
    if (type === PTR) found.push(`${name} PTR ${readName(message, data)[0]}`);
    if (type === SRV) {
      const port = message.readUInt16BE(data + 4);
      found.push(`${name} SRV ${port} ${readName(message, data + 6)[0]}`);
    }
    if (type === A) found.push(`${name} A ${message.subarray(data, data + 4).join(".")}`);
    if (type === TXT) {
      // One line for each text of the record.
      for (let start = data; start < at; start += message.readUInt8(start) + 1) {
        const text = message.toString("utf8", start + 1, start + 1 + message.readUInt8(start));
        if (text !== "") found.push(`${name} TXT ${text}`);
      }
    }
  }
  return found;
}

/** Asks one mDNS question. */
async function mdns(name: string, type: number): Promise<string[]> {
  const labels = name
    .split(".")
    .flatMap((label) => [Buffer.from([label.length]), Buffer.from(label)]);
  const header = Buffer.from([0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0]);
  const question = Buffer.concat([header, ...labels, Buffer.from([0, 0, type, 0, 1])]);
  const answers = await ask(question, 5353, "224.0.0.251");
  return [...new Set(answers.flatMap(([answer]) => records(answer)))].sort();
}

const [what, name = ""] = process.argv.slice(2);
const found = what === "wsd" ? await wsDiscovery() : await mdns(name, what === "address" ? A : PTR);
console.log(JSON.stringify(found));
