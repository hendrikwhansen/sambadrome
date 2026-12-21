// Looks for servers on the network the way clients do. Runs in a container, which gets it on stdin
// (see LanStack.probe in harness.ts), so it can only import what Node.js has. Usage: wsd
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

console.log(JSON.stringify(await wsDiscovery()));
