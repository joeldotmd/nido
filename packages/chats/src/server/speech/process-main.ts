// Transcribe one clip at a time in a separate process so a native crash leaves Chats running.
// Keep audio and transcripts in memory and never log them.
import { answerRequests } from "./answer-requests";
import { SpeechStartSchema } from "./process-messages";
import { loadDetector, loadModel, loadRuntime } from "./runtime";

const start = SpeechStartSchema.parse(JSON.parse(process.argv[2] ?? ""));

await answerRequests(start.decodes, async () => {
  const runtime = loadRuntime(start.runtimeFolder, start.main);
  return {
    detector: loadDetector(runtime, start.modelFolder, start.detector),
    decode: await loadModel(runtime, start, start.modelFolder),
  };
});
