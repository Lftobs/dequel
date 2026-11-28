import { Elysia } from "elysia";
import { Readable } from "node:stream";
import { MountBackupError, restoreMountBackup, runMountBackup } from "../../backup/mounts";
import {
	createMount,
	deleteMount,
	getMountById,
	getProjectById,
	getServerById,
	listMounts,
	MountValidationError,
	updateMount,
} from "../../db/repo";
import { getBackupRecord, listBackupRecords } from "../../db/repo/backups";
import { getBackupStorageSettings } from "../../db/repo/settings";
import type { CreateMountInput, Mount, MountType, UpdateMountInput } from "../../types";
import { pruneMountVolume } from "../../orchestrator/mounts";
import { guardProjectAccess } from "../../utils/access";
import { created, fail, ok } from "../response";

const resolveMountServer = async (mount: Mount) => {
	const project = await getProjectById(mount.projectId);
	return (await getServerById(project?.serverId ?? "local").catch(() => null)) ?? null;
};

export const mountsRoutes = new Elysia()
	.get("/projects/:id/mounts", async ({ params: { id }, request, set }) => {
		const guard = await guardProjectAccess(request, id, "read");
		if (guard) {
			set.status = guard.status;
			return fail(guard.message);
		}
		if (!(await getProjectById(id))) {
			set.status = 404;
			return fail("Project not found");
		}
		return ok(await listMounts(id));
	})
	.post("/projects/:id/mounts", async ({ params: { id }, body, request, set }: any) => {
		const guard = await guardProjectAccess(request, id, "develop");
		if (guard) {
			set.status = guard.status;
			return fail(guard.message);
		}
		if (!(await getProjectById(id))) {
			set.status = 404;
			return fail("Project not found");
		}
		if (!body?.name) {
			set.status = 400;
			return fail("name is required");
		}
		if (!body?.type) {
			set.status = 400;
			return fail("type is required");
		}
		if (!body?.targetPath) {
			set.status = 400;
			return fail("targetPath is required");
		}
		try {
			const input: CreateMountInput = {
				name: String(body.name),
				type: String(body.type) as MountType,
				targetPath: String(body.targetPath),
				hostPath: body.hostPath !== undefined && body.hostPath !== null ? String(body.hostPath) : null,
				content: body.content !== undefined && body.content !== null ? String(body.content) : null,
				environmentId: body.environmentId ? String(body.environmentId) : null,
			};
			const mount = await createMount(id, input);
			set.status = 201;
			return created(mount);
		} catch (error) {
			if (error instanceof MountValidationError) {
				set.status = 400;
				return fail(error.message);
			}
			throw error;
		}
	})
	.patch("/mounts/:id", async ({ params: { id }, body, request, set }: any) => {
		const mount = await getMountById(id);
		if (!mount) {
			set.status = 404;
			return fail("Mount not found");
		}
		const guard = await guardProjectAccess(request, mount.projectId, "develop", "Mount not found");
		if (guard) {
			set.status = guard.status;
			return fail(guard.message);
		}
		try {
			const patch: UpdateMountInput = {};
			if (body?.name !== undefined) patch.name = String(body.name);
			if (body?.targetPath !== undefined) patch.targetPath = String(body.targetPath);
			if (body?.hostPath !== undefined) patch.hostPath = body.hostPath === null ? null : String(body.hostPath);
			if (body?.content !== undefined) patch.content = body.content === null ? null : String(body.content);
			if (body?.environmentId !== undefined)
				patch.environmentId = body.environmentId ? String(body.environmentId) : null;
			const updated = await updateMount(id, patch);
			if (!updated) {
				set.status = 404;
				return fail("Mount not found");
			}
			return ok(updated);
		} catch (error) {
			if (error instanceof MountValidationError) {
				set.status = 400;
				return fail(error.message);
			}
			throw error;
		}
	})
	.delete("/mounts/:id", async ({ params: { id }, request, set }) => {
		const mount = await getMountById(id);
		if (!mount) {
			set.status = 404;
			return fail("Mount not found");
		}
		const guard = await guardProjectAccess(request, mount.projectId, "develop", "Mount not found");
		if (guard) {
			set.status = guard.status;
			return fail(guard.message);
		}
		await deleteMount(id);
		return ok(null, "Mount deleted");
	})
	.post("/mounts/:id/backup", async ({ params: { id }, request, set }) => {
		const mount = await getMountById(id);
		if (!mount) {
			set.status = 404;
			return fail("Mount not found");
		}
		const guard = await guardProjectAccess(request, mount.projectId, "develop", "Mount not found");
		if (guard) {
			set.status = guard.status;
			return fail(guard.message);
		}
		if (mount.type !== "volume") {
			set.status = 400;
			return fail("Only volume mounts can be backed up");
		}
		try {
			const record = await runMountBackup(mount);
			set.status = 201;
			return created(record);
		} catch (error) {
			if (error instanceof MountBackupError) {
				set.status = 400;
				return fail(error.message);
			}
			set.status = 500;
			return fail(String(error));
		}
	})
	.get("/mounts/:id/backups", async ({ params: { id }, request, set }) => {
		const mount = await getMountById(id);
		if (!mount) {
			set.status = 404;
			return fail("Mount not found");
		}
		const guard = await guardProjectAccess(request, mount.projectId, "read", "Mount not found");
		if (guard) {
			set.status = guard.status;
			return fail(guard.message);
		}
		const records = await listBackupRecords(mount.id);
		return ok(records.filter((record) => record.targetType === "mount"));
	})
	.post("/mounts/:id/restore/:backupId", async ({ params: { id, backupId }, request, set }) => {
		const mount = await getMountById(id);
		if (!mount) {
			set.status = 404;
			return fail("Mount not found");
		}
		const guard = await guardProjectAccess(request, mount.projectId, "develop", "Mount not found");
		if (guard) {
			set.status = guard.status;
			return fail(guard.message);
		}
		if (mount.type !== "volume") {
			set.status = 400;
			return fail("Only volume mounts can be restored");
		}
		try {
			await restoreMountBackup(mount, backupId);
			return ok({ restored: true });
		} catch (error) {
			if (error instanceof MountBackupError) {
				set.status = 404;
				return fail(error.message);
			}
			set.status = 500;
			return fail(String(error));
		}
	})
	.post("/mounts/:id/prune", async ({ params: { id }, request, set }) => {
		const mount = await getMountById(id);
		if (!mount) {
			set.status = 404;
			return fail("Mount not found");
		}
		const guard = await guardProjectAccess(request, mount.projectId, "develop", "Mount not found");
		if (guard) {
			set.status = guard.status;
			return fail(guard.message);
		}
		if (mount.type !== "volume") {
			set.status = 400;
			return fail("Only volume mounts can be pruned");
		}
		try {
			await pruneMountVolume(mount, await resolveMountServer(mount));
			return ok(null, "Volume pruned");
		} catch (error) {
			set.status = 500;
			return fail(String(error));
		}
	})
	.get("/mounts/:id/backups/:backupId/download", async ({ params: { id, backupId }, request, set }) => {
		const mount = await getMountById(id);
		if (!mount) {
			set.status = 404;
			return fail("Mount not found");
		}
		const guard = await guardProjectAccess(request, mount.projectId, "read", "Mount not found");
		if (guard) {
			set.status = guard.status;
			return fail(guard.message);
		}
		const record = await getBackupRecord(backupId);
		if (!record || record.targetId !== mount.id || record.targetType !== "mount") {
			set.status = 404;
			return fail("Backup not found");
		}
		if (record.status !== "completed" || !record.storagePath) {
			set.status = 400;
			return fail("Backup has not completed successfully");
		}
		const settings = await getBackupStorageSettings();
		if (settings.type !== "local") {
			set.status = 400;
			return fail("Download is only available for local backup storage");
		}
		const { createReadStream } = await import("node:fs");
		const stream = Readable.toWeb(createReadStream(record.storagePath)) as unknown as ReadableStream<Uint8Array>;
		return new Response(stream, {
			headers: {
				"Content-Type": "application/octet-stream",
				"Content-Disposition": `attachment; filename="${record.filename ?? `${record.id}.tar.gz.enc`}"`,
			},
		});
	});
