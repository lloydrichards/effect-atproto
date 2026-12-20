import { Secp256k1Keypair } from "@atproto/crypto";
import { Array as Arr } from "effect";
import { randomBytes } from "node:crypto";
import { writeFile } from "node:fs/promises";

const values = [];

for (const account of ["A", "B"]) {
  const key = await Secp256k1Keypair.create({ exportable: true });
  values.push(
    `DEMO_${account}_KEY=${Buffer.from(await key.export()).toString("hex")}`,
    `DEMO_${account}_PUBLIC=${key.did()}`,
    `DEMO_${account}_TOKEN=${randomBytes(32).toString("hex")}`,
  );
}

await writeFile(".env.demo.local", Arr.join(values, "\n") + "\n", {
  mode: 0o600,
  flag: "wx",
});

process.stdout.write(
  "Created .env.demo.local. Keep it with your demo volumes and out of version control.\n",
);
