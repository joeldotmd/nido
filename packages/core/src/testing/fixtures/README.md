# Sample files

The sample Home (`../sample-home.ts`) copies these files into `resources/samples/`, and `bun run demo-answers` copies them into `apps/web/src/demo/raw/`. Every file was made for Nido's tests. None comes from a person's own files.

| File                              | What it is                                                                                 | Made by                   |
| --------------------------------- | ------------------------------------------------------------------------------------------ | ------------------------- |
| `photo.png`                       | A 2000×1500 landscape drawn from shapes                                                    | `../make-sample-media.ts` |
| `transparent.png`                 | A 640×480 card with a shadow on a transparent background                                   | `../make-sample-media.ts` |
| `clip.webm`                       | 4 seconds of drifting colors over one low tone (VP9 and Opus)                              | `../make-sample-media.ts` |
| `song.mp3`                        | A 6-second tune of four plucked sine notes, with a title, artist, album and a drawn cover  | `../make-sample-media.ts` |
| `clip.vtt`                        | Two captions that describe `clip.webm`                                                     | Written for the tests     |
| `three-pages.pdf`, `sample.pdf`   | Text and colored bars only. They use the PDF standard font Helvetica, which isn't embedded | Written for the tests     |
| `sample.png`                      | A 32×32 blue square on yellow                                                              | Generated for the tests   |
| `sample.ogg`                      | Half a second of one sine tone, with no tags                                               | Generated for the tests   |
| `sample.webm`                     | Half a second of FFmpeg's `testsrc` test pattern, 64×64                                    | Generated for the tests   |
| `sample.zip`                      | One file, `hello.txt`                                                                      | Written for the tests     |
| `audio-tags/cover.{flac,m4a,ogg}` | A quarter second of one tone, tagged, each with the same 48×48 gradient cover              | Generated for the tests   |

The sample Home's `sample.svg` isn't here: `../sample-home-content.ts` writes it.

## Making the media again

`bun packages/core/src/testing/make-sample-media.ts`, from the repository root, rewrites `photo.png`, `transparent.png`, `clip.webm` and `song.mp3`. It needs FFmpeg (with libvpx, libopus and LAME) and ImageMagick. A second run with the same tools writes the same bytes. The committed files come from FFmpeg 6.1.1 and ImageMagick 6.9.12-98; other versions can write slightly different bytes.

After running it:

1. Run `bun run demo-answers`, then `bun run demo-answers:check`.
2. Update the tests that check `song.mp3`'s size or its cover's size: `packages/core/src/content/audio-details.integration.test.ts` and `apps/api/src/file-routes.integration.test.ts`.
3. Open the files in Preview mode to check them.
