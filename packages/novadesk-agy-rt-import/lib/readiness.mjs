import { closeSync, openSync, readSync, unlinkSync, writeFileSync, writeSync } from "node:fs";
import { rename } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

// NovaDesk's static frame can load package scripts, but cannot fetch the
// service. Two advancing ticks from the same host distinguish a live listener
// from a waiting host or a file left behind by a crash.
export async function openReadiness(pageDir, port) {
  const owner = randomBytes(12).toString("hex");
  const file = path.join(pageDir, `agy-ready-${port}.js`);
  const temporary = file + "." + owner;
  const prefix = Buffer.from(`document.currentScript.dataset.agyReady = "${owner}.`);
  writeFileSync(temporary, prefix + '00000000";\n', { flag: "wx", mode: 0o600 });
  try {
    for (let attempt = 0; ; attempt++) {
      try {
        await rename(temporary, file);
        break;
      } catch (error) {
        if (process.platform !== "win32" || attempt >= 3 || !["EPERM", "EBUSY"].includes(error.code)) throw error;
        await delay(20);
      }
    }
  } catch (error) {
    unlinkSync(temporary);
    throw error;
  }

  // Windows cannot reliably replace an open file. Open only for the update
  // and check ownership on that same descriptor before touching its counter.
  const buffer = Buffer.alloc(prefix.length);
  function checkOwner(sequence) {
    let fd;
    try {
      fd = openSync(file, sequence === undefined ? "r" : "r+");
      if (readSync(fd, buffer, 0, buffer.length, 0) !== buffer.length || !buffer.equals(prefix)) return false;
      if (sequence !== undefined) writeSync(fd, sequence.toString(16).padStart(8, "0"), prefix.length);
      return true;
    } catch (error) {
      if (error.code === "ENOENT") return false;
      throw error;
    } finally {
      if (fd !== undefined) closeSync(fd);
    }
  }

  let timer;
  return {
    current: () => checkOwner(),
    listening() {
      let sequence = 0;
      const advance = () => {
        try {
          sequence = (sequence + 1) >>> 0;
          if (!checkOwner(sequence)) clearInterval(timer);
        } catch (error) {
          clearInterval(timer);
          console.error("AGY page readiness update failed:", error.message);
        }
      };
      timer = setInterval(advance, 1000);
      timer.unref();
      advance();
    },
    stop() {
      clearInterval(timer);
      // Never unlink the shared name: another host may have just replaced it.
      try {
        checkOwner(0);
      } catch (error) {
        console.error("AGY page readiness cleanup failed:", error.message);
      }
    },
  };
}
