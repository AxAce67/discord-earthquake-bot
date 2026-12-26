import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

/** Works from both the sources and the compiled output. */
export function findPackageRoot(): string {
  let directory = import.meta.dirname;
  while (!existsSync(path.join(directory, "package.json"))) {
    directory = path.dirname(directory);
  }
  return directory;
}

export function readAsset<T>(name: string): T {
  return JSON.parse(readFileSync(path.join(findPackageRoot(), "assets", name), "utf8")) as T;
}
