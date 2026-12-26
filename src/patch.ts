// Make a tap that stops the CremaLoop's motor also put it to sleep, and a tap
// that wakes it start at once, in the v2.2 (build 2.2.7) OTA image. See the
// README for why and what it changes.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

const SOURCE_SHA256 =
  "ea38067df6f4ba8528bba580c2f3d8fe9aa327c622915e9e576f37e18e9fa28e";

// The flash text segment: virtual address and file offset of its first byte.
const TEXT_ADDRESS = 0x42000020;
const TEXT_OFFSET = 0x40020;
// A literal the button handler already uses: the address of the time the
// button last went down.
const PRESS_TIME_LITERAL = 0x420006b0;
const SLEEP_AFTER_MS = 2000;
// The literal the stopped state loads: the last-activity address.
const ACTIVITY_LITERAL = 0x42000328;

const sha256 = (data: Uint8Array): Buffer =>
  createHash("sha256").update(data).digest();

const [source, destination] = process.argv.slice(2);
if (!source || !destination) {
  console.error("usage: patch.ts <official.bin> <patched.bin>");
  process.exit(2);
}

const image = readFileSync(source);
if (sha256(image).toString("hex") !== SOURCE_SHA256)
  throw new Error("not the v2.2 (build 2.2.7) OTA image; offsets would differ");

const offsetOf = (address: number): number =>
  address - TEXT_ADDRESS + TEXT_OFFSET;

function expect(condition: boolean, what: string): void {
  if (!condition) throw new Error(`unexpected bytes at ${what}`);
}

// Xtensa `l32r` loads a literal at a PC-relative, word-aligned address.
function retargetLoad(
  pc: number,
  register: number,
  from: number,
  to: number,
): void {
  const encode = (literal: number): Buffer => {
    const bytes = Buffer.alloc(3);
    bytes[0] = (register << 4) | 1;
    bytes.writeUInt16LE(((literal - ((pc + 3) & ~3)) >> 2) & 0xffff, 1);
    return bytes;
  };
  const offset = offsetOf(pc);
  expect(
    image.subarray(offset, offset + 3).equals(encode(from)),
    pc.toString(16),
  );
  encode(to).copy(image, offset);
}

expect(
  image.readUInt32LE(offsetOf(PRESS_TIME_LITERAL)) === 0x3fca0b84,
  "press time",
);

// The stopped state sleeps once `now - lastActivity > 180000`. Make that
// `now - lastPress > 2000`, so a tap that stops the motor sleeps 2 seconds
// later. Not at once: update mode is five presses within 3 seconds, and they
// pass through the stopped state.
retargetLoad(0x42006d02, 8, ACTIVITY_LITERAL, PRESS_TIME_LITERAL);
// The timeout's load, `l32r a9`, becomes `movi a9, 2000`, which fits a
// 12-bit immediate.
const timeoutLoad = offsetOf(0x42006d05);
expect(image[timeoutLoad] === 0x91, "timeout load");
Buffer.from([0x92, 0xa0 | (SLEEP_AFTER_MS >> 8), SLEEP_AFTER_MS & 0xff]).copy(
  image,
  timeoutLoad,
);
// `now` is read before the button handler stamps a press, so the difference
// can be slightly negative. Compare signed: `bltu a9, a8` becomes `blt`.
const compare = offsetOf(0x42006d10);
expect(
  image.subarray(compare, compare + 3).equals(Buffer.from([0x87, 0x39, 0x02])),
  "compare",
);
image[compare + 1] = 0x29;

