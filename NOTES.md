# Firmware notes

Notes from disassembling the official v2.2 (build 2.2.7) OTA image, an
unsigned ESP32-S3 Arduino build. Addresses are virtual addresses in that
image. Everything was read from the disassembly; only the behaviour of the
patch and the upload problems were seen on a feeder, and only on one.

## What the patch changes

| Where        | Change                                                            |
| ------------ | ----------------------------------------------------------------- |
| `0x42005859` | Start-up delay, 1000 ms to 50 ms                                  |
| `0x42006d02` | Stopped state times from the last button press, not last activity |
| `0x42006d05` | Stopped state's timeout, 180000 ms to 2000 ms                     |
| `0x42006d10` | That comparison becomes signed                                    |
| `0x42006d13` | Stopped state's "not yet" exit goes through the fade              |
| `0x42006781` | Three log lines after a stop tap are replaced by the fade's code  |
| `0x420045ba` | LED handler no longer forces the LED on in the stopped state      |
| `0x4200685d` | Restart sets GPIO 38 high, in place of a log line                 |
| `0x1674`     | File offset: a second copy of the upload signature                |

- **Quick stop.** A tap in the running state stops the motor and enters the
  stopped state, which then waits out the 3 minute activity timer. The patch
  makes it sleep once 2 seconds have passed since the button last went down.
  It is not zero because update mode is five presses within 3 seconds, and
  those presses alternate through the stopped state.
- **Signed comparison.** The loop reads the time before the button handler
  stamps a press, so the difference can be slightly negative. Unsigned, that
  would read as expired.
- **Fade.** The firmware's charging glow, `glow(ms)` at `0x42003d74`, sets
  the LED's PWM from a 3000 ms cosine, dimmest at 0 and brightest at 1500.
  The stopped state calls it with half the time since the tap plus 1536, so
  it runs from brightest towards dimmest. It looks dark after about 2
  seconds.
- **GPIO 38.** It lights the LED too and stays high while the feeder is
  awake. The charging glow drives it low so that the PWM on GPIO 11 shows,
  and so does the fade.
- **Instant start.** Setup opens the serial port, then waits 1000 ms before
  it configures the LED or the motor. That is the only long delay on the wake
  path. With 50 ms, the first lines of the boot log may be lost over USB.

## Getting an image onto the feeder

- **From v2.1, Wi-Fi updates fail.** On the feeder tested, uploads stopped
  at 87% and the feeder rebooted, logging a watchdog reset each time, with
  the official image too. The USB-C flash on CremaLoop's firmware page
  installed 2.2.7. The cause in v2.1 is not confirmed; a 10 second watchdog
  expiring during the upload fits.
- **Build 2.2.7 rejects the official v2.2 image over Wi-Fi.** The update
  page accepts a file only if it finds `CRML:SLOWFEEDER:2026`, and it
  searches each 1436-byte upload chunk separately. The image's one copy, at
  file offset `0x1afe1`, straddles two chunks, so the page answers
  "signature not found". The patch writes a second copy inside one chunk.
- **The page's CRC32 check seems always to mismatch** and is not fatal. The
  feeder's value did not match the file's CRC32 under any variant tried, and
  why is not known. The flash library checks the image's own hash after the
  upload, so a corrupt transfer is still refused.
- **The serial log shows all of this.** Open the feeder's USB port, for
  example with the Logs view of the firmware page's USB-C flash, while
  uploading over Wi-Fi.

## What the sleep timer measures

The main loop is at `0x4200699c`. The status line names the states
`STARTUP`, `RUNNING`, `STOPPED`, `STALL`, `UNJAM`, `MAINT`, `OTA`, `ERROR`
and `SLEEP`, numbered 0 to 8.

| State                   | Motor                | Sleep check                  |
| ----------------------- | -------------------- | ---------------------------- |
| 0, waiting for the dial | Off                  | "no activity", `0x42006b81`  |
| 1, running              | On, or off at dial 0 | "expired", `0x42006c8e`      |
| 2, stopped by button    | Off                  | "from STOPPED", `0x42006d05` |
| 5, maintenance          | Reverse at 75%       | Its own, also 3 minutes      |
| 3 and 4, unjam          | Unjam sequence       | None; has its own limits     |
| 7, error                | Off                  | None; a fixed 30 seconds     |

In the official firmware all three checks compare the time since one "last
activity" timestamp, and none of them runs while the cable is plugged in. The
timestamp is reset by:

- turning the dial by more than 2 units, in any state
- a button press that starts or restarts the motor
- the motor starting because the dial left zero
- plugging in or unplugging the cable
- boot or wake, leaving update mode, and recovering from an unjam or error

Neither a running motor nor the tap that stops it resets it. The official
firmware therefore feeds for at most 3 minutes after the last touch, and
nothing but the timer, the button or the dial stops a motor that has run out
of beans.

The timeout is one 180000 ms literal at `0x42000330`, loaded by the three
checks, maintenance mode and the status line's countdown. Shortening it
cuts off any feed longer than the new value.

## What else the firmware exposes

| GPIO   | Use                                                       |
| ------ | --------------------------------------------------------- |
| 4      | Dial, analogue, as 0 to 100%                              |
| 6      | Battery voltage, analogue                                 |
| 8      | Motor current, analogue, for stall detection              |
| 7, 15  | Motor, 10-bit PWM, one pin per direction                  |
| 10     | Button, pulled up; also the wake source                   |
| 11     | LED, switched on and off, or PWM for the charging glow    |
| 12, 13 | Charging status and cable present                         |
| 38     | Output that lights the LED; low during the charging glow  |
| 47, 48 | Output high while the motor runs; input for a motor fault |

- **LED:** two pins light it and neither selects a colour, so firmware
  cannot change the colour. Brightness and patterns can change.
- **Speed range:** the dial maps 5 to 100% onto 50 to 100% motor duty, with
  an 80% kick for 200 ms on start. Both ends are constants.
- **Motor current:** read every loop and printed in the status line. A disc
  that has run out of beans should draw less, which could stop the feeder by
  itself. That needs new code and a measurement of the difference first.
- **Serial log:** the status line prints twice a second over USB, with
  state, dial, speed, current, battery and time to sleep. The feeder runs on
  the cable after a button press, so a feed can be logged.
- **Diagnostics:** update mode serves `/diagnostics` as JSON, with battery,
  boot and sleep counts, run minutes, stalls, unjams and an error history.
- **Maintenance mode:** dial above 80%, below 20%, above 80%, below 20%
  within 5 seconds runs the disc in reverse at 75% for 3 minutes.
- **Low battery:** three blinks on wake below 3.4 V.
- **Bluetooth:** the ESP32-S3 has Bluetooth Low Energy, but v2.2 compiles in
  no Bluetooth stack.
