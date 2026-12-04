import type { Database, Server } from "../../../types";
import { dockerExec } from "../../../utils/docker-run";
import type { TableInfo } from "./shared";

export const mongoTables = async (dbRecord: Database, server: Server | null): Promise<TableInfo[]> => {
	const evalScript = `
(() => {
    try {
        const names = db.getCollectionNames();
        const res = names.map(name => {
            let count = 0;
            try { count = db[name].estimatedDocumentCount(); } catch {}
            return { name, type: 'collection', rowCount: count };
        });
        return '__DEQUEL_JSON_START__' + EJSON.stringify(res) + '__DEQUEL_JSON_END__';
    } catch (e) {
        return '__DEQUEL_JSON_START__' + EJSON.stringify(db.getCollectionNames().map(name => ({ name, type: 'collection' }))) + '__DEQUEL_JSON_END__';
    }
})()
`;
	const res = await dockerExec(
		dbRecord.containerName!,
		[
			"mongosh",
			"-u",
			dbRecord.username,
			"-p",
			dbRecord.password,
			"--authenticationDatabase",
			"admin",
			dbRecord.databaseName,
			"--quiet",
			"--eval",
			evalScript,
		],
		server,
	);
	if (res.code === 0) {
		const startIdx = res.stdout.indexOf("__DEQUEL_JSON_START__");
		const endIdx = res.stdout.indexOf("__DEQUEL_JSON_END__");
		if (startIdx !== -1 && endIdx !== -1) {
			try {
				const jsonStr = res.stdout.substring(startIdx + "__DEQUEL_JSON_START__".length, endIdx);
				const list = JSON.parse(jsonStr);
				if (Array.isArray(list)) return list;
			} catch {}
		}
	}
	try {
		const names = JSON.parse(res.stdout);
		if (Array.isArray(names)) {
			return names.map((name: string) => ({ name, type: "collection" }));
		}
	} catch {
		return res.stdout
			.replace(/[[\]'"]/g, "")
			.split(",")
			.map((s) => s.trim())
			.filter(Boolean)
			.map((name) => ({ name, type: "collection" }));
	}
};

const normalizeBson = (obj: any): any => {
	if (obj === null || obj === undefined) return obj;
	if (typeof obj === "object") {
		if (typeof obj.$oid === "string") return obj.$oid;
		if (typeof obj.$date === "string") return obj.$date;
		if (typeof obj.$numberLong === "string") return Number(obj.$numberLong);
		if (Array.isArray(obj)) return obj.map(normalizeBson);
		const clean: Record<string, any> = {};
		for (const [k, v] of Object.entries(obj)) {
			clean[k] = normalizeBson(v);
		}
		return clean;
	}
	return obj;
};

const mongoshArgs = (dbRecord: Database): string[] => [
	"mongosh",
	"-u",
	dbRecord.username,
	"-p",
	dbRecord.password,
	"--authenticationDatabase",
	"admin",
	dbRecord.databaseName,
	"--quiet",
];

export const mongoQuery = async (dbRecord: Database, server: Server | null, query: string, startTime: number) => {
	const wrappedScript = `
(() => {
    try {
        let __res = (${query});
        if (__res && typeof __res.toArray === 'function') {
            __res = __res.toArray();
        }
        return '__DEQUEL_JSON_START__' + EJSON.stringify(__res) + '__DEQUEL_JSON_END__';
    } catch (e) {
        try {
            let __res2 = eval(${JSON.stringify(query)});
            if (__res2 && typeof __res2.toArray === 'function') {
                __res2 = __res2.toArray();
            }
            return '__DEQUEL_JSON_START__' + EJSON.stringify(__res2) + '__DEQUEL_JSON_END__';
        } catch (e2) {
            return '__DEQUEL_JSON_START__' + EJSON.stringify({ __mongo_error: e2.message || String(e2) }) + '__DEQUEL_JSON_END__';
        }
    }
})()
`;
	const res = await dockerExec(dbRecord.containerName!, [...mongoshArgs(dbRecord), "--eval", wrappedScript], server);
	const executionTimeMs = Date.now() - startTime;

	if (res.code === 0) {
		const startIdx = res.stdout.indexOf("__DEQUEL_JSON_START__");
		const endIdx = res.stdout.indexOf("__DEQUEL_JSON_END__");
		if (startIdx !== -1 && endIdx !== -1) {
			const jsonStr = res.stdout.substring(startIdx + "__DEQUEL_JSON_START__".length, endIdx);
			try {
				const parsed = JSON.parse(jsonStr);
				if (parsed && typeof parsed === "object" && "__mongo_error" in parsed) {
					throw new Error(parsed.__mongo_error);
				}
				const normalized = normalizeBson(parsed);
				const rows: Record<string, unknown>[] = Array.isArray(normalized)
					? normalized.map((item) => (typeof item === "object" && item !== null ? item : { result: item }))
					: typeof normalized === "object" && normalized !== null
						? [normalized]
						: [{ result: normalized }];

				const colSet = new Set<string>();
				rows.forEach((r) => {
					Object.keys(r).forEach((k) => {
						colSet.add(k);
					});
				});
				const columns = Array.from(colSet);
				return {
					rows,
					columns: columns.length > 0 ? columns : ["result"],
					executionTimeMs,
					rawOutput: JSON.stringify(normalized, null, 2),
				};
			} catch (e: any) {
				if (e.message && !e.message.includes("JSON")) throw e;
			}
		}
	}

	const fallbackRes = await dockerExec(dbRecord.containerName!, [...mongoshArgs(dbRecord), "--eval", query], server);
	if (fallbackRes.code !== 0) {
		throw new Error(fallbackRes.stderr || fallbackRes.stdout || "MongoDB query failed");
	}
	let rows: Record<string, unknown>[] = [];
	try {
		const parsed = JSON.parse(fallbackRes.stdout);
		const norm = normalizeBson(parsed);
		rows = Array.isArray(norm) ? norm : [norm];
	} catch {
		rows = [{ result: fallbackRes.stdout.trim() }];
	}
	const columns = rows.length > 0 ? Object.keys(rows[0]) : ["result"];
	return { rows, columns, executionTimeMs: Date.now() - startTime, rawOutput: fallbackRes.stdout.trim() };
};
