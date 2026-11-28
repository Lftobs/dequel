const normalizeSegment = (value: string) => value.trim().toLowerCase().replace(/^\/+/, "");

export const extractGithubChangedFiles = (payload: unknown): string[] | null => {
	const commits = (payload as any)?.commits;
	if (!Array.isArray(commits)) return null;
	const files = new Set<string>();
	for (const commit of commits) {
		for (const key of ["added", "modified", "removed"]) {
			const list = commit?.[key];
			if (!Array.isArray(list)) continue;
			for (const file of list) {
				if (typeof file === "string" && file.trim()) files.add(file.trim());
			}
		}
	}
	return files.size > 0 ? [...files] : null;
};

export const matchesWatchPaths = (changedPaths: string[], watchPaths: string[]): boolean => {
	const watches = watchPaths.map(normalizeSegment).filter((value) => value.length > 0);
	if (watches.length === 0) return true;
	for (const changed of changedPaths) {
		const path = normalizeSegment(changed);
		for (const watch of watches) {
			if (path.startsWith(watch)) return true;
		}
	}
	return false;
};

export const WATCH_PATHS_SKIP_REASON = "changed files do not match any watch path";