// Fade the LED out while it waits, using the firmware's charging glow.
const jump = (pc: number, to: number): Buffer => {
  const bytes = Buffer.alloc(3);
  bytes.writeUIntLE((((to - pc - 4) & 0x3ffff) << 6) | 0x06, 0, 3);
  return bytes;
};
const call8 = (pc: number, to: number): Buffer => {
  const bytes = Buffer.alloc(3);
  const words = (to - ((pc & ~3) + 4)) >> 2;
  bytes.writeUIntLE(((words & 0x3ffff) << 6) | 0x25, 0, 3);
  return bytes;
};
const put = (address: number, ...parts: Buffer[]): void => {
  Buffer.concat(parts).copy(image, offsetOf(address));
};
// `glow(ms)` at 0x42003d74 sets the LED's PWM from a 3000 ms cosine: dimmest
// at 0, brightest at 1500.
const GLOW = 0x42003d74;
const STATUS_LINE = 0x42006c13; // where the stopped state goes when not expired
// Room for the code: after a stop tap the button handler prints three lines
// that are no longer true. Jump over them and use their 23 bytes.
const CAVE = 0x42006784;
put(0x42006781, jump(0x42006781, 0x4200679b));
// GPIO 38 lights the LED too and is left high while awake; the charging glow
// drives it low so that the PWM on GPIO 11 shows. Do the same here.
const DIGITAL_WRITE = 0x42010ab4;
const LED_SWITCH_PIN = Buffer.from([0x2c, 0x6a]); // movi.n a10, 38
put(
  CAVE,
  Buffer.from([0x80, 0xa1, 0x41]), // srli a10, a8, 1: half the time since the tap
  Buffer.from([0xa2, 0xda, 0x06]), // addmi a10, a10, 0x600: start at the brightest
  call8(CAVE + 6, GLOW),
  Buffer.from([0x0c, 0x0b]), // movi.n a11, 0
  LED_SWITCH_PIN,
  call8(CAVE + 13, DIGITAL_WRITE),
  jump(CAVE + 16, STATUS_LINE),
);
// A tap during the fade restarts the motor. Nothing there sets GPIO 38 high
// again, so do it in place of the "Motor restarted with kick" log line. The
// store in the middle of that line's code is the kick speed and must stay.
const RESTART_LOG = 0x4200685d;
expect(
  image
    .subarray(offsetOf(RESTART_LOG), offsetOf(RESTART_LOG) + 11)
    .equals(Buffer.from("b1a6e79908a11fe6e50209", "hex")),
  "restart log",
);
put(
  RESTART_LOG,
  Buffer.from([0x99, 0x08]), // s32i.n a9, a8, 0: the original store
  Buffer.from([0x0c, 0x1b]), // movi.n a11, 1
  LED_SWITCH_PIN,
  call8(RESTART_LOG + 6, DIGITAL_WRITE),
  Buffer.from([0x3d, 0xf0]), // nop.n
);
// The stopped state's "not expired yet" exit now passes through the fade.
put(0x42006d13, jump(0x42006d13, CAVE));
// Every pass, the LED handler switches the LED fully on in states 0 to 2,
// which would fight the fade. Make it states 0 and 1: `bltui a8, 3` to 2.
const ledStates = offsetOf(0x420045ba);
expect(
  image
    .subarray(ledStates, ledStates + 3)
    .equals(Buffer.from([0xb6, 0x38, 0x17])),
  "LED states",
);
image[ledStates + 1] = 0x28;

// Setup waits 1000 ms after opening the serial port, before it touches the
// LED or the motor: the pause after a wake tap. Wait 50 ms instead, which
// costs only the first lines of the serial log when a host is slow to
// attach. `movi a10, 1000` becomes `movi a10, 50`.
const startupDelay = offsetOf(0x42005859);
expect(
  image
    .subarray(startupDelay, startupDelay + 3)
    .equals(Buffer.from([0xa2, 0xa3, 0xe8])),
  "startup delay",
);
Buffer.from([0xa2, 0xa0, 0x32]).copy(image, startupDelay);

// The update page accepts a file only if it finds this signature, and it
// searches each 1436-byte upload chunk separately. The official image's only
// copy, at 0x1afe1, straddles two chunks, so build 2.2.7 rejects its own
// image. Put a second copy inside one chunk, over a log line that is no
// longer printed.
const SIGNATURE = "CRML:SLOWFEEDER:2026";
const UPLOAD_CHUNK = 1436;
const STALE_LOG = "LED stays ON. Press again to restart.";
const staleLog = 0x1674;
expect(
  image.toString("latin1", staleLog, staleLog + STALE_LOG.length) === STALE_LOG,
  "stale log line",
);
expect(
  (staleLog % UPLOAD_CHUNK) + SIGNATURE.length <= UPLOAD_CHUNK,
  "signature chunk",
);
image.write(`${SIGNATURE}\0`, staleLog, "latin1");

// ESP image trailer: an XOR of all segment data, seeded with 0xEF, in the last
// byte of the padding to 16 bytes, then a SHA-256 of everything before it.
let offset = 24;
let checksum = 0xef;
for (let segment = 0; segment < image[1]!; segment++) {
  const length = image.readUInt32LE(offset + 4);
  offset += 8;
  for (const byte of image.subarray(offset, offset + length)) checksum ^= byte;
  offset += length;
}
const end = (offset + 16) & ~15;
expect(image.length === end + 32, "image end");
image[end - 1] = checksum;
sha256(image.subarray(0, end)).copy(image, end);

writeFileSync(destination, image);
console.log(`${destination}: sha256 ${sha256(image).toString("hex")}`);
