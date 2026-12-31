import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { parentPort } from "node:worker_threads";
import * as ort from "onnxruntime-web";
import { readText, type Model, type Pixels } from "./ocr";

/**
 * The thread that reads the text in pictures, one after another. Built into a
 * folder of its own, next to the models: see scripts/ocr.mts and
 * readPicture.ts, which starts it.
 */

const beside = (name: string) => new URL(name, import.meta.url);

/** More make it slower on a small server that has other things to do as well. */
ort.env.wasm.numThreads = 2;
ort.env.wasm.wasmPaths = beside("./").href;

async function model(name: string): Promise<Model> {
  const session = await ort.InferenceSession.create(await readFile(fileURLToPath(beside(name))), { executionProviders: ["wasm"] });
  const [input, output] = [session.inputNames[0]!, session.outputNames[0]!];
  return async (numbers, shape) => {
    const { data, dims } = (await session.run({ [input]: new ort.Tensor("float32", numbers, shape) }))[output]!;
    return { data: data as Float32Array, dims };
  };
}

const [find, read, letters] = await Promise.all([model("find.onnx"), model("read.onnx"), readFile(fileURLToPath(beside("letters.txt")), "utf8")]);

parentPort!.on("message", (picture: Pixels) => void readText(picture, { find, read, letters }).then((blocks) => parentPort!.postMessage(blocks)));
