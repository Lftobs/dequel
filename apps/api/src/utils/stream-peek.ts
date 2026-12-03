import { PassThrough, type Readable } from "node:stream";

export interface PeekedStream {
	header: Buffer;
	stream: Readable;
}

export const peekHeader = (input: Readable, bytes: number): Promise<PeekedStream> =>
	new Promise((resolve, reject) => {
		const out = new PassThrough();
		let buf = Buffer.alloc(0);
		let settled = false;

		const settle = (fn: () => void) => {
			if (settled) return;
			settled = true;
			input.off("data", onData);
			input.off("end", onEnd);
			input.off("error", fail);
			fn();
		};

		const onData = (chunk: Buffer) => {
			buf = Buffer.concat([buf, chunk]);
			if (buf.length >= bytes) {
				settle(() => {
					const header = buf.subarray(0, bytes);
					out.write(buf);
					input.pipe(out);
					resolve({ header, stream: out });
				});
			}
		};
		const onEnd = () => {
			settle(() => {
				const header = buf.subarray(0, Math.min(bytes, buf.length));
				out.write(buf);
				out.end();
				resolve({ header, stream: out });
			});
		};
		const fail = (err: unknown) => {
			settle(() => {
				out.destroy(err as Error);
				reject(err);
			});
		};

		input.on("data", onData);
		input.on("end", onEnd);
		input.on("error", fail);
	});
