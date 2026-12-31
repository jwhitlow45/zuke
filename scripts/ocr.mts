/**
 * Puts what the thread that reads text in pictures needs beside it into
 * dist/ocr: the two models, the program that runs them, and the licenses of
 * both. With "downloads" it stops before the program, which comes from a
 * package. The Dockerfile keeps those apart, or every image would get them anew.
 */
import { copyFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { obtain } from "./download.mts";

const into = path.join(import.meta.dirname, "../dist/ocr");

/** PP-OCRv6_manga v0.3, trained further from PP-OCRv6. Addresses with a commit or a version in them always give the same file. */
const MODEL = "https://huggingface.co/Kellenok/PP-OCRv6_manga/resolve/d65838996a00ef6b1c73ca3a700d7a8c5fbbef8a", RUNTIME = "https://raw.githubusercontent.com/microsoft/onnxruntime/v1.31.1";
const FILES = [
  ["find.onnx", `${MODEL}/det/manga_det.onnx`, "97c434ae8deaad83513fb132b605d5085a3af8ffac2cb15e2aa096815c206172"],
  ["read.onnx", `${MODEL}/rec/manga_rec.onnx`, "5288bd221a9a047c6b7d1ff56bb98de8c875fb613df98ebe8754946448bda540"],
  ["letters.txt", `${MODEL}/ppocrv6_dict.txt`, "4f0f8971ecb95e3a4d278985d6eaac154413e81fda0b4c941db17389580e9e9b"],
  ["LICENSE.model.txt", "https://raw.githubusercontent.com/PaddlePaddle/PaddleOCR/v3.8.0/LICENSE", "3840c5c0c61c294264d2dd77b8777be6ddd90121ef4e0e64abcd22edea581d6e"],
  ["LICENSE.onnxruntime.txt", `${RUNTIME}/LICENSE`, "2f07c72751aed99790b8a4869cf2311df85a860b22ded05fa22803587a48922c"],
  ["LICENSE.onnxruntime-parts.txt", `${RUNTIME}/ThirdPartyNotices.txt`, "143764b952fdb1a7c69ce653bfba74a7744d6a8a573bfb73e235fba356c83de3"],
] as const;

await Promise.all(FILES.map(([name, address, sha256]) => obtain(address, sha256, path.join(into, name))));
if (process.argv[2] !== "downloads") {
  for (const name of ["ort-wasm-simd-threaded.mjs", "ort-wasm-simd-threaded.wasm"]) await copyFile(fileURLToPath(import.meta.resolve(`onnxruntime-web/${name}`)), path.join(into, name));
}
