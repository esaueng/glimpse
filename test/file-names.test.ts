import { readdirSync } from "node:fs";
import { expect, it } from "vitest";

// macOS and Windows see "Sample.tsx" and "sample.ts" as the same "./sample", so an import finds the
// wrong file there. Linux, where CI runs, tells them apart and would not notice.
const clashes = (paths: string[]) => {
  const seen = new Map<string, string>();
  return paths.flatMap((path) => {
    const key = path.toLowerCase().replace(/(\.d)?\.[cm]?[jt]sx?$/, ""),
      other = seen.get(key);
    seen.set(key, path);
    return other ? [[other, path]] : [];
  });
};

it("gives no two modules names that differ only in capitals or extension", () => {
  expect(clashes(["web/Sample.tsx", "web/sample.ts", "src/sample.ts"])).toEqual([["web/Sample.tsx", "web/sample.ts"]]);
  const modules = ["src", "web", "test"].flatMap((folder) =>
    readdirSync(folder, { recursive: true, encoding: "utf8" })
      .filter((path) => /\.[cm]?[jt]sx?$/.test(path))
      .map((path) => `${folder}/${path}`),
  );
  expect(modules.length).toBeGreaterThan(100);
  expect(clashes(modules)).toEqual([]);
});
