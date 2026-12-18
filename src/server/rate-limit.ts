// In-memory fixed-window RateLimit binding for standalone deployments.

type Bucket = { window: number; count: number };

export function memoryRateLimit(options: { limit: number; periodSeconds: number; maxKeys?: number }): RateLimit {
	const { limit, periodSeconds, maxKeys = 10_000 } = options;
	const buckets = new Map<string, Bucket>();

	return {
		async limit({ key }: { key: string }): Promise<{ success: boolean }> {
			const window = Math.floor(Date.now() / 1000 / periodSeconds);
			if (buckets.size >= maxKeys && !buckets.has(key)) {
				for (const [entryKey, entry] of buckets) {
					if (entry.window !== window) buckets.delete(entryKey);
				}
				if (buckets.size >= maxKeys) {
					const oldest = buckets.keys().next().value;
					if (oldest !== undefined) buckets.delete(oldest);
				}
			}
			const current = buckets.get(key);
			if (!current || current.window !== window) {
				buckets.set(key, { window, count: 1 });
				return { success: true };
			}
			current.count += 1;
			return { success: current.count <= limit };
		},
	};
}
