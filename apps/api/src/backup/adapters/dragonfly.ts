import { createRedisFamilyAdapter } from "./redis-family";

export const dragonflyAdapter = createRedisFamilyAdapter({ engine: "dragonfly", clientBin: "redis-cli" });
