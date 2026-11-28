import { describe, expect, test } from "bun:test";
import { WATCH_PATHS_SKIP_REASON, extractGithubChangedFiles, matchesWatchPaths } from "../watch-paths";

describe("extractGithubChangedFiles", () => {
	test("collects added, modified, and removed files across commits", () => {
		const payload = {
			commits: [
				{ added: ["src/new.ts"], modified: ["src/old.ts"], removed: [] },
				{ added: [], modified: ["README.md"], removed: ["docs/gone.md"] },
			],
		};
		expect(extractGithubChangedFiles(payload)).toEqual(["src/new.ts", "src/old.ts", "README.md", "docs/gone.md"]);
	});

	test("deduplicates files repeated across commits", () => {
		const payload = {
			commits: [
				{ added: ["src/a.ts"], modified: [], removed: [] },
				{ added: ["src/a.ts"], modified: ["src/a.ts"], removed: [] },
			],
		};
		expect(extractGithubChangedFiles(payload)).toEqual(["src/a.ts"]);
	});

	test("returns null when the payload has no commits or no files", () => {
		expect(extractGithubChangedFiles({})).toBeNull();
		expect(extractGithubChangedFiles({ commits: [] })).toBeNull();
		expect(extractGithubChangedFiles({ commits: [{ added: [], modified: [], removed: [] }] })).toBeNull();
		expect(extractGithubChangedFiles({ commits: [{ added: ["  "], modified: [""], removed: [] }] })).toBeNull();
		expect(extractGithubChangedFiles({ commits: "not-an-array" })).toBeNull();
	});
});

describe("matchesWatchPaths", () => {
	test("matches when any changed path starts with a watch path", () => {
		expect(matchesWatchPaths(["src/app/main.ts", "docs/readme.md"], ["/src/"])).toBe(true);
		expect(matchesWatchPaths([".github/workflows/ci.yml"], ["src/"])).toBe(false);
	});

	test("is case-insensitive and treats leading slashes as optional on both sides", () => {
		expect(matchesWatchPaths(["SRC/App.ts"], ["src/"])).toBe(true);
		expect(matchesWatchPaths(["src/App.ts"], ["/SRC/"])).toBe(true);
		expect(matchesWatchPaths(["/Src/app.ts"], ["/src/"])).toBe(true);
		expect(matchesWatchPaths(["srcx/file.ts"], ["src/"])).toBe(false);
	});

	test("uses literal prefix semantics on the normalized values", () => {
		expect(matchesWatchPaths(["apps/api/main.ts"], ["apps/api"])).toBe(true);
		expect(matchesWatchPaths(["apps/api/main.ts"], ["apps/api/"])).toBe(true);
		expect(matchesWatchPaths(["apps/apiary/main.ts"], ["apps/api"])).toBe(true);
		expect(matchesWatchPaths(["apps/apiary/main.ts"], ["apps/api/"])).toBe(false);
		expect(matchesWatchPaths([".github/workflows/ci.yml"], ["src"])).toBe(false);
	});

	test("checks every watch path and every changed path", () => {
		expect(matchesWatchPaths(["docs/readme.md"], [".github/", "docs/"])).toBe(true);
		expect(matchesWatchPaths(["docs/readme.md", "infra/main.tf"], ["charts/", "infra"])).toBe(true);
		expect(matchesWatchPaths(["docs/readme.md"], ["/docs/readme.md/x"])).toBe(false);
	});

	test("deploys when the watch list is empty", () => {
		expect(matchesWatchPaths(["anything.ts"], [])).toBe(true);
		expect(matchesWatchPaths(["anything.ts"], ["", "  "])).toBe(true);
	});

	test("exposes the skip reason used by the webhook response", () => {
		expect(WATCH_PATHS_SKIP_REASON).toContain("watch path");
	});
});
