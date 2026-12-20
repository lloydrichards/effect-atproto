import { Secp256k1Keypair } from "@atproto/crypto";
import { Array as Arr, Effect, Schema } from "effect";
import { randomBytes } from "node:crypto";
import { readdir, readFile, writeFile } from "node:fs/promises";

const exclusive = { mode: 0o600, flag: "wx" };
const serviceFile = "/data/service.env";
const pinFile = "/pin/signing.did";
const role = process.argv.at(2);

// A raw deployment must never take identity material from the control plane.
if (
  role !== undefined &&
  (Bun.env.PDS_SIGNING_KEY !== undefined ||
    Bun.env.PDS_WRITE_TOKEN !== undefined)
)
  throw new Error(
    "Remove shared PDS credentials from the deployment environment.",
  );

if (role === "pds") {
  // Refuse to generate a replacement identity alongside existing history.
  if (
    (await readdir("/data")).length === 0 &&
    !(await Bun.file(pinFile).exists())
  ) {
    const key = await Secp256k1Keypair.create({ exportable: true });
    const secret = Buffer.from(await key.export()).toString("hex");
    const token = randomBytes(32).toString("hex");

    await writeFile(
      serviceFile,
      `PDS_SIGNING_KEY=${secret}\nPDS_WRITE_TOKEN=${token}\n`,
      exclusive,
    );
  }

  const saved = await readFile(serviceFile, "utf8");

  const match =
    /^PDS_SIGNING_KEY=([a-f0-9]{64})\nPDS_WRITE_TOKEN=[a-f0-9]{64}\n$/.exec(
      saved,
    );

  if (!match)
    throw new Error(
      "Invalid PDS credential file. Restore the matching backup.",
    );

  const key = await Secp256k1Keypair.import(match[1]);

  if (!(await Bun.file(pinFile).exists()))
    await writeFile(pinFile, key.did(), exclusive);

  if ((await readFile(pinFile, "utf8")) !== key.did())
    throw new Error("The saved pin belongs to a different signing key.");
} else if (role === "relay") {
  const alice = await readFile("/pins/a/signing.did", "utf8");
  const bob = await readFile("/pins/b/signing.did", "utf8");
  const valid = /^did:key:z[1-9A-HJ-NP-Za-km-z]+$/;

  if (alice === bob || !valid.test(alice) || !valid.test(bob))
    throw new Error("Expected two distinct public signing keys.");

  const sources = await Effect.runPromise(
    Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown))([
      {
        origin: "http://pds-a:9001",
        did: "did:plc:aaaaaaaaaaaaaaaaaaaaaaaa",
        signingKey: alice,
      },
      {
        origin: "http://pds-b:9001",
        did: "did:plc:bbbbbbbbbbbbbbbbbbbbbbbb",
        signingKey: bob,
      },
    ]),
  );

  const config = `RELAY_SOURCES='${sources}'\n`;

  if ((await readdir("/data")).length === 0)
    await writeFile(serviceFile, config, exclusive);

  if ((await readFile(serviceFile, "utf8")) !== config)
    throw new Error("The Relay pins changed. Restore the matching backup.");
} else if (role === undefined) {
  const values = [];

  for (const account of ["A", "B"]) {
    const key = await Secp256k1Keypair.create({ exportable: true });
    values.push(
      `DEMO_${account}_KEY=${Buffer.from(await key.export()).toString("hex")}`,
      `DEMO_${account}_PUBLIC=${key.did()}`,
      `DEMO_${account}_TOKEN=${randomBytes(32).toString("hex")}`,
    );
  }

  await writeFile(".env.demo.local", Arr.join(values, "\n") + "\n", exclusive);
  process.stdout.write(
    "Created .env.demo.local. Keep it with your demo volumes and out of version control.\n",
  );
} else {
  throw new Error("Expected pds, relay or no argument.");
}
