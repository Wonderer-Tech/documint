import {buildLocal, type LocalJob, type LocalMessage} from "../src/services/localBuild";

process.on("disconnect", () => process.exit(0));
function send(data: LocalMessage) {
  process.send!(data);
}
process.once("message", async (job: LocalJob) => {
  try {
    const result = await buildLocal(job, (message, percentage) => send({message, percentage}));
    send({result});
  } catch (error) {
    send({error: error instanceof Error ? error.message : String(error)});
  }
});
