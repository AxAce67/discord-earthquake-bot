import { existsSync } from "node:fs";
import path from "node:path";

/** Works from both the sources and the compiled output. */
export function findPackageRoot(): string {
  let directory = import.meta.dirname;
  while (!existsSync(path.join(directory, "package.json"))) {
    directory = path.dirname(directory);
  }
  return directory;
}
