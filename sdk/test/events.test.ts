// BillPaid events are only believed when the till program itself wrote them,
// and a malformed line never stops a check.
import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { Keypair, PublicKey } from "@solana/web3.js";
import { billPaidEventsFromLogs, TILL_PROGRAM_ID } from "../src/program.js";

const disc = createHash("sha256").update("event:BillPaid").digest().subarray(0, 8);

function billPaidLine(bill: PublicKey): string {
  const buf = Buffer.alloc(8 + 32 * 3 + 16 + 8 * 3 + 32 * 2 + 8);
  let o = 0;
  disc.copy(buf, o);
  o += 8;
  for (const k of [Keypair.generate().publicKey, bill, Keypair.generate().publicKey]) {
    k.toBuffer().copy(buf, o);
    o += 32;
  }
  o += 16; // sale id
  buf.writeBigUInt64LE(5_000_000n, o);
  o += 24; // amount, naira, rate
  o += 64; // payer, payout
  buf.writeBigInt64LE(1_800_000_000n, o);
  return "Program data: " + buf.toString("base64");
}

const run = (program: string, ...lines: string[]) => [`Program ${program} invoke [1]`, ...lines, `Program ${program} success`];

describe("BillPaid events", () => {
  const bill = Keypair.generate().publicKey;

  it("reads an event the till program wrote", () => {
    const evs = billPaidEventsFromLogs(run(TILL_PROGRAM_ID.toBase58(), billPaidLine(bill)));
    expect(evs).toHaveLength(1);
    expect(evs[0].bill.equals(bill)).toBe(true);
    expect(evs[0].amount).toBe(5_000_000n);
  });

  it("ignores a look-alike written by any other program", () => {
    const other = Keypair.generate().publicKey.toBase58();
    expect(billPaidEventsFromLogs(run(other, billPaidLine(bill)))).toHaveLength(0);
    // ...including one the other program writes after calling the till program.
    const nested = [`Program ${other} invoke [1]`, `Program ${TILL_PROGRAM_ID.toBase58()} invoke [2]`, `Program ${TILL_PROGRAM_ID.toBase58()} success`, billPaidLine(bill), `Program ${other} success`];
    expect(billPaidEventsFromLogs(nested)).toHaveLength(0);
  });

  it("skips a malformed line instead of throwing", () => {
    const short = "Program data: " + Buffer.concat([disc, Buffer.alloc(20)]).toString("base64");
    const logs = run(TILL_PROGRAM_ID.toBase58(), short, "Program data: %%%not base64%%%", billPaidLine(bill));
    expect(() => billPaidEventsFromLogs(logs)).not.toThrow();
    expect(billPaidEventsFromLogs(logs)).toHaveLength(1);
  });
});
