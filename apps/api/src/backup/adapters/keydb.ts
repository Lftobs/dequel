import { createRedisFamilyAdapter } from "./redis-family";

export const keydbAdapter = createRedisFamilyAdapter({ engine: "keydb", clientBin: "keydb-cli" });
