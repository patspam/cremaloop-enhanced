# Slow feeder, fast firmware

[![CremaLoop Slow Feeder Metal](https://cremaloop.com/cdn/shop/files/Metal_8256da54-4a26-4a21-9702-99dea031784c.png?v=1791803124&width=900)](https://cremaloop.com/products/slow-feeder-metal)

I just got my hands on a
[CremaLoop Slow Feeder Metal](https://cremaloop.com/products/slow-feeder-metal)
as an upgrade to the original 3D printed version. I love the build quality,
but a few small things about it annoy me:

- **It's slow to turn on.** After you tap the button there's a 1 second
  delay before the LED lights up and the disc starts turning.
- **It's _really_ slow to turn off.** After you tap the button it sits there
  with the disc stopped but the LED on for 3 minutes before turning off. You
  have to hold the button down for a few seconds to turn it off immediately,
  which interferes with my workflow.

So I patched the latest firmware, v2.2 (build 2.2.7), to fix them:

- **Instant start.** A tap wakes the feeder and the disc starts at once.
- **Quick turn-off.** A tap stops the disc, the LED fades out, and the
  feeder is off 2 seconds later.

This is an unofficial patch to CremaLoop's firmware, not a replacement for
it. Everything else is unchanged: the 3 minute limit on a feed, stall and
unjam handling, maintenance mode, charging, and five presses for update
mode. A second tap during the fade restarts the disc.

> **On firmware v2.1? Update to v2.2 over USB-C first.** v2.1 has a bug that
> stops Wi-Fi updates from completing, for CremaLoop's own official firmware
> as well as this patch: the upload stops at 87% and the feeder reboots.
> Install official v2.2 with the USB-C flash on
> [CremaLoop's firmware page](https://help.cremaloop.com/firmware/), then
> install the patched image over Wi-Fi.

## Before you use it

- This is not CremaLoop's firmware and they do not support it. You use it at
  your own risk.
- It has been tested on one feeder, mine: a CremaLoop Metal that runs v2.x
  firmware. Feeders that run v1.x have different hardware; do not use it
  there.
- To go back, or to recover a feeder that will not start, use the USB-C
  flash on [CremaLoop's firmware page](https://help.cremaloop.com/firmware/).

## Use

You need Node 22.18 or newer. The script patches the official image, which
you download yourself; this repository does not contain CremaLoop's firmware.

1. Download `CremaLoop_Slow_Feeder_v2_2_OTA.bin` from the firmware page.
2. Patch it:

   ```sh
   node src/patch.ts CremaLoop_Slow_Feeder_v2_2_OTA.bin patched.bin
   ```

   The script refuses any file other than that exact build, because it
   patches fixed offsets.

3. Put the feeder in update mode with five quick presses, join its Wi-Fi
   network and upload `patched.bin` at `http://192.168.4.1`.

### If the upload fails

- **Feeder on v2.1:** see the note above. Update to v2.2 over USB-C first.
- **"Signature not found" on v2.2:** build 2.2.7 rejects the official v2.2
  image over Wi-Fi, because of how it searches the upload for its signature.
  The patched image works around this.

## How it works

The script changes about 100 bytes of the 1 MB image and recomputes its
checksum and hash. See [NOTES.md](NOTES.md) for the disassembly notes: the
state machine, what the sleep timer measures, the pin map, and other things
the firmware could be made to do.

## Licence

[MIT](LICENSE). CremaLoop is a trademark of its owner; this project is not
affiliated with or endorsed by them.
