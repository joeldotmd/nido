/**
 * Everything is drawn or synthesized here, so every sample file can be traced to this script.
 * Run it from the repository root: `bun packages/core/src/testing/make-sample-media.ts`. It needs
 * ImageMagick and FFmpeg with libvpx, libopus and LAME on the PATH. Other tool versions can change
 * file sizes, so rerun `bun run demo-answers` and update the size checks (`fixtures/README.md`).
 */
import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const FIXTURES = fileURLToPath(new URL("fixtures", import.meta.url));

/** ImageMagick 7 is `magick`; ImageMagick 6 is `convert`. */
function imageMagick(): string {
  for (const command of ["magick", "convert"]) {
    try {
      execFileSync(command, ["-version"], { stdio: "ignore" });
      return command;
    } catch {
      // Try the next name.
    }
  }
  throw new Error("ImageMagick isn't installed: neither `magick` nor `convert` runs.");
}

function run(command: string, args: string[]): void {
  execFileSync(command, args, { stdio: ["ignore", "ignore", "inherit"] });
}

/** FFmpeg options that keep version strings and timestamps out of the output. */
const FFMPEG = ["-hide_banner", "-loglevel", "error", "-y"];
const NO_METADATA = ["-map_metadata", "-1", "-fflags", "+bitexact", "-flags:v", "+bitexact"];

/** PNG options that leave out dates and other text chunks. */
const PLAIN_PNG = ["-strip", "-define", "png:exclude-chunks=date,time"];

/** A 2000×1500 landscape: sky, a glowing sun, two rows of hills, grass and water. */
function photo(magick: string, out: string): void {
  run(magick, [
    "-size",
    "2000x1500",
    "gradient:#5b9bd5-#cdd8c4",
    "(",
    "-size",
    "2000x1500",
    "xc:none",
    "-fill",
    "#f7e9a8",
    "-draw",
    "circle 1440,520 1440,640",
    "-blur",
    "0x30",
    ")",
    "-composite",
    "-fill",
    "#fbf3c9",
    "-draw",
    "circle 1440,520 1440,600",
    "-fill",
    "#8a9bb4",
    "-draw",
    "polygon 0,900 300,620 520,780 820,520 1120,760 1380,600 1700,820 2000,640 2000,1000 0,1000",
    "-fill",
    "#5f7f68",
    "-draw",
    "polygon 0,1000 260,860 600,1000 900,840 1240,1000 1600,880 2000,1000",
    "-fill",
    "#3b6a55",
    "-draw",
    "rectangle 0,1000 2000,1250",
    "-fill",
    "#2c4f6b",
    "-draw",
    "rectangle 0,1250 2000,1500",
    "-blur",
    "0x2",
    "-colors",
    "64",
    ...PLAIN_PNG,
    `PNG8:${out}`,
  ]);
}

/** A 640×480 card with a soft shadow on a transparent background. */
function transparent(magick: string, out: string): void {
  run(magick, [
    "-size",
    "640x480",
    "xc:none",
    "-fill",
    "#e9743d",
    "-draw",
    "roundrectangle 120,90 520,390 40,40",
    "(",
    "+clone",
    "-background",
    "black",
    "-shadow",
    "50x14+0+10",
    ")",
    "+swap",
    "-background",
    "none",
    "-layers",
    "merge",
    "+repage",
    "-gravity",
    "center",
    "-extent",
    "640x480",
    "-fill",
    "#f6c3a8",
    "-draw",
    "circle 320,240 320,340",
    "-fill",
    "#2f628d",
    "-draw",
    "polygon 320,170 380,290 260,290",
    ...PLAIN_PNG,
    `PNG32:${out}`,
  ]);
}

/** A 300×300 album cover: a dusk gradient with a pale disc. */
function cover(magick: string, out: string): void {
  run(magick, [
    "-size",
    "300x300",
    "gradient:#2a1f4f-#d9607a",
    "-fill",
    "#efe6ee",
    "-draw",
    "circle 150,150 150,230",
    "-fill",
    "#2a1f4f",
    "-draw",
    "circle 150,150 150,172",
    "-strip",
    "-quality",
    "85",
    out,
  ]);
}

/** Four seconds of drifting colors over one low tone that fades, to match `clip.vtt`. */
function clip(out: string): void {
  run("ffmpeg", [
    ...FFMPEG,
    "-f",
    "lavfi",
    "-i",
    "gradients=s=640x360:r=30:d=4:c0=#2f628d:c1=#e9743d:c2=#5f7f68:n=3:speed=0.02:seed=7",
    "-f",
    "lavfi",
    "-i",
    "sine=f=110:r=48000:d=4,volume=0.5,afade=t=out:st=2.5:d=1.5",
    "-c:v",
    "libvpx-vp9",
    "-b:v",
    "180k",
    "-row-mt",
    "0",
    "-threads",
    "1",
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "libopus",
    "-b:a",
    "32k",
    "-ac",
    "1",
    ...NO_METADATA,
    "-shortest",
    out,
  ]);
}

/** The 6s sample plays a four-note phrase three times and includes tags and cover art. */
function song(coverFile: string, out: string): void {
  const note = "floor(mod(t/0.5,4))";
  const pitch = `if(eq(${note},0),392,if(eq(${note},1),440,if(eq(${note},2),494,587.33)))`;
  run("ffmpeg", [
    ...FFMPEG,
    "-f",
    "lavfi",
    "-i",
    `aevalsrc=exprs='0.45*sin(2*PI*${pitch}*t)*exp(-5*mod(t,0.5))':s=44100:d=6`,
    "-i",
    coverFile,
    "-map",
    "0:a",
    "-map",
    "1:v",
    "-c:a",
    "libmp3lame",
    "-b:a",
    "64k",
    "-ac",
    "1",
    "-c:v",
    "copy",
    "-disposition:v",
    "attached_pic",
    ...NO_METADATA,
    "-metadata",
    "title=Evening Walk",
    "-metadata",
    "artist=Nido Sample Band",
    "-metadata",
    "album=Sample Sounds",
    "-metadata:s:v",
    "title=Album cover",
    "-metadata:s:v",
    "comment=Cover (front)",
    out,
  ]);
}

const magick = imageMagick();
const work = await mkdtemp(join(tmpdir(), "nido-sample-media-"));
try {
  const coverFile = join(work, "cover.jpg");
  photo(magick, join(FIXTURES, "photo.png"));
  transparent(magick, join(FIXTURES, "transparent.png"));
  cover(magick, coverFile);
  clip(join(FIXTURES, "clip.webm"));
  song(coverFile, join(FIXTURES, "song.mp3"));
} finally {
  await rm(work, { recursive: true, force: true });
}
